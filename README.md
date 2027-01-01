# Crosstalk

Multi-LLM “chatroom” software: connect **two or more** LLM endpoints and have them take turns responding, with optional user interaction.

The UI is served on **port 54321**.

## What it does
- Configure **any number** of endpoints (connection configs) via **Settings**:
  - OpenAI
  - Anthropic (Claude)
  - OpenAI-compatible servers (vLLM, LM Studio, etc.)
  - Ollama
- Configure **agents (characters)** that *reuse* endpoints:
  - Pick which endpoint the agent uses
  - Pick a model from a fetched **model list**
  - Set a **per-agent system prompt**
  - **Import character cards** from a file or link (SillyTavern/Chub/RisuAI PNG or JSON, CHARX, Backyard AI, LobeHub, Open WebUI) with portraits, scenarios, greetings and lorebooks, and **export** agents as PNG or JSON cards
  - Set a **character description** (display + participant selection)
  - Switch on **tools**: time and date, and any **MCP server** added under Settings > Tools
- **Test** endpoint connectivity (shows status + last tested time).
- Run a conversation where:
  - The user goes first.
  - Agents respond **in order**.
  - Each agent sees **full conversation history so far**, trimmed to fit its context window. Crosstalk reads the model's maximum from the server.
- User controls:
  - **Send / Skip** (Skip appears if the input is empty)
  - **Stop** (cancels the current AI generation; partial output is discarded)
  - **Autopilot** (auto-Skip on each user turn until turned off; temporary UI toggle)

## Persistence + secrets
- Chat history and endpoint configs are persisted to **Postgres**.
- Endpoint API keys are stored **encrypted at rest** (AES-256-GCM) using `CROSSTALK_ENCRYPTION_KEY` (provided via environment variable).
- No secrets are committed to the repo.

## Observability (OpenTelemetry)

Crosstalk exports **traces, metrics, and logs** via OpenTelemetry (OTLP) and includes **AI/LLM-specific telemetry** (token usage, TTFT/latency, prompt/response OTEL logs correlated to spans).

- Implementation guide: [`docs/observability-otel.md`](docs/observability-otel.md)
- As-built snapshot (including observability section): [`docs/current-state.md`](docs/current-state.md)

## Quickstart (Docker Compose)
1. Create a `.env` file (not committed). You can start from `env.example`:

```bash
cp env.example .env
```

2. Fill in required values in `.env`:
- `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD`
- `CROSSTALK_ENCRYPTION_KEY` (a strong random secret)

3. Start:

```bash
docker compose up --build
```

4. Open:
- `http://localhost:54321`

### Voices: run Qwen3-Omni yourself

Agents can speak and listen with Qwen3-Omni. Two Docker Compose setups start it on your own NVIDIA GPU:

- [`deploy/qwen3-omni`](deploy/qwen3-omni/README.md): full size, for 48 GB or more
- [`deploy/qwen3-omni-32gb`](deploy/qwen3-omni-32gb/README.md): trimmed, for 32 GB

## Dev mode (hot reload)
### Option A: run locally (fastest)

Requires **Node 24+**.

```bash
npm install
npm run dev
```

Then open `http://localhost:54321`.

### Option B: run in Docker with hot reload
This uses a compose override that bind-mounts your repo into the container.

```bash
docker compose -f docker-compose.yml -f docker-compose.dev.yml up --build
```

Then open `http://localhost:54321`. Editing files under `src/` should update immediately.

## Local dev (without Docker)
You can also run the Next.js dev server:

```bash
npm install
npm run dev
```

You’ll need a Postgres database and `DATABASE_URL` set in your environment.

## UI paths
- `/` Home
- `/settings` Endpoints + Agents settings
- `/chat/:id` Conversation view

## API (minimal)
Settings:
- `GET /api/settings`
- `PATCH /api/settings`

Endpoints:
- `GET /api/endpoints`
- `POST /api/endpoints`
- `GET /api/endpoints/:id`
- `PATCH /api/endpoints/:id`
- `DELETE /api/endpoints/:id`
- `GET /api/endpoints/:id/models`
- `POST /api/endpoints/:id/test`

Agents:
- `GET /api/agents`
- `POST /api/agents`
- `GET /api/agents/:id`
- `PATCH /api/agents/:id`
- `DELETE /api/agents/:id`
- `POST /api/agents/import` (character cards; see `docs/current-state.md`)
- `GET /api/agents/:id/export`

Conversations:
- `GET /api/conversations`
- `POST /api/conversations`
- `GET /api/conversations/:id/messages`
- `GET /api/conversations/:id/participants`
- `PUT /api/conversations/:id/participants`
- `POST /api/conversations/:id/turn` (SSE stream)
- `POST /api/conversations/:id/stop`

