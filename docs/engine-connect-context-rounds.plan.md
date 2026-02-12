## Engine “Connect” + context awareness + round-based summarization

### Goals
- Replace “Load models” with a **Connect** flow that:
  - validates connectivity/auth
  - discovers **models + model capabilities**
  - discovers **context window metadata** where the engine supports it (e.g. LM Studio `loaded_context_length`, Ollama `*.context_length`)
  - gates saving endpoints on a successful Connect (with a clear error modal when it fails)
- Make the platform **environment-aware** so system utilities (summarization) can compute safe budgets from **discovered context limits** rather than heuristics.
- After context is known, improve summarization chunking to prefer **whole conversation rounds** (never split a message; prefer not to split a round).

### Phase C — Engine-specific Connect + endpoint status UX (foundation)
**Backend**
- Extend provider/engine selection to include first-class engines:
  - `LM_STUDIO`
  - `VLLM`
  - `OLLAMA`
  - `OPENAI`
  - `ANTHROPIC`
  - keep a fallback `OPENAI_COMPATIBLE` for “Other OpenAI-compatible”
- Add engine introspection helpers (server-side) that return:
  - `models: [{ id, label?, maxContextTokens?, loadedContextTokens?, capabilities?, state? }]`
  - `ok` + `error` details on failure
- Implement:
  - `POST /api/endpoints/preview/connect` to connect using draft config (no DB write)
  - `POST /api/endpoints/[id]/connect` to connect using saved endpoint config (uses decrypted API key)

**UI (Settings > Endpoints)**
- Replace “Load models” with **Connect** in:
  - System Endpoint setup + System Endpoint card
  - Agent endpoint cards (and the create-new-endpoint form)
- New endpoint creation flow:
  - user enters minimal connection fields
  - must click **Connect** successfully before Save is enabled
- Existing endpoint cards:
  - on page load, auto-connect each endpoint (throttled) to compute a green/red status indicator
  - a red status opens a modal with exact failure (HTTP status, error body, network issues)

**Engine specifics**
- **LM Studio**: `GET /api/v0/models` (supports `max_context_length`, `loaded_context_length`, `capabilities`, `state`)
- **Ollama**:
  - list: `GET /api/tags`
  - per-model details: `POST /api/show` (extract `*.context_length` from `model_info`)
- **vLLM**:
  - list: `GET /v1/models`
  - context metadata best-effort (attempt `/metrics` parsing for a `max_model_len`-like signal; else unknown + manual override)
- **OpenAI**:
  - list models via `GET /v1/models` (context window metadata not returned; use curated mapping or treat as unknown with warning)

### Phase B — System Endpoint context-aware budgeting + safe caps
- Extend System Endpoint settings to store discovered context metadata for the selected model:
  - `systemModelMaxContextTokens` (marketing max)
  - `systemModelLoadedContextTokens` (effective loaded context; preferred)
- Summarizer uses effective context:
  - \(C = loadedContext ?? maxContext ?? fallback\)
  - reserves output tokens \(O\), reserves previous-summary input \(S\), overhead \(H\), buffer \(B\)
  - transcript budget: \(T \le C - O - S - H - B\) (worst-case \(S \approx O\))
- Clamp system summary output to `summaryMaxTokens` (default reasonable value), and use a smaller cap for intermediate chunks.
- (Optional but recommended) Clamp per-agent `maxResponseTokens` to a “summarizable maximum” derived from the system context so a single message never exceeds the summarizer’s message-level fallback budget.

### Phase A — Round indexing + round-packed chunking
- Persist a `roundIndex` on each `Message` created by `/turn`:
  - non-autopilot: the request’s user message (if any) + the subsequent agent loop share one `roundIndex`
  - autopilot: each full pass through `agentsInOrder` increments `roundIndex`
- Summarizer chunking:
  - primary atomic unit: **round** (pack whole rounds up to budget)
  - fallback atomic unit: **message** (if a single round cannot fit)
  - never split a message

### Testing / verification
- Unit tests:
  - LM Studio / Ollama connect response parsing
  - system context budget math and clamp behavior
  - round packing vs message fallback
- Manual:
  - Connect succeeds/fails with actionable error modal
  - system endpoint shows discovered context + model list
  - summarization uses budgets derived from discovered context

