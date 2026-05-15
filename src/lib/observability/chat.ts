import { logs, SeverityNumber } from "@opentelemetry/api-logs";
import { context, trace } from "@opentelemetry/api";

import { sha256Hex, truncateText, chatPayloadMaxChars, shouldLogChatPayloads } from "./llm";

export type ChatMessageLogParams = {
  conversationId: string;
  messageId: string;
  role: "USER" | "ASSISTANT" | "SYSTEM";
  content: string;
  roundIndex?: number | null;

  agentId?: string | null;
  agentName?: string | null;

  endpointId?: string | null;
  endpointName?: string | null;
  endpointProviderType?: string | null;

  // Optional linkage to a run/request context.
  runId?: string | null;
  operation?: "turn" | "regenerate" | "summary";
};

export function emitChatMessageLog(params: ChatMessageLogParams) {
  if (!shouldLogChatPayloads()) return;

  const logger = logs.getLogger("crosstalk.chat", "1");
  const maxChars = chatPayloadMaxChars();
  const sc = trace.getSpan(context.active())?.spanContext();

  const original = String(params.content ?? "");
  const t = truncateText(original, maxChars);

  logger.emit({
    severityNumber: SeverityNumber.INFO,
    severityText: "INFO",
    body: {
      event: "crosstalk.chat.message",
      traceId: sc?.traceId,
      spanId: sc?.spanId,
      conversationId: params.conversationId,
      messageId: params.messageId,
      role: params.role,
      roundIndex: params.roundIndex ?? null,
      operation: params.operation ?? null,
      runId: params.runId ?? null,
      agentId: params.agentId ?? null,
      agentName: params.agentName ?? null,
      endpointId: params.endpointId ?? null,
      endpointName: params.endpointName ?? null,
      endpointProviderType: params.endpointProviderType ?? null,
      content: t.text,
      content_truncated: t.truncated,
      content_chars: original.length,
      content_sha256: sha256Hex(original),
    },
    attributes: {
      "crosstalk.event": "chat.message",
      "trace_id": sc?.traceId ?? "",
      "span_id": sc?.spanId ?? "",
      "crosstalk.conversation.id": params.conversationId,
      "crosstalk.message.id": params.messageId,
      "crosstalk.message.role": params.role,
      "crosstalk.operation": params.operation ?? "",
      "crosstalk.run.id": params.runId ?? "",
      "crosstalk.agent.id": params.agentId ?? "",
      "crosstalk.agent.name": params.agentName ?? "",
      "crosstalk.endpoint.id": params.endpointId ?? "",
      "crosstalk.endpoint.name": params.endpointName ?? "",
      "crosstalk.endpoint.provider_type": params.endpointProviderType ?? "",
      "crosstalk.content.sha256": sha256Hex(original),
    },
  });
}

