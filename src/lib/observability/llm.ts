import { context, metrics, trace } from "@opentelemetry/api";
import { logs, SeverityNumber } from "@opentelemetry/api-logs";

import crypto from "node:crypto";

import type { ChatMessage, StreamChatResult } from "@/lib/providers/types";
import { estimateTokensForText } from "@/lib/llm/context";

export type LlmOperation = "turn" | "regenerate" | "summary";

export type LlmIdentity = {
  operation: LlmOperation;

  conversationId?: string;
  runId?: string;

  agentId?: string;
  agentName?: string;

  endpointId: string;
  endpointName: string;
  endpointProviderType?: string;

  model: string;
};

export type ConsumedStream = {
  output: string;
  result: StreamChatResult;
  deltaCount: number;
  timeToFirstTokenMs: number | null;
  durationMs: number;
};

function activeTraceSpanIds(): { traceId?: string; spanId?: string } {
  const sc = trace.getSpan(context.active())?.spanContext();
  if (!sc) return {};
  return { traceId: sc.traceId, spanId: sc.spanId };
}

function envFlag(name: string, defaultValue = false): boolean {
  const raw = String(process.env[name] ?? "").trim().toLowerCase();
  if (!raw) return defaultValue;
  return raw === "1" || raw === "true" || raw === "yes" || raw === "on";
}

function envEnum<T extends string>(
  name: string,
  allowed: readonly T[],
  defaultValue: T,
): T {
  const raw = String(process.env[name] ?? "").trim().toLowerCase();
  if (!raw) return defaultValue;
  const found = allowed.find((v) => v.toLowerCase() === raw);
  return found ?? defaultValue;
}

function envInt(name: string, defaultValue: number): number {
  const raw = String(process.env[name] ?? "").trim();
  if (!raw) return defaultValue;
  const n = Number(raw);
  if (!Number.isFinite(n)) return defaultValue;
  return Math.max(0, Math.floor(n));
}

export function chatPayloadMaxChars(): number {
  return envInt("CROSSTALK_OTEL_CHAT_PAYLOAD_MAX_CHARS", 4096);
}

export function shouldLogChatPayloads(): boolean {
  return envFlag("CROSSTALK_OTEL_LOG_CHAT_PAYLOADS", false);
}

export function shouldLogLlmPromptAndResponse(): boolean {
  return envFlag("CROSSTALK_OTEL_LOG_LLM_PROMPT_AND_RESPONSE", false);
}

export function includeChatInSpanEventsMode(): "off" | "preview" | "full" {
  return envEnum(
    "CROSSTALK_OTEL_INCLUDE_CHAT_IN_SPAN_EVENTS",
    ["off", "preview", "full"] as const,
    "off",
  );
}

export function sha256Hex(text: string): string {
  return crypto.createHash("sha256").update(text).digest("hex");
}

export function truncateText(text: string, maxChars: number): { text: string; truncated: boolean } {
  const s = String(text ?? "");
  if (maxChars <= 0) return { text: "", truncated: s.length > 0 };
  if (s.length <= maxChars) return { text: s, truncated: false };
  return { text: s.slice(0, maxChars) + "…", truncated: true };
}

export function sanitizeMessagesForLog(messages: ChatMessage[], maxChars: number): Array<{
  role: string;
  content: string;
  truncated: boolean;
  sha256: string;
  chars: number;
}> {
  return messages.map((m) => {
    const original = String(m.content ?? "");
    const t = truncateText(original, maxChars);
    return {
      role: m.role,
      content: t.text,
      truncated: t.truncated,
      sha256: sha256Hex(original),
      chars: original.length,
    };
  });
}

let _meter:
  | ReturnType<typeof metrics.getMeter>
  | null = null;
function meter() {
  if (_meter) return _meter;
  _meter = metrics.getMeter("crosstalk.llm", "1");
  return _meter;
}

let _tokensCounter: ReturnType<ReturnType<typeof meter>["createCounter"]> | null = null;
let _latencyHist: ReturnType<ReturnType<typeof meter>["createHistogram"]> | null = null;
let _ttftHist: ReturnType<ReturnType<typeof meter>["createHistogram"]> | null = null;

function tokensCounter() {
  if (_tokensCounter) return _tokensCounter;
  _tokensCounter = meter().createCounter("crosstalk.llm.tokens", {
    description:
      "LLM token counts (input/output/total) by Crosstalk Endpoint (inference service).",
    unit: "1",
  });
  return _tokensCounter;
}

function latencyHist() {
  if (_latencyHist) return _latencyHist;
  _latencyHist = meter().createHistogram("crosstalk.llm.latency_ms", {
    description: "LLM end-to-end request latency (ms).",
    unit: "ms",
  });
  return _latencyHist;
}

function ttftHist() {
  if (_ttftHist) return _ttftHist;
  _ttftHist = meter().createHistogram("crosstalk.llm.time_to_first_token_ms", {
    description: "Time to first streamed token/delta (ms).",
    unit: "ms",
  });
  return _ttftHist;
}

export function recordLlmMetrics(params: {
  identity: LlmIdentity;
  inputTokens?: { value: number; source: "reported" | "estimated" };
  outputTokens?: { value: number; source: "reported" | "estimated" };
  totalTokens?: { value: number; source: "reported" | "estimated" };
  durationMs: number;
  timeToFirstTokenMs: number | null;
}) {
  const attrsBase: Record<string, string> = {
    "crosstalk.operation": params.identity.operation,
    "crosstalk.endpoint.id": params.identity.endpointId,
    "crosstalk.endpoint.name": params.identity.endpointName,
    "crosstalk.endpoint.provider_type": params.identity.endpointProviderType ?? "",
    "gen_ai.request.model": params.identity.model,
    "crosstalk.agent.id": params.identity.agentId ?? "",
    "crosstalk.agent.name": params.identity.agentName ?? "",
  };

  const add = (
    tokenType: "input" | "output" | "total",
    token: { value: number; source: "reported" | "estimated" } | undefined,
  ) => {
    if (!token) return;
    if (!Number.isFinite(token.value) || token.value < 0) return;
    tokensCounter().add(token.value, {
      ...attrsBase,
      "crosstalk.token.type": tokenType,
      "crosstalk.token.source": token.source,
    });
  };

  add("input", params.inputTokens);
  add("output", params.outputTokens);
  add("total", params.totalTokens);

  if (Number.isFinite(params.durationMs) && params.durationMs >= 0) {
    latencyHist().record(params.durationMs, attrsBase);
  }
  if (
    typeof params.timeToFirstTokenMs === "number" &&
    Number.isFinite(params.timeToFirstTokenMs) &&
    params.timeToFirstTokenMs >= 0
  ) {
    ttftHist().record(params.timeToFirstTokenMs, attrsBase);
  }
}

export function computeTokenCounts(params: {
  estimatedInputTokens?: number;
  outputText: string;
  reportedUsage?: StreamChatResult["usage"];
}): {
  inputTokens?: { value: number; source: "reported" | "estimated" };
  outputTokens?: { value: number; source: "reported" | "estimated" };
  totalTokens?: { value: number; source: "reported" | "estimated" };
} {
  const usage = params.reportedUsage;

  const inputReported =
    typeof usage?.inputTokens === "number" && Number.isFinite(usage.inputTokens)
      ? Math.max(0, Math.floor(usage.inputTokens))
      : undefined;
  const outputReported =
    typeof usage?.outputTokens === "number" && Number.isFinite(usage.outputTokens)
      ? Math.max(0, Math.floor(usage.outputTokens))
      : undefined;
  const totalReported =
    typeof usage?.totalTokens === "number" && Number.isFinite(usage.totalTokens)
      ? Math.max(0, Math.floor(usage.totalTokens))
      : undefined;

  const inputEstimated =
    typeof params.estimatedInputTokens === "number" &&
    Number.isFinite(params.estimatedInputTokens)
      ? Math.max(0, Math.floor(params.estimatedInputTokens))
      : undefined;
  const outputEstimated = Math.max(0, estimateTokensForText(params.outputText || ""));

  const inputTokens =
    typeof inputReported === "number"
      ? { value: inputReported, source: "reported" as const }
      : typeof inputEstimated === "number"
        ? { value: inputEstimated, source: "estimated" as const }
        : undefined;

  const outputTokens =
    typeof outputReported === "number"
      ? { value: outputReported, source: "reported" as const }
      : { value: outputEstimated, source: "estimated" as const };

  const totalTokens =
    typeof totalReported === "number"
      ? { value: totalReported, source: "reported" as const }
      : typeof inputTokens?.value === "number"
        ? { value: inputTokens.value + outputTokens.value, source: "estimated" as const }
        : { value: outputTokens.value, source: "estimated" as const };

  return { inputTokens, outputTokens, totalTokens };
}

export async function consumeStreamChat(
  gen: AsyncGenerator<string, StreamChatResult, void>,
  opts: { onDelta?: (delta: string) => void; signal?: AbortSignal } = {},
): Promise<ConsumedStream> {
  const startedAt = Date.now();
  let firstDeltaAt: number | null = null;
  let deltaCount = 0;
  let output = "";

  while (true) {
    if (opts.signal?.aborted) break;
    const { value, done } = await gen.next();
    if (done) {
      const finishedAt = Date.now();
      return {
        output,
        result: value ?? {},
        deltaCount,
        timeToFirstTokenMs: firstDeltaAt === null ? null : firstDeltaAt - startedAt,
        durationMs: finishedAt - startedAt,
      };
    }

    const delta = String(value ?? "");
    if (!delta) continue;
    if (firstDeltaAt === null) firstDeltaAt = Date.now();
    deltaCount += 1;
    output += delta;
    opts.onDelta?.(delta);
  }

  // If aborted, try to close generator and return what we have.
  try {
    const r = await gen.return({} as any);
    const finishedAt = Date.now();
    return {
      output,
      result: (r as any)?.value ?? {},
      deltaCount,
      timeToFirstTokenMs: firstDeltaAt === null ? null : firstDeltaAt - startedAt,
      durationMs: finishedAt - startedAt,
    };
  } catch {
    const finishedAt = Date.now();
    return {
      output,
      result: {},
      deltaCount,
      timeToFirstTokenMs: firstDeltaAt === null ? null : firstDeltaAt - startedAt,
      durationMs: finishedAt - startedAt,
    };
  }
}

export function emitLlmPromptLog(params: {
  identity: LlmIdentity;
  messages: ChatMessage[];
  estimatedInputTokens?: number;
  trimmed?: boolean;
}) {
  if (!shouldLogLlmPromptAndResponse()) return;

  const logger = logs.getLogger("crosstalk.llm", "1");
  const maxChars = chatPayloadMaxChars();
  const ids = activeTraceSpanIds();

  const sanitized = sanitizeMessagesForLog(params.messages, maxChars);
  const messagesJson = JSON.stringify(sanitized);

  logger.emit({
    severityNumber: SeverityNumber.INFO,
    severityText: "INFO",
    body: {
      event: "crosstalk.llm.prompt",
      traceId: ids.traceId,
      spanId: ids.spanId,
      identity: params.identity,
      estimatedInputTokens: params.estimatedInputTokens,
      trimmed: Boolean(params.trimmed),
      messages: sanitized,
      messages_sha256: sha256Hex(messagesJson),
    },
    attributes: {
      "crosstalk.event": "llm.prompt",
      "trace_id": ids.traceId ?? "",
      "span_id": ids.spanId ?? "",
      "crosstalk.operation": params.identity.operation,
      "crosstalk.endpoint.id": params.identity.endpointId,
      "crosstalk.endpoint.name": params.identity.endpointName,
      "crosstalk.agent.id": params.identity.agentId ?? "",
      "crosstalk.agent.name": params.identity.agentName ?? "",
      "gen_ai.request.model": params.identity.model,
      "crosstalk.endpoint.provider_type": params.identity.endpointProviderType ?? "",
      "crosstalk.prompt.messages_sha256": sha256Hex(messagesJson),
    },
  });
}

export function emitLlmResponseLog(params: {
  identity: LlmIdentity;
  responseText: string;
  tokens: ReturnType<typeof computeTokenCounts>;
  timeToFirstTokenMs: number | null;
  durationMs: number;
  deltaCount: number;
  finishReason?: string;
  providerRequestId?: string;
  messageId?: string;
}) {
  if (!shouldLogLlmPromptAndResponse()) return;

  const logger = logs.getLogger("crosstalk.llm", "1");
  const maxChars = chatPayloadMaxChars();
  const ids = activeTraceSpanIds();
  const original = String(params.responseText ?? "");
  const t = truncateText(original, maxChars);

  logger.emit({
    severityNumber: SeverityNumber.INFO,
    severityText: "INFO",
    body: {
      event: "crosstalk.llm.response",
      traceId: ids.traceId,
      spanId: ids.spanId,
      identity: params.identity,
      messageId: params.messageId,
      response: t.text,
      response_truncated: t.truncated,
      response_chars: original.length,
      response_sha256: sha256Hex(original),
      tokens: params.tokens,
      timeToFirstTokenMs: params.timeToFirstTokenMs,
      durationMs: params.durationMs,
      deltaCount: params.deltaCount,
      finishReason: params.finishReason,
      providerRequestId: params.providerRequestId,
    },
    attributes: {
      "crosstalk.event": "llm.response",
      "trace_id": ids.traceId ?? "",
      "span_id": ids.spanId ?? "",
      "crosstalk.operation": params.identity.operation,
      "crosstalk.endpoint.id": params.identity.endpointId,
      "crosstalk.endpoint.name": params.identity.endpointName,
      "crosstalk.agent.id": params.identity.agentId ?? "",
      "crosstalk.agent.name": params.identity.agentName ?? "",
      "gen_ai.request.model": params.identity.model,
      "crosstalk.endpoint.provider_type": params.identity.endpointProviderType ?? "",
      "crosstalk.response.sha256": sha256Hex(original),
      "crosstalk.message.id": params.messageId ?? "",
      "gen_ai.response.finish_reason": params.finishReason ?? "",
    },
  });
}
