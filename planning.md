## Crosstalk — Project Planning

### Purpose
Build a self-hosted web app that lets **two or more LLM endpoints** “talk” in a shared conversation, with optional user participation.

### Key requirements (captured)
- **Any number of endpoints**, configurable via a Settings page
- **Provider-aware** API formatting (OpenAI, Anthropic, OpenAI-compatible, Ollama)
- **Per-endpoint system prompts**, editable at runtime
- **Round-robin orchestration** with full-history visibility (trimmed per endpoint’s context window)
- **Stop** generation mid-stream (discard partial output)
- **Autopilot** toggle (temporary UI state): auto-skip user turns until turned off
- **Persistence** for endpoints + conversations + messages (DB-backed)
- **Containerized**: main app serves UI/API on **port 54321**, DB is a separate container

### Architecture (implemented)
#### Containers
- **App container**: Next.js (UI + API routes)
- **DB container**: Postgres (persistence)

`docker-compose.yml` defines both services; the app listens on `0.0.0.0:54321`.

#### Components
- **UI**: React (Next.js App Router)
- **API**: Next.js route handlers (REST + SSE stream)
- **Persistence**: Postgres + Prisma
- **Providers**: adapter layer that supports model listing + streaming chat for:
  - OpenAI
  - Anthropic (Claude)
  - OpenAI-compatible servers (vLLM, LM Studio, etc.)
  - Ollama

### Data model
Stored in Postgres via Prisma (`prisma/schema.prisma`):
- `Endpoint`: provider type, base URL (when applicable), selected model, ordering, enabled flag, per-endpoint `systemPrompt`, context window override, and **encrypted** API key fields.
- `Conversation`: container for a chat history
- `Message`: user/assistant/system messages; assistant messages include the `endpointId`
- `Run`: checkpoints each “turn” execution (running/completed/stopped)

### Secret handling
- Endpoint API keys are stored **encrypted at rest** using **AES-256-GCM**.
- The encryption master key is provided via `CROSSTALK_ENCRYPTION_KEY` (environment variable).
- No secrets are committed to the repository.

### Chat orchestration
#### Turn flow
1. User starts the round (Send or Skip).
2. Enabled endpoints respond **in configured order**.
3. Each endpoint receives:
   - per-endpoint system prompt (injected appropriately)
   - full conversation history so far (trimmed per endpoint’s context window override)

#### Context trimming
Because tokenization differs by provider/model, trimming uses a best-effort heuristic and a safety margin. Users can set `contextWindowTokens` per endpoint to tune trimming behavior.

#### Stop + Autopilot
- **Stop** aborts the current streaming generation and ends the round; partial output is discarded.
- **Autopilot** (client-only toggle) automatically sends Skip whenever it becomes the user’s turn (until turned off).

### API surface
See `README.md` for the current endpoint list. The core streaming endpoint is:
- `POST /api/conversations/:id/turn` (SSE)

### Current status
MVP core requirements are implemented:
- Settings UI for endpoints (CRUD, reorder, model listing, system prompt, test)
- Chat UI (Send/Skip, Stop, Autopilot, streaming transcript)
- Persistence (Postgres/Prisma) and encrypted endpoint secrets
- Dockerfile + docker-compose for containerized deployment on port 54321


