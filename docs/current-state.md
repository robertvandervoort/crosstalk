# Crosstalk — Current state

Last updated: 2026-02-04

## High-level

Crosstalk is a self-hosted multi-agent LLM “chatroom”: you configure **endpoints** (connection details) and create **agents** (characters) that reuse those endpoints. A conversation runs with **multiple agents taking turns**, streaming responses over SSE, with optional user participation.

## Runtime / deployment

- **Web app**: Next.js App Router (UI + API routes)
- **DB**: Postgres via Prisma
- **Default port**: the app serves on **54321** (see `docker-compose.yml`)

## Core concepts (data model)

Reference: `prisma/schema.prisma`

### Endpoints (connection configs)

`Endpoint` is provider + connection details:

- `providerType`: `OPENAI` | `ANTHROPIC` | `OPENAI_COMPATIBLE` | `OLLAMA`
- `baseUrl`: used by providers that require it (notably `OPENAI_COMPATIBLE`)
- `apiKey*`: stored **encrypted at rest** (AES-256-GCM; see `CROSSTALK_ENCRYPTION_KEY`)

Endpoints are reusable: multiple agents can point at the same endpoint.

### Agents (characters)

`Agent` holds persona/model settings (not the network connection):

- `endpointId`: which endpoint the agent uses
- `name`, `characterDescription`
- `systemPrompt`
- `selectedModel`
- LLM controls: `contextWindowTokens`, `temperature`, `maxResponseTokens`
- `enabled` + `sortOrder`

### Scenarios (shared chat context)

`Scenario` defines shared context that can be selected per conversation:

- `scenarioName`: short label used in UI
- `scenarioText`: the actual scenario/context text
- `enabled` + `sortOrder`

### Conversations, participants, messages, runs

- `Conversation`: container for a chat history, optional `scenarioId`, and **fork provenance** (`forkedFromConversationId`, `forkedFromMessageId`)
- `ConversationParticipant`: join table of `Conversation` ↔ `Agent`, with `active` + `sortOrder` (drives turn order)
- `Message`: `USER` / `ASSISTANT` / `SYSTEM`, associated to `agentId` for assistant messages (and `endpointId` is still present for legacy/back-compat)
- `Run`: tracks a `/turn` execution (`PENDING`/`RUNNING`/`COMPLETED`/`STOPPED`/`ERROR`)
- `AppSetting`: key/value store for global settings (user name, autopilot settings)

## API surface (primary)

Reference: `src/app/api/**`

- **Settings**: `GET|PATCH /api/settings`
- **Endpoints**: `GET|POST /api/endpoints`, `GET|PATCH|DELETE /api/endpoints/:id`, `GET /api/endpoints/:id/models`, `POST /api/endpoints/:id/test`
- **Agents**: `GET|POST /api/agents`, `GET|PATCH|DELETE /api/agents/:id`
- **Scenarios**: `GET|POST /api/scenarios`, `GET|PATCH|DELETE /api/scenarios/:id`
- **Conversations**:
  - `GET|POST /api/conversations`
  - `GET|PATCH /api/conversations/:id`
  - `GET /api/conversations/:id/messages`
  - `GET|PUT /api/conversations/:id/participants`
  - `POST /api/conversations/:id/turn` (SSE stream)
  - `POST /api/conversations/:id/stop`
  - `POST /api/conversations/:id/fork`

## Chat orchestration (turns, streaming, autopilot)

Reference: `src/app/api/conversations/[id]/turn/route.ts`

### Streaming events (SSE)

The `/turn` endpoint streams a sequence of JSONL/SSE events such as:

- `agent_started`
- `agent_delta`
- `agent_finished`
- `agent_error`
- `stopped`
- `autopilot_stopped`

### Prompt composition order

For each agent response, the combined system prompt is:

1. **Scenario text** (if the conversation has a selected scenario)
2. **About me** (global user profile/preferences from Settings > General, if set)
3. **Agent system prompt** (character/persona)
4. **Autopilot stop-tool instructions** (only if autopilot is enabled *and* the tool is enabled in settings)

### Context trimming

Each agent is given the conversation history trimmed to fit its configured `contextWindowTokens`. Trimming uses a best-effort token estimate heuristic with a safety margin.

### Autopilot behavior (AI-only loop)

When the client calls `/turn` with `autopilot: true`, the server runs a continuous AI loop:

- **User turns are removed from the loop** (no blank/placeholder user messages).
- Agents continue to take turns in participant order until stopped.
- In-memory history is bounded to avoid unbounded growth during long runs.

### “Stop autopilot” tool (AI-driven)

If enabled in Settings > Autopilot, agents can stop autopilot by appending a final line exactly:

```json
{"crosstalk_tool":"stop_autopilot","message":"<short reason>"}
```

When detected, the server:

- strips the JSON tool line from the persisted assistant message
- emits `autopilot_stopped` with `{ agentId, agentName, message }`
- ends the loop and returns control to the user

### User-visible notifications

If configured in Settings > Autopilot, the chat client reacts to `autopilot_stopped` by:

- playing a short “ding”
- showing a modal
- firing a desktop notification (if the browser permission is granted)

## UI (pages)

Reference: `src/app/**`

- `/settings`: redirects to `/settings/endpoints`
- `/settings/endpoints`: endpoints (connection configs)
- `/settings/agents`: agents (characters)
- `/settings/scenarios`: scenarios (shared chat context)
- `/settings/autopilot`: autopilot tool + notification preferences
- `/settings/general`: global settings (currently: user display name)
- `/chat/[id]`: main chat view (scenario selector + participants panel on the left; transcript on the right)
- `/chats`: conversation history list (including fork provenance)

Settings UI is split into section routes with a shared layout + left nav:

- `src/app/settings/layout.tsx`
- `src/app/settings/settings-nav.tsx`
- `src/app/settings/endpoints/endpoints-client.tsx`
- `src/app/settings/agents/agents-client.tsx`
- `src/app/settings/scenarios/scenarios-client.tsx`
- `src/app/settings/autopilot/autopilot-client.tsx`
- `src/app/settings/general/general-client.tsx`

## Provider adapters

Reference: `src/lib/providers/**`

- `openai.ts`: OpenAI
- `anthropic.ts`: Anthropic
- `openai_compatible.ts`: OpenAI-compatible servers (vLLM, LM Studio, etc.)
- `ollama.ts`: Ollama

Adapters support:

- **model listing** (used by Settings)
- **streaming chat** (used by `/turn`)

LLM settings are passed through where supported:

- `temperature`
- `maxTokens` (for Ollama this maps to `num_predict`)

## Endpoint testing and failure reporting

Reference: `src/app/api/endpoints/[id]/test/route.ts`

Endpoint test failures return structured JSON with:

- a human-friendly `message`
- detailed diagnostics under `details` (e.g., DNS errors, connection refused, upstream response issues)

The Settings UI surfaces this in a modal when a test fails.

