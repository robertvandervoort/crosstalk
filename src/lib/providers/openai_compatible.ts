import type { EndpointAdapter, ModelInfo, StreamChatParams } from "./types";

import { parseSSE } from "@/lib/streaming/sse";

type OpenAIModelListResponse = {
  data?: Array<{ id: string }>;
};

type OpenAIChatCompletionChunk = {
  choices?: Array<{
    delta?: { content?: string };
    finish_reason?: string | null;
  }>;
  error?: { message?: string };
};

function urlJoin(baseUrl: string, path: string): string {
  return new URL(path, baseUrl).toString();
}

function buildAuthHeaders(apiKey: string | null): HeadersInit {
  if (!apiKey) return {};
  return { Authorization: `Bearer ${apiKey}` };
}

export function createOpenAICompatibleAdapter(params: {
  baseUrl: string;
  apiKey: string | null;
}): EndpointAdapter {
  const { baseUrl, apiKey } = params;

  return {
    async listModels(signal?: AbortSignal): Promise<ModelInfo[]> {
      const res = await fetch(urlJoin(baseUrl, "/v1/models"), {
        method: "GET",
        headers: {
          ...buildAuthHeaders(apiKey),
        },
        signal,
      });
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        throw new Error(
          `Model listing failed (${res.status}): ${body || res.statusText}`,
        );
      }

      const json = (await res.json()) as OpenAIModelListResponse;
      const ids = (json.data ?? [])
        .map((m) => m.id)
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
    }: StreamChatParams): AsyncGenerator<string, void, void> {
      const res = await fetch(urlJoin(baseUrl, "/v1/chat/completions"), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...buildAuthHeaders(apiKey),
        },
        body: JSON.stringify({
          model,
          messages,
          temperature,
          max_tokens: maxTokens,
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
        if (msg.data === "[DONE]") return;

        let chunk: OpenAIChatCompletionChunk;
        try {
          chunk = JSON.parse(msg.data) as OpenAIChatCompletionChunk;
        } catch {
          continue;
        }

        if (chunk.error?.message) {
          throw new Error(chunk.error.message);
        }

        const delta = chunk.choices?.[0]?.delta?.content;
        if (delta) yield delta;

        const finish = chunk.choices?.[0]?.finish_reason;
        if (finish) return;
      }
    },
  };
}


