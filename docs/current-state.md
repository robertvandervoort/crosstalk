# Crosstalk — Current state

Last updated: 2026-12-31 13:53 CST

## High-level

Crosstalk is a self-hosted multi-agent LLM “chatroom”: you configure **endpoints** (connection details) and create **agents** (characters) that reuse those endpoints. A conversation runs with **multiple agents taking turns**, streaming responses over SSE, with optional user participation.

## Runtime / deployment

- **Web app**: Next.js App Router (UI + API routes)
- **DB**: Postgres via Prisma
- **Default port**: the app serves on **54321** (see `docker-compose.yml`)

## Observability (OpenTelemetry)

Crosstalk exports **traces, metrics, and logs** via **OpenTelemetry (OTLP)** to an OTEL Collector (configured in env). The implementation emphasizes **AI/LLM observability** so you can correlate **slow spans** with the exact prompt and response (with safe truncation), plus token usage.

### Startup + exporters

- Next.js uses `src/instrumentation.ts` (Node runtime) to initialize OTEL at server startup.
- OTEL SDK initialization lives in `src/instrumentation.node.ts`:
  - **Traces exporter**: OTLP/HTTP (uses `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` or `OTEL_EXPORTER_OTLP_ENDPOINT`)
  - **Metrics exporter**: OTLP/HTTP (uses `OTEL_EXPORTER_OTLP_METRICS_ENDPOINT` or `OTEL_EXPORTER_OTLP_ENDPOINT`)
  - **Logs exporter**: OTLP/HTTP (uses `OTEL_EXPORTER_OTLP_LOGS_ENDPOINT` or `OTEL_EXPORTER_OTLP_ENDPOINT`)
  - **Resources**: `OTEL_SERVICE_NAME` + `OTEL_RESOURCE_ATTRIBUTES` (plus `deployment.environment` when set)
- Prisma spans are enabled via `@prisma/instrumentation`.

### Traces (spans + events)

- **API routes**: Next.js built-in spans cover all `/api/**` route handlers.
- **DB**: Prisma query spans via `@prisma/instrumentation`.
- **LLM calls**: a span per LLM streaming call:
  - span name: `crosstalk.llm.chat`
  - operations: `turn`, `regenerate`, `summary`
  - key attributes:
    - `crosstalk.endpoint.id`, `crosstalk.endpoint.name`, `crosstalk.endpoint.provider_type`
    - `crosstalk.agent.id`, `crosstalk.agent.name` (when applicable)
    - `gen_ai.request.model`
    - `gen_ai.usage.{input_tokens,output_tokens,total_tokens}` (reported when available; otherwise estimated)
    - `crosstalk.llm.{duration_ms,time_to_first_token_ms,delta_count}`
  - optional span events (previews only): `crosstalk.llm.prompt_preview`, `crosstalk.llm.response_preview`

### Logs (OTEL logs correlated to traces)

Logs are emitted as OTEL log records and include `trace_id` / `span_id` attributes for correlation.

- **LLM prompt**: `crosstalk.llm.prompt` (messages payload, truncated + hashed)
- **LLM response**: `crosstalk.llm.response` (response payload, truncated + hashed, token counts, latency, finish reason)
- **Persisted chat messages**: `crosstalk.chat.message` for `USER` and `ASSISTANT` messages (truncated + hashed)
- **Server errors**: `next.onRequestError` via `onRequestError` in `src/instrumentation.ts`

### Metrics (Prometheus-friendly)

- Counter: `crosstalk.llm.tokens`
  - labels include `crosstalk.endpoint.name` / `crosstalk.endpoint.id`
  - token dimension: `crosstalk.token.type` = `input|output|total`
  - source dimension: `crosstalk.token.source` = `reported|estimated`
  - also includes model/provider/agent labels for slicing
- Histograms:
  - `crosstalk.llm.latency_ms`
  - `crosstalk.llm.time_to_first_token_ms`

### Configuration knobs

See `.env` / `env.example` (passed into the container via `docker-compose.yml`):

- OTEL: `OTEL_SERVICE_NAME`, `OTEL_RESOURCE_ATTRIBUTES`, `OTEL_EXPORTER_OTLP_*`, `OTEL_TRACES_SAMPLER*`, `OTEL_PROPAGATORS`, `OTEL_SDK_DISABLED`
- Next OTEL verbosity: `NEXT_OTEL_VERBOSE`
- Crosstalk OTEL knobs:
  - `CROSSTALK_OTEL_LOG_LLM_PROMPT_AND_RESPONSE`
  - `CROSSTALK_OTEL_LOG_CHAT_PAYLOADS`
  - `CROSSTALK_OTEL_CHAT_PAYLOAD_MAX_CHARS`
  - `CROSSTALK_OTEL_INCLUDE_CHAT_IN_SPAN_EVENTS`

`env.example` uses a placeholder collector host and leaves the settings that export chat content (`CROSSTALK_OTEL_LOG_*`, `CROSSTALK_OTEL_INCLUDE_CHAT_IN_SPAN_EVENTS`) **off**; opt in from your own `.env`.

Safety note: Crosstalk **does not put full prompts/responses in baggage** (baggage can propagate via HTTP headers). Full payloads are kept in OTEL logs; spans only contain attributes and optional small previews.

## Core concepts (data model)

Reference: `prisma/schema.prisma`

### Endpoints (connection configs)

`Endpoint` is engine/provider + connection details:

- `providerType`: `OPENAI` | `ANTHROPIC` | `LM_STUDIO` | `VLLM` | `OPENAI_COMPATIBLE` | `OLLAMA`
- `baseUrl`: used by providers/engines that require it (notably `LM_STUDIO`, `VLLM`, `OPENAI_COMPATIBLE`, `OLLAMA`)
- `apiKey*`: stored **encrypted at rest** (AES-256-GCM; see `CROSSTALK_ENCRYPTION_KEY`)

Endpoints are reusable: multiple agents can point at the same endpoint.

- `modelContextTokens` (added 2027-01-01): the longest context of each model, as the server publishes it. It is read when the endpoint is connected, when its models are loaded, or at the first reply. See [Context limits](#context-limits)

#### System Endpoint (utilities)

Crosstalk also supports a single **System Endpoint** used for platform utilities (for example: summarization and background tasks). Unlike agents, the System Endpoint has a single global **model selection** that is not configured per-utility.

The System Endpoint also stores **discovered context metadata** for the selected model when available:

- `loadedContextTokens` (preferred effective context, when the engine exposes it)
- `maxContextTokens` (declared max context)

### Agents (characters)

`Agent` holds persona/model settings (not the network connection):

- `endpointId`: which endpoint the agent uses
- `name`, `characterDescription`
- `systemPrompt`
- `selectedModel`
- LLM controls: `contextWindowTokens`, `temperature`, `maxResponseTokens`. The two limits may be empty, see [Context limits](#context-limits)
- `voice`: speaker for spoken replies (`ethan`, `chelsie`, `aiden`), or null for text only. See [Voices](#voices-and-microphone)
- `clock`: whether the agent may use the time and date tools. See [Tools and MCP servers](#tools-and-mcp-servers)
- `enabled` + `sortOrder`
- Character fields (added 2026-12-27 17:29 CST): `nickname`, `exampleDialogue`, `postHistoryInstructions`, `greetings`, `groupGreetings`, `creatorNotes` (never sent to the model), `tags`, `defaultScenarioId`
- `sourceFormat` + `sourceCard`: the card an imported agent came from, kept unmodified (without its image)
- `AgentAvatar`: the portrait, stored in Postgres in its own table so agent queries do not load image bytes

### MCP servers (added 2027-01-01)

`McpServer` holds a tool server's address, its tools, the ones that are switched on, and its sign-in or access key (encrypted like API keys). `AgentMcpServer` links it to the agents that may use it. `Message.toolCalls` keeps the tools used for a reply, with their results.

The `20270101120000_tools` migration also handles a database that was used with the old, unmerged `MCP` branch: servers, access keys, tool choices and agent links are copied over, and the old tables stay as `OldMcpServer`, `OldAgentMcpServer` and `OldAgentMcpTool`. Not carried over: servers run as a local program, and secrets sent in a custom header. Tools are now chosen per server, so an agent can use every tool that any agent had.

### Lorebooks (added 2026-12-27 17:29 CST)

`Lorebook` holds `LorebookEntry` rows: facts added to a prompt only when their keywords appear in recent messages. A book is linked to any number of agents (`AgentLorebook`) or applies to all agents. Each book has a scan depth (default 4 messages) and token budget (default 1024). Logic: `src/lib/characters/lorebook.ts`.

### Scenarios (shared chat context)

`Scenario` defines shared context that can be selected per conversation:

- `scenarioName`: short label used in UI
- `scenarioText`: the actual scenario/context text
- `enabled` + `sortOrder`

### Conversations, participants, messages, runs

- `Conversation`: container for a chat history, optional `scenarioId`, and **fork provenance** (`forkedFromConversationId`, `forkedFromMessageId`)
- `ConversationParticipant`: join table of `Conversation` ↔ `Agent`, with `active` + `sortOrder` (drives turn order)
- `Message`: `USER` / `ASSISTANT` / `SYSTEM`, associated to `agentId` for assistant messages (and `endpointId` is still present for legacy/back-compat). New messages also store a per-conversation `roundIndex` used for round-aware summarization.
- `Run`: tracks a `/turn` execution (`PENDING`/`RUNNING`/`COMPLETED`/`STOPPED`/`ERROR`)
- `AppSetting`: key/value store for global settings (user name, about-me profile, response guidelines, system endpoint selection, autopilot settings)

## API surface (primary)

Reference: `src/app/api/**`

- **Settings**: `GET|PATCH /api/settings`
- **Endpoints**:
  - `GET|POST /api/endpoints`
  - `GET|PATCH|DELETE /api/endpoints/:id`
  - `POST /api/endpoints/:id/connect` (health + model discovery + metadata)
  - `POST /api/endpoints/:id/test` (legacy/basic model-list test)
  - `POST /api/endpoints/preview/connect` (connect for draft configs; no DB write)
- **Agents**: `GET|POST /api/agents`, `GET|PATCH|DELETE /api/agents/:id`
  - `POST /api/agents/import` (multipart `file` or `url`; returns a preview, or saves when `choices` is sent)
  - `GET /api/agents/:id/export?format=png|json` (download as a character card)
  - `GET|PUT|DELETE /api/agents/:id/avatar` (raw image body)
- **Lorebooks**: `GET|POST /api/lorebooks`, `GET|PATCH|DELETE /api/lorebooks/:id`, `POST /api/lorebooks/:id/entries`, `PATCH|DELETE /api/lorebooks/:id/entries/:entryId`
- **MCP servers**: `GET|POST /api/mcp-servers`, `PATCH|DELETE /api/mcp-servers/:id`
  - `POST /api/mcp-servers/:id/connect` (reads the tools, or returns `authorizeUrl` when a sign-in is needed)
  - `GET /api/mcp-servers/callback` (return address of the sign-in page)
- **Scenarios**: `GET|POST /api/scenarios`, `GET|PATCH|DELETE /api/scenarios/:id`
- **Conversations**:
  - `GET|POST /api/conversations`
  - `GET|PATCH /api/conversations/:id`
  - `GET /api/conversations/:id/messages`
  - `GET|PUT /api/conversations/:id/participants`
  - `POST /api/conversations/:id/turn` (SSE stream)
  - `POST /api/conversations/:id/stop`
  - `POST /api/conversations/:id/transcribe` (WAV body in, `{ text }` out)
  - `POST /api/conversations/:id/fork`
  - `GET|POST /api/conversations/:id/greetings` (list opening greetings; save one as the first message, 409 once the chat has started)

## Chat orchestration (turns, streaming, autopilot)

Reference: `src/app/api/conversations/[id]/turn/route.ts`

### Streaming events (SSE)

The `/turn` endpoint streams a sequence of JSONL/SSE events such as:

- `agent_started`
- `agent_delta`
- `agent_audio` (`{ agentId, sampleRate, pcm }`, base64 mono 16-bit PCM; only for spoken replies)
- `agent_tool` (`{ agentId, tool }`: a tool was started, or is done or failed with its result)
- `agent_finished`
- `agent_error`
- `stopped`
- `autopilot_stopped`

### Prompt composition order

For each agent response, the combined system prompt is:

1. **Scenario text** (the conversation's selected scenario; if none, the agent's default scenario)
2. **About me** (global user profile/preferences from Settings > General, if set)
3. **Conversation summary so far** (if present; generated by the System Endpoint and stored per conversation)
4. **Agent system prompt** (character/persona), with triggered lorebook entries before and after it, then the example dialogue
5. **Response guidelines** (global response-format/style preferences from Settings > General, if set)
6. **Autopilot stop-tool instructions** (only if autopilot is enabled *and* the tool is enabled in settings, and never for a spoken reply)
7. **Tool instructions** (only for agents with tools: how to use them, plus what each MCP server says about its own)
8. **Spoken reply instructions** (only when the reply is spoken: plain sentences, no Markdown)

Outside the system prompt, lorebook entries with a chat depth are inserted into the history as `[Background: ...]` user messages, and the agent's **post-history instructions** follow the turn cue in the last message.

### Characters: macros and import (added 2026-12-27 17:29 CST)

- **Macros** (`src/lib/characters/macros.ts`): `{{char}}`, `{{user}}`, `{{group}}`, `{{random:a,b}}`, `{{pick:a,b}}`, `{{roll:d20}}`, `{{date}}`, `{{time}}` and others are expanded each time a prompt is built, so stored text keeps the macro. They work in system prompts, scenarios, greetings, example dialogue, post-history instructions and lorebook entries. Unknown macros are left as written; block helpers such as `{{#if}}` are not supported.
- **Import** (`src/lib/characters/cards.ts`, `containers.ts`): Character Card V1/V2/V3 (PNG or JSON), CHARX, Backyard AI `.byaf`, LobeHub agents and Open WebUI models. Nothing is saved until the user confirms the preview. Limits: 50 MB per file, 10 MB per portrait.
- **Import by link** (added 2026-12-28 16:06 CST; `src/lib/characters/remote.ts`): accepts character pages on RisuRealm, AICharacterCards, Pygmalion and LobeHub, GitHub file pages, and direct links to card files. Portraits that a card only links to are downloaded for link imports, not for file imports.
  - Chub returns 403 to other apps, so its links get a message asking for the downloaded file. JanitorAI and Character.AI offer no card download. Backyard AI has shut down; exported `.byaf` files still import.
  - The server does the downloading, so private and local addresses are refused, including after a redirect and for portrait links. The address is checked in the DNS lookup used by the connection itself.
  - The previewed link is kept in memory for 15 minutes, so saving or previewing it again does not download it again (AICharacterCards refuses the same card twice within 30 minutes).
- **Export** (added 2026-12-28 16:06 CST; `src/lib/characters/exportCard.ts`): PNG with V2 and V3 data, or V3 JSON without the portrait. Includes the default scenario and all linked, enabled lorebooks (combined into one); excludes global lorebooks, the endpoint and the model. Fields of an imported card that Crosstalk does not use are kept. Lorebook depth is written in SillyTavern's fields. Text and EXIF data already in the portrait is removed.
- Regular expressions in lorebook keys come from downloaded files, so they run with a 50 ms limit.
- `src/lib/characters/characterPrompt.ts` builds the per-agent parts for both `/turn` and regenerate.
- Coverage: `src/lib/characters/*.test.ts`, `tests/e2e/characters.spec.ts`. The e2e test needs a real database and creates, then deletes, its own records; set `E2E_BASE_URL` to test a server on another port, and `E2E_LLM_HOST=host.docker.internal` when that server runs in Docker.

### Summaries (manual + automatic long-term memory)

- **Manual (ad-hoc)**: the chat UI provides a **Summarize** button that generates a new summary using the configured **System Endpoint** and shows it in a modal alongside prior summaries.
- **Modal UX**: the summary modal is bounded to the viewport and uses an internal scrollbar for long summaries and past summaries.
- **Stored**: summaries are persisted and linked to a conversation + a message boundary (`upToMessageId`) so they’re ordered and attributable.
- **Automatic (intervals)**: during long autopilot runs, the server periodically creates an `AUTO` summary (best-effort) and then injects the latest summary into subsequent agent turns so models can maintain continuity beyond their context window.
- **Round-aware chunking**: summary generation chunks the transcript by **whole rounds** when possible (never splits a message; falls back to message-level only when a single round cannot fit the budget).
- **Chunk timeout + split retry**: each summary LLM call times out after 90s. A timed-out chunk is split into smaller pieces and retried (up to two levels deep). Every attempt gets its own `crosstalk.llm.chat` span, with `crosstalk.summary.split_depth` and, on timeout, `crosstalk.summary.timed_out`.
- **Markdown normalization**: summary output is normalized (e.g. malformed table separators) before it is stored; OTEL response logs keep the model's original output.
- **Inline display (optional)**: Settings > General includes a summary display mode that controls whether stored summaries also appear inline in the chat transcript.

### Turn cue (multi-agent continuity)

For each agent request, the server:

- Sends prior agent utterances as `assistant` role messages, with speaker attribution in the content (e.g. `Alice: ...`).
- Appends an **ephemeral final `user` message** like “It is now Alice’s turn…”, so the last message is always a user instruction telling the current agent to respond to the most recent message above.

This turn cue is **not persisted** to Postgres; it exists only in the per-request payload sent to the LLM provider.

### Regenerate (per-message)

The chat UI provides a **Regenerate** button on each persisted assistant message.

- Client calls `POST /api/conversations/:id/messages/:messageId/regenerate` (SSE).
- Server rebuilds the prompt using the conversation history **up to (but not including)** the target message, then re-runs the original agent.
- The regenerated output **updates the existing `Message` row in Postgres** (in-place).

Note: regenerating a historical message does **not** automatically regenerate or delete subsequent messages; it only replaces that message’s content.

### Context limits

Changed 2027-01-01. Reference: `src/lib/llm/limits.ts`, `src/lib/repos/modelContext.ts`, `src/lib/tools/run.ts`.

- **The model's maximum** comes from the server: `max_model_len` (vLLM), `context_length` or `context_window` (OpenRouter, Groq and similar), `max_input_tokens` (Anthropic). Some servers publish none; an agent's own number is then used as it is.
- **An agent's context** is the model's maximum when the field is empty. Its own number can be from 2048 up to that maximum. A higher one is lowered, on saving and on every reply, so an agent keeps working when its server is restarted with a shorter context.
- **The response limit** is from 64 up to half of the agent's context. Empty means a quarter of it, at most 4096.
- **Every request is made to fit**: instructions, tools, history, tool results and the reply together. The oldest messages are left out first; the newest message and the one it replies to always stay. Tool results are shortened, the longest first, and say so at the end. They get at least half of the free room.
- Tokens are estimated, not counted. The estimate is careful with JSON, which takes about twice as many tokens per character as English. If the server still says that a request is too long, it is made shorter and sent again, up to three times.
- When instructions and tools alone fill the context, the chat says so and what to change.

When the System Endpoint’s context metadata is known, summarization uses that effective context (`loadedContextTokens` preferred) to compute safer chunk budgets, and the server clamps agent output token budgets to a **summarizable maximum** so single-message fallback summarization is always safe.

### Voices and microphone

Added 2026-12-31 13:53 CST. Needs an endpoint that serves Qwen3-Omni with vLLM-Omni (provider type `VLLM` or `OPENAI_COMPATIBLE`).

- **Spoken replies**: when `/turn` gets `speak: true`, agents with a `voice` are asked for text and audio (`modalities` + `speaker`), and the sound is streamed on as `agent_audio`. Other agents in the same chat stay text only.
- vLLM-Omni speaks every reply unless told not to, so `VLLM` endpoints always get an explicit `modalities: ["text"]` for text replies.
- **Pacing** (`src/lib/voice/pacing.ts`): speech is made faster than it plays, so the server starts the next agent only when 4 seconds or less are left to hear. This keeps autopilot from running ahead of the listener.
- **Playback** (`src/lib/voice/player.ts`): pieces are scheduled back to back with Web Audio. **Stop**, turning **Voices** off and pressing **Talk** all silence it. The Voices switch is saved per browser (`localStorage`, `crosstalk.voices`).
- **Microphone** (`src/lib/voice/recorder.ts`): **Talk** records, **Send speech** ends it. The browser converts the recording to a 16 kHz WAV, the model of the first active agent with a voice writes it down, and the text is sent as the user's message. Browsers only allow the microphone over https or on `localhost`.
  - While recording, the chat shows a level bar and a microphone picker (saved per browser, `crosstalk.microphone`). A silent recording is refused with the microphone's name, because the model makes up a sentence for silence.
- Audio is not stored. Regenerating a message is text only.
- The stop-autopilot tool is left out for spoken replies, because its JSON line would be read aloud. A chat where every agent speaks runs on autopilot until the user stops it.
- Coverage: `src/lib/voice/voice.test.ts`, `src/lib/providers/openai_compatible.test.ts`, `tests/e2e/voice.spec.ts`.

### Tools and MCP servers

Added 2027-01-01. Reference: `src/lib/tools/**`, `src/lib/mcp/**`.

- **Loop** (`run.ts`): the model asks for tools, Crosstalk runs them and asks again, up to 4 rounds. If the model repeats itself or runs out of rounds, the last request holds the results as plain text and offers no tools.
- **Time and date** (`clock.ts`): switched on per agent. The user's time zone comes from the browser. Results also give the time in words, because Qwen3-Omni garbles digits when it speaks.
- **MCP** (`src/lib/mcp/client.ts`): streamable HTTP only. Access is open, by access key (bearer), or by browser sign-in (OAuth with PKCE and dynamic client registration). New tools start switched on only when the server marks them read-only.
- **Own history only**: an agent sees its own earlier tool use in the prompt, not that of others. Old time and date answers are hidden so that it asks again.
- **vLLM without a tool-call parser** refuses `tool_choice: "auto"`. Crosstalk then sends `"none"`, which still shows the tools to the model, and reads the `<tool_call>` text itself (`inlineCalls.ts`). Qwen3-Omni therefore needs no special server options.
- **Speech**: a request for a tool is never spoken. The request is ended as soon as the call is complete, so the reply starts about 1 to 2 seconds after the question instead of about half a second.
- Crosstalk has no login. Anyone who can open it can use the connected servers, such as a server with private notes.
- Known limits (Qwen3-Omni): it sometimes uses a tool it does not need, works out the weekday from an earlier answer, or starts a reply with its own name.
- Tool use with Anthropic and Ollama has not been tried against the live services.
- Docker Compose setups for a Qwen3-Omni server are in `deploy/qwen3-omni` (48 GB or more) and `deploy/qwen3-omni-32gb`. Both share `deploy/qwen3-omni/prepare.py`, which downloads the weights or uses the folder in `QWEN3_OMNI_WEIGHTS`.
- Coverage: `src/lib/tools/tools.test.ts`, `src/lib/providers/openai_compatible.test.ts`, `tests/e2e/tools.spec.ts`.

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

- **Light/dark theme** (added 2026-12-27 00:27 CST): follows the OS preference until the user picks a mode with the header switch (`src/components/theme-toggle.tsx`); the choice is saved per browser in `localStorage` (`crosstalk-theme`).
  - `src/lib/theme.ts` provides an inline `<head>` script that sets `data-theme` on `<html>` before first paint. `src/app/global.css` defines the colors per theme and sets `color-scheme` so native controls (notably `<select>` menus) match.
  - Use the theme tokens (`text-ink/70`, `border-ink/10`, `bg-well`, `bg-background`, `text-on-ink`, `text-danger`, ...) in components, not literal `white`/`black` classes, which are unreadable in one of the themes. Exceptions: modal backdrops and text on the red danger button.
  - Coverage: `tests/e2e/theme.spec.ts` checks text contrast (4.5:1) on settings and chat pages in both themes, plus switch behavior and persistence.
- **Math in chat** (added 2026-12-27 01:10 CST): LaTeX in assistant messages and summaries is typeset with KaTeX (`remark-math` + `rehype-katex`). Display-only; stored messages are unchanged.
  - `src/lib/markdown/math.ts` rewrites `\(...\)` and `\[...\]` to `$$` math before Markdown parsing and skips code. Single-dollar `$...$` is not supported, so prices are not mistaken for math.
  - Equations that never get their closing `\]` or `\)` (typically a reply cut off by the output token limit) are still typeset, with open braces/environments completed (added 2026-12-27 14:08 CST).
  - KaTeX runs after HTML sanitizing. Keep the `katex` version in `package.json` in step with the one `rehype-katex` uses, since the stylesheet comes from it.
  - Text is shown raw while a reply is streaming and typeset when it finishes.
  - Coverage: `src/lib/markdown/math.test.ts`, `tests/e2e/math.spec.ts`.
- **Chat scrolling** (added 2026-12-27 17:17 CST): the transcript follows streaming text until the reader scrolls up, then stays where they left it. Following resumes when they scroll back to the end, click the down-arrow button (bottom right, shown only when not following), or press Send/Skip. Streaming no longer scrolls the page itself.
  - `src/components/stick-to-bottom.tsx`; coverage in `tests/e2e/chat-scroll.spec.ts`.
- System Endpoint setup requires a valid Base URL before **Connect** becomes enabled; Connect is positioned between the Base URL/API key inputs and the model selector to keep the flow obvious.
- Agent endpoint creation likewise keeps **Connect** disabled until Base URL validation passes (where applicable), and presents Connect as a centered call-to-action between the connection inputs and the status box.

- `/settings`: redirects to `/settings/endpoints`
- `/settings/endpoints`: endpoints (connection configs)
- `/settings/agents`: agents (characters), including **Import character** (file or link) and card export
- `/settings/scenarios`: scenarios (shared chat context)
- `/settings/lorebooks`: lorebooks and their entries, including lorebook file import
- `/settings/tools`: MCP servers (add, connect or sign in, switch tools on and off). Each agent's own choice is under **Tools** in `/settings/agents`
- `/settings/autopilot`: autopilot tool + notification preferences
- `/settings/general`: global settings (user display name, about-me profile, response guidelines)
- `/chat/[id]`: main chat view (scenario selector + participants panel on the left; transcript on the right). An empty chat offers the active agents' greetings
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

Reference: `src/app/api/endpoints/[id]/connect/route.ts`

Endpoint connect failures return structured JSON with:

- a human-friendly `message`
- detailed diagnostics under `details` (e.g., DNS errors, connection refused, upstream response issues)

The Settings UI surfaces this in a modal when a connect fails (and the failure indicator is clickable).

