# OpenTelemetry observability (Crosstalk) — as-built + step-by-step guide

Last updated: 2026-02-13 10:06:23 CST

## What this document is

This is a handoff artifact that covers:

- **What is instrumented in Crosstalk today** (traces, metrics, logs, events).
- **How it was implemented** (step-by-step guidance you can apply to a similar Next.js + Prisma + streaming-LLM app).
- **Why this matters for AI-powered apps in production** (performance, troubleshooting, security, governance, cost, and model improvement).

## Quick architecture (signals + flow)

- The app exports **OTLP** (traces, metrics, logs) to an **OTEL Collector** (configured via env).
- Grafana stack typically stores:
  - traces in **Tempo**
  - metrics in **Prometheus**
  - logs in **Loki**
- Crosstalk adds **AI-specific spans, logs, and metrics** so you can correlate:
  - an HTTP request → an LLM call span → the exact prompt/response logs → token counters by inference endpoint.

## As-built: what Crosstalk instruments

### Traces (spans + events)

- **Next.js server spans** (built-in):
  - API route handlers under `src/app/api/**`
  - internal Next spans (enable with `NEXT_OTEL_VERBOSE=1`)
- **Prisma DB spans**:
  - enabled via `@prisma/instrumentation` (query spans show up as children of request/LLM spans)
- **LLM call spans (custom)**:
  - span name: `crosstalk.llm.chat`
  - operations: `turn`, `regenerate`, `summary`
  - attributes include:
    - `crosstalk.endpoint.id`, `crosstalk.endpoint.name`, `crosstalk.endpoint.provider_type`
    - `crosstalk.agent.id`, `crosstalk.agent.name` (when applicable)
    - `gen_ai.request.model`
    - `gen_ai.usage.{input_tokens,output_tokens,total_tokens}` (reported when available; estimated otherwise)
    - `crosstalk.llm.{duration_ms,time_to_first_token_ms,delta_count}`
    - `crosstalk.response.sha256`
  - optional span events (preview only):
    - `crosstalk.llm.prompt_preview`
    - `crosstalk.llm.response_preview`

Primary implementation points:

- `src/app/api/conversations/[id]/turn/route.ts`
- `src/app/api/conversations/[id]/messages/route.ts`
- `src/app/api/conversations/[id]/messages/[messageId]/regenerate/route.ts`
- `src/lib/orchestrator/summarization.ts`

### Logs (OTEL log records)

The app emits **OTEL logs** (OTLP) for high-value AI lifecycle events. These logs include `trace_id` / `span_id` attributes so they can be correlated to the exact span.

- **LLM prompt log**: `crosstalk.llm.prompt`
  - includes the *exact messages sent to the model* (truncated per config), plus a SHA-256 hash per message and overall payload hash
- **LLM response log**: `crosstalk.llm.response`
  - includes the *final model response* (truncated per config), token counts, TTFT, duration, finish reason, and hashes
- **Persisted chat message log**: `crosstalk.chat.message`
  - emitted when `USER` and `ASSISTANT` messages are written to Postgres (content truncated + hashed)
- **Server error log**: `next.onRequestError`
  - emitted via Next’s `onRequestError` hook to capture correlated server errors

Primary implementation points:

- `src/lib/observability/llm.ts`
- `src/lib/observability/chat.ts`
- `src/lib/observability/otel.ts`
- `src/instrumentation.ts` (exports `onRequestError`)

### Metrics

Crosstalk emits low-cardinality metrics suitable for Prometheus:

- Counter: `crosstalk.llm.tokens`
  - dimensions include:
    - `crosstalk.endpoint.name` / `crosstalk.endpoint.id` (this is the Crosstalk “Endpoint” concept: inference service)
    - `crosstalk.token.type` = `input|output|total`
    - `crosstalk.token.source` = `reported|estimated`
    - `gen_ai.request.model`
    - optional agent dimensions (`crosstalk.agent.*`)
- Histograms:
  - `crosstalk.llm.latency_ms`
  - `crosstalk.llm.time_to_first_token_ms`

Primary implementation point:

- `src/lib/observability/llm.ts` (`recordLlmMetrics`)

### Token usage strategy (reported vs estimated)

For every LLM call we attempt to capture token usage:

- **Reported** when the provider returns usage in streaming responses:
  - OpenAI: enabled via `stream_options.include_usage` (for the OpenAI adapter)
  - Anthropic: extracted from stream events (when present)
  - Ollama: extracted from final chunk fields (`prompt_eval_count`, `eval_count`) when present
- **Estimated** when not reported:
  - input token estimate uses Crosstalk’s existing prompt trimming estimator
  - output token estimate uses a best-effort heuristic (`estimateTokensForText`)

Metrics and spans record whether tokens are `reported` or `estimated`.

## Step-by-step: add OTEL observability to a similar app

This section is intentionally written as a “do it yourself” checklist for a typical:

- Next.js App Router app
- Prisma + Postgres
- Streaming LLM calls (SSE)
- Multiple LLM providers/endpoints

### 1) Ensure your collector is reachable from containers

Containers cannot reach the host via `localhost`. Use:

- host LAN IP (like `192.168.1.90`), or
- special DNS names (varies by Docker platform), or
- run the collector in the same docker-compose network.

In Crosstalk we use the host IP in `.env` and pass it into the `app` service via `docker-compose.yml`.

### 2) Add standard OTEL environment variables

At minimum you want:

- `OTEL_SERVICE_NAME`
- `OTEL_RESOURCE_ATTRIBUTES` (e.g. `deployment.environment=local`)
- `OTEL_EXPORTER_OTLP_ENDPOINT` (or per-signal endpoints)
- sampling controls:
  - `OTEL_TRACES_SAMPLER=parentbased_traceidratio`
  - `OTEL_TRACES_SAMPLER_ARG=1.0` (demo)
- `OTEL_PROPAGATORS=tracecontext,baggage`
- a kill switch: `OTEL_SDK_DISABLED=`

Crosstalk also adds application-specific controls for payload logging:

- `CROSSTALK_OTEL_LOG_LLM_PROMPT_AND_RESPONSE=1`
- `CROSSTALK_OTEL_LOG_CHAT_PAYLOADS=1`
- `CROSSTALK_OTEL_CHAT_PAYLOAD_MAX_CHARS=8192`
- `CROSSTALK_OTEL_INCLUDE_CHAT_IN_SPAN_EVENTS=preview`

### 3) Install OpenTelemetry + exporters + Prisma instrumentation

For Node/Next you generally need:

- `@opentelemetry/api`
- `@opentelemetry/sdk-node`
- OTLP exporters for traces/metrics/logs (HTTP or gRPC)
- async context manager (`@opentelemetry/context-async-hooks`)
- `@opentelemetry/instrumentation` for registering instrumentations
- `@prisma/instrumentation`

### 4) Initialize OTEL early in Next.js using `instrumentation.ts`

Create `src/instrumentation.ts` (or root `instrumentation.ts`) and export:

- `register()` — called once at server startup
- optionally `onRequestError` — hook to capture correlated server errors

In Crosstalk:

- `src/instrumentation.ts` imports `src/instrumentation.node.ts` only when `NEXT_RUNTIME === 'nodejs'`
- `src/instrumentation.node.ts` exports `initOtel()` and `register()` awaits it (so the SDK is ready before requests)

### 5) Configure the Node SDK (traces + metrics + logs)

Key points:

- Set a **Resource** with `service.name` (and optionally `service.version`, `deployment.environment`)
- Use OTLP exporters (collector endpoints from env)
- Use an async context manager so span context is preserved across awaits
- Register Prisma instrumentation **before PrismaClient is imported/used**

### 6) Instrument streaming LLM calls (the AI-specific part)

For AI apps, the “usual” HTTP spans are not enough. You need:

- a span around each LLM call (even when streaming)
- TTFT (time-to-first-token) and total latency
- token usage (reported or estimated)
- endpoint identity (your “inference endpoint”, not your API route)
- logs containing the exact prompt and response (with guardrails)

#### Practical pattern for streaming (AsyncGenerator)

Many apps implement streaming like:

```ts
for await (const delta of adapter.streamChat(...)) {
  // stream delta to client
}
```

But if you need **final usage statistics**, it’s useful to have the adapter return them as the generator’s return value.

In Crosstalk:

- adapters yield text deltas and `return { usage, finishReason, ... }`
- call sites consume the generator manually (so they can capture the final return value):
  - see `consumeStreamChat()` in `src/lib/observability/llm.ts`

#### What to attach to the span

Use span attributes for queryability:

- endpoint + agent + model identity
- `gen_ai.usage.*` token counts
- latency and TTFT
- hashes of prompt/response payloads (useful for security workflows)

Use span events only for **small previews** (optional).

#### Emit OTEL logs for prompt and response

Logging full prompt/response is powerful for:

- security review
- performance root-cause analysis
- auditing and debugging

…but it has risk (sensitive data). Guardrails used in Crosstalk:

- **truncate** payloads (`CROSSTALK_OTEL_CHAT_PAYLOAD_MAX_CHARS`)
- **hash** payloads (SHA-256) so you can correlate even if you later lower retention
- keep full payloads **out of baggage**

### 7) Emit metrics (tokens by inference endpoint)

Metrics should stay low-cardinality:

- GOOD labels:
  - endpoint name/id
  - provider type
  - model
  - operation type (turn/regenerate/summary)
- BAD labels:
  - conversationId, messageId, runId (these explode cardinality)

Crosstalk’s token counter is explicitly broken down by the **Crosstalk Endpoint concept**.

## Why this observability matters for AI apps in production

### Performance tracking

AI UX is shaped by:

- **TTFT** (first token latency)
- **stream throughput** (how fast deltas arrive)
- **end-to-end latency**
- **token volume** (bigger prompts generally mean slower + more expensive)

Having span-level and metric-level visibility lets teams:

- catch regressions early
- compare inference endpoints (local vs cloud) empirically
- capacity plan (tokens/sec, latency distributions)

### Faster troubleshooting

When something is slow, you want to quickly answer:

- Which endpoint/model was used?
- Was it slow due to network/provider, DB, or prompt size?
- Did it only happen for certain agents or operations (summary vs turn)?

Trace + logs correlation (by trace/span IDs) turns “it was slow” into an actionable diagnosis.

### Security and governance

Observability is a security tool when it captures the right context:

- detect unusual prompt patterns or repeated suspicious behavior
- audit which endpoint/model processed which data
- correlate spikes in token usage with specific workflows
- validate that sensitive content isn’t being sent to the wrong inference endpoint

**Important:** avoid placing full prompts/responses in **baggage** (it can propagate via headers). Prefer OTEL logs plus span attributes/events.

### Cost and usage management

Tokens are a first-order cost driver.

Token metrics broken down by inference endpoint support:

- budget tracking and chargeback/showback
- detecting runaway loops (autopilot) or misuse
- model selection decisions (accuracy/latency/cost tradeoffs)

### Using observability data for model improvement (fine-tuning and evals)

Prompt/response logs and trace metadata can be used to improve systems if handled carefully:

- curate datasets for fine-tuning (after redaction/anonymization and governance review)
- identify prompts that cause slowdowns or failures
- measure how prompt variants affect latency, tokens, and response quality

If you plan to use production telemetry for training/evals:

- implement redaction/PII controls
- define retention policies
- restrict access (least privilege)
- ensure you have legal/compliance approval

## Operational guidance (production hardening)

- **Sampling**: lower `OTEL_TRACES_SAMPLER_ARG` in prod; keep token metrics always-on.
- **Retention**: keep raw prompt/response logs shorter than traces/metrics (or store only preview+hash).
- **Access control**: treat prompt/response logs as sensitive.
- **Redaction**: consider app-level redaction before emitting logs.
- **Cardinality**: never put conversation/message IDs into metric labels.
- **Propagation safety**: do not propagate baggage containing user content to external providers.

## Where to look in the code (Crosstalk)

- OTEL startup:
  - `src/instrumentation.ts`
  - `src/instrumentation.node.ts`
- Observability helpers:
  - `src/lib/observability/llm.ts`
  - `src/lib/observability/chat.ts`
  - `src/lib/observability/otel.ts`
- LLM call sites:
  - `src/app/api/conversations/[id]/turn/route.ts`
  - `src/app/api/conversations/[id]/messages/route.ts`
  - `src/app/api/conversations/[id]/messages/[messageId]/regenerate/route.ts`
  - `src/lib/orchestrator/summarization.ts`
- Provider adapters:
  - `src/lib/providers/openai.ts`
  - `src/lib/providers/openai_compatible.ts`
  - `src/lib/providers/anthropic.ts`
  - `src/lib/providers/ollama.ts`

