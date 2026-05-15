import type {
  ChatMessage,
  EndpointAdapter,
  ModelInfo,
  StreamChatParams,
  StreamChatResult,
} from "./types";

import { parseSSE } from "@/lib/streaming/sse";

type AnthropicModelListResponse = {
  data?: Array<{ id: string; display_name?: string }>;
};

type AnthropicStreamEvent =
  | {
      type: "message_start";
      message?: { id?: string; usage?: { input_tokens?: number; output_tokens?: number } };
    }
  | { type: "content_block_start" }
  | { type: "content_block_delta"; delta?: { type?: string; text?: string } }
  | { type: "content_block_stop" }
  | { type: "message_delta"; usage?: { output_tokens?: number } }
  | { type: "message_stop"; usage?: { input_tokens?: number; output_tokens?: number } }
  | { type: "error"; error?: { message?: string } };

function urlJoin(baseUrl: string, path: string): string {
  return new URL(path, baseUrl).toString();
}

function splitSystem(
  messages: ChatMessage[],
): { system: string | undefined; messages: Array<{ role: "user" | "assistant"; content: Array<{ type: "text"; text: string }> }> } {
  const systemParts: string[] = [];
  const out: Array<{
    role: "user" | "assistant";
    content: Array<{ type: "text"; text: string }>;
  }> = [];

  for (const m of messages) {
    if (m.role === "system") systemParts.push(m.content);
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
        .map((m) => ({ id: m.id, label: m.display_name }))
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
    }: StreamChatParams): AsyncGenerator<string, StreamChatResult, void> {
      let inputTokens: number | undefined = undefined;
      let outputTokens: number | undefined = undefined;
      let providerRequestId: string | undefined = undefined;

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

        if (ev.type === "content_block_delta") {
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
          return { usage, finishReason: "stop", providerRequestId };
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
      return { usage, providerRequestId };
    },
  };
}


