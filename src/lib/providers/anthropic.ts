import type {
  ChatMessage,
  EndpointAdapter,
  ModelInfo,
  StreamChatParams,
  StreamChatResult,
} from "./types";

import { parseSSE } from "@/lib/streaming/sse";
import type { ToolCall } from "@/lib/tools/types";

type AnthropicModelListResponse = {
  data?: Array<{ id: string; display_name?: string; max_input_tokens?: number | null }>;
};

type AnthropicStreamEvent =
  | {
      type: "message_start";
      message?: { id?: string; usage?: { input_tokens?: number; output_tokens?: number } };
    }
  | {
      type: "content_block_start";
      index?: number;
      content_block?: { type?: string; id?: string; name?: string };
    }
  | {
      type: "content_block_delta";
      index?: number;
      delta?: { type?: string; text?: string; partial_json?: string };
    }
  | { type: "content_block_stop" }
  | { type: "message_delta"; usage?: { output_tokens?: number } }
  | { type: "message_stop"; usage?: { input_tokens?: number; output_tokens?: number } }
  | { type: "error"; error?: { message?: string } };

function urlJoin(baseUrl: string, path: string): string {
  return new URL(path, baseUrl).toString();
}

type AnthropicBlock =
  | { type: "text"; text: string }
  | { type: "tool_use"; id: string; name: string; input: Record<string, unknown> }
  | { type: "tool_result"; tool_use_id: string; content: string };

type AnthropicMessage = { role: "user" | "assistant"; content: AnthropicBlock[] };

function splitSystem(
  messages: ChatMessage[],
): { system: string | undefined; messages: AnthropicMessage[] } {
  const systemParts: string[] = [];
  const out: AnthropicMessage[] = [];

  for (const m of messages) {
    if (m.role === "system") systemParts.push(m.content);
    else if (m.role === "tool") {
      const block = { type: "tool_result" as const, tool_use_id: m.toolCallId, content: m.content };
      // All results of one turn belong in the same user message.
      const last = out[out.length - 1];
      if (last?.role === "user" && last.content[0]?.type === "tool_result") last.content.push(block);
      else out.push({ role: "user", content: [block] });
    } else if (m.role === "assistant" && m.toolCalls?.length)
      out.push({
        role: "assistant",
        content: [
          ...(m.content ? [{ type: "text" as const, text: m.content }] : []),
          ...m.toolCalls.map((c) => ({
            type: "tool_use" as const,
            id: c.id,
            name: c.name,
            input: c.arguments,
          })),
        ],
      });
    else out.push({ role: m.role, content: [{ type: "text", text: m.content }] });
  }

  const system = systemParts.map((s) => s.trim()).filter(Boolean).join("\n\n");
  return { system: system || undefined, messages: out };
}

export function createAnthropicAdapter(params: {
  apiKey: string;
  baseUrl?: string;
}): EndpointAdapter {
  const baseUrl = params.baseUrl ?? "https://api.anthropic.com";

  return {
    async listModels(signal?: AbortSignal): Promise<ModelInfo[]> {
      const res = await fetch(urlJoin(baseUrl, "/v1/models"), {
        method: "GET",
        headers: {
          "x-api-key": params.apiKey,
          "anthropic-version": "2023-06-01",
        },
        signal,
      });
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        throw new Error(
          `Model listing failed (${res.status}): ${body || res.statusText}`,
        );
      }

      const json = (await res.json()) as AnthropicModelListResponse;
      const models = (json.data ?? [])
        .map((m) => ({ id: m.id, label: m.display_name, contextTokens: m.max_input_tokens ?? undefined }))
        .filter((m) => m.id)
        .sort((a, b) => a.id.localeCompare(b.id));
      return models;
    },

    async *streamChat({
      model,
      messages,
      temperature,
      maxTokens,
      signal,
      tools,
      toolChoice,
    }: StreamChatParams): AsyncGenerator<string, StreamChatResult, void> {
      let inputTokens: number | undefined = undefined;
      let outputTokens: number | undefined = undefined;
      let providerRequestId: string | undefined = undefined;

      const calls = new Map<number, { id: string; name: string; json: string }>();
      const toolCalls = (): ToolCall[] =>
        [...calls.values()].map((c) => ({
          id: c.id,
          name: c.name,
          arguments: c.json ? (JSON.parse(c.json) as Record<string, unknown>) : {},
        }));

      const split = splitSystem(messages);
      const res = await fetch(urlJoin(baseUrl, "/v1/messages"), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": params.apiKey,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({
          model,
          system: split.system,
          messages: split.messages,
          max_tokens: maxTokens ?? 1024,
          temperature,
          stream: true,
          ...(tools?.length
            ? {
                tools: tools.map((t) => ({
                  name: t.name,
                  description: t.description,
                  input_schema: t.inputSchema,
                })),
                tool_choice: { type: toolChoice ?? "auto" },
              }
            : {}),
        }),
        signal,
      });

      if (!res.ok || !res.body) {
        const body = await res.text().catch(() => "");
        throw new Error(
          `Chat request failed (${res.status}): ${body || res.statusText}`,
        );
      }

      for await (const msg of parseSSE(res.body)) {
        // Anthropic sends `event:` + `data:` SSE frames; the JSON also includes a `type`.
        let ev: AnthropicStreamEvent;
        try {
          ev = JSON.parse(msg.data) as AnthropicStreamEvent;
        } catch {
          continue;
        }

        if (ev.type === "error") {
          throw new Error(ev.error?.message || "Anthropic error");
        }

        if (ev.type === "message_start") {
          if (ev.message?.id) providerRequestId = providerRequestId ?? String(ev.message.id);
          const it = Number(ev.message?.usage?.input_tokens);
          const ot = Number(ev.message?.usage?.output_tokens);
          if (Number.isFinite(it)) inputTokens = it;
          if (Number.isFinite(ot)) outputTokens = ot;
        }

        if (ev.type === "content_block_start" && ev.content_block?.type === "tool_use") {
          calls.set(ev.index ?? 0, {
            id: ev.content_block.id ?? "",
            name: ev.content_block.name ?? "",
            json: "",
          });
        }

        if (ev.type === "content_block_delta") {
          const call = calls.get(ev.index ?? 0);
          if (call) call.json += ev.delta?.partial_json ?? "";
          const deltaText = ev.delta?.text;
          if (deltaText) yield deltaText;
        }

        if (ev.type === "message_delta") {
          const ot = Number(ev.usage?.output_tokens);
          if (Number.isFinite(ot)) outputTokens = ot;
        }

        if (ev.type === "message_stop") {
          const it = Number(ev.usage?.input_tokens);
          const ot = Number(ev.usage?.output_tokens);
          if (Number.isFinite(it)) inputTokens = it;
          if (Number.isFinite(ot)) outputTokens = ot;
          const usage =
            Number.isFinite(Number(inputTokens)) || Number.isFinite(Number(outputTokens))
              ? {
                  inputTokens,
                  outputTokens,
                  totalTokens:
                    typeof inputTokens === "number" && typeof outputTokens === "number"
                      ? inputTokens + outputTokens
                      : undefined,
                }
              : undefined;
          return { usage, finishReason: "stop", providerRequestId, toolCalls: toolCalls() };
        }
      }

      const usage =
        Number.isFinite(Number(inputTokens)) || Number.isFinite(Number(outputTokens))
          ? {
              inputTokens,
              outputTokens,
              totalTokens:
                typeof inputTokens === "number" && typeof outputTokens === "number"
                  ? inputTokens + outputTokens
                  : undefined,
            }
          : undefined;
      return { usage, providerRequestId, toolCalls: toolCalls() };
    },
  };
}


