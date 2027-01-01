import type { ChatMessage, EndpointAdapter, ModelInfo, StreamChatParams, StreamChatResult } from "./types";

import { parseJsonLines } from "@/lib/streaming/jsonl";
import type { ToolCall } from "@/lib/tools/types";

type OllamaTagsResponse = {
  models?: Array<{ name: string }>;
};

type OllamaChatChunk = {
  message?: {
    role?: string;
    content?: string;
    tool_calls?: Array<{ function?: { name?: string; arguments?: Record<string, unknown> } }>;
  };
  done?: boolean;
  error?: string;
  // Present in final chunks on many Ollama versions.
  prompt_eval_count?: number;
  eval_count?: number;
};

function urlJoin(baseUrl: string, path: string): string {
  return new URL(path, baseUrl).toString();
}

function toWireMessages(messages: ChatMessage[]) {
  const toolNames = new Map<string, string>();
  return messages.map((m) => {
    if (m.role === "tool")
      return { role: "tool", tool_name: toolNames.get(m.toolCallId), content: m.content };
    if (m.role !== "assistant" || !m.toolCalls?.length) return { role: m.role, content: m.content };
    for (const c of m.toolCalls) toolNames.set(c.id, c.name);
    return {
      role: "assistant",
      content: m.content,
      tool_calls: m.toolCalls.map((c) => ({ function: { name: c.name, arguments: c.arguments } })),
    };
  });
}

export function createOllamaAdapter(params: {
  baseUrl: string;
  apiKey: string | null;
}): EndpointAdapter {
  const { baseUrl } = params;

  // Note: Ollama typically runs without auth; we ignore apiKey for now.
  return {
    async listModels(signal?: AbortSignal): Promise<ModelInfo[]> {
      const res = await fetch(urlJoin(baseUrl, "/api/tags"), {
        method: "GET",
        signal,
      });
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        throw new Error(
          `Model listing failed (${res.status}): ${body || res.statusText}`,
        );
      }

      const json = (await res.json()) as OllamaTagsResponse;
      const ids = (json.models ?? [])
        .map((m) => m.name)
        .filter(Boolean)
        .sort((a, b) => a.localeCompare(b));
      return ids.map((id) => ({ id }));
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
      const res = await fetch(urlJoin(baseUrl, "/api/chat"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model,
          stream: true,
          messages: toWireMessages(messages),
          ...(tools?.length && toolChoice !== "none"
            ? {
                tools: tools.map((t) => ({
                  type: "function",
                  function: { name: t.name, description: t.description, parameters: t.inputSchema },
                })),
              }
            : {}),
          options:
            typeof temperature === "number" || typeof maxTokens === "number"
              ? {
                  ...(typeof temperature === "number" ? { temperature } : {}),
                  // Ollama uses `num_predict` as max output tokens.
                  ...(typeof maxTokens === "number" ? { num_predict: maxTokens } : {}),
                }
              : undefined,
        }),
        signal,
      });

      if (!res.ok || !res.body) {
        const body = await res.text().catch(() => "");
        throw new Error(
          `Chat request failed (${res.status}): ${body || res.statusText}`,
        );
      }

      let inputTokens: number | undefined = undefined;
      let outputTokens: number | undefined = undefined;
      const toolCalls: ToolCall[] = [];

      for await (const chunk of parseJsonLines<OllamaChatChunk>(res.body)) {
        if (chunk.error) throw new Error(chunk.error);
        const delta = chunk.message?.content;
        if (delta) yield delta;
        for (const c of chunk.message?.tool_calls ?? [])
          toolCalls.push({
            id: `call_${toolCalls.length}`,
            name: c.function?.name ?? "",
            arguments: c.function?.arguments ?? {},
          });

        const it = Number(chunk.prompt_eval_count);
        const ot = Number(chunk.eval_count);
        if (Number.isFinite(it)) inputTokens = it;
        if (Number.isFinite(ot)) outputTokens = ot;

        if (chunk.done) {
          const usage =
            typeof inputTokens === "number" || typeof outputTokens === "number"
              ? {
                  inputTokens,
                  outputTokens,
                  totalTokens:
                    typeof inputTokens === "number" && typeof outputTokens === "number"
                      ? inputTokens + outputTokens
                      : undefined,
                }
              : undefined;
          return { usage, finishReason: "stop", toolCalls };
        }
      }

      return { usage: undefined, toolCalls };
    },
  };
}


