import type {
  EndpointAdapter,
  ModelInfo,
  StreamChatParams,
  StreamChatResult,
  StreamChatUsage,
} from "./types";

import { parseSSE } from "@/lib/streaming/sse";

type OpenAIModelListResponse = {
  data?: Array<{ id: string }>;
};

type OpenAIChatCompletionChunk = {
  choices?: Array<{
    delta?: { content?: string };
    finish_reason?: string | null;
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  };
  id?: string;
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
  includeUsageInStream?: boolean;
}): EndpointAdapter {
  const { baseUrl, apiKey } = params;
  const includeUsageInStream = Boolean(params.includeUsageInStream);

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
    }: StreamChatParams): AsyncGenerator<string, StreamChatResult, void> {
      let usage: StreamChatUsage | undefined = undefined;
      let finishReason: string | undefined = undefined;
      let providerRequestId: string | undefined = undefined;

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
          ...(includeUsageInStream ? { stream_options: { include_usage: true } } : {}),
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
        if (msg.data === "[DONE]") {
          return { usage, finishReason, providerRequestId };
        }

        let chunk: OpenAIChatCompletionChunk;
        try {
          chunk = JSON.parse(msg.data) as OpenAIChatCompletionChunk;
        } catch {
          continue;
        }

        if (chunk.error?.message) {
          throw new Error(chunk.error.message);
        }

        if (chunk.id && !providerRequestId) providerRequestId = chunk.id;

        if (chunk.usage) {
          const pt = Number(chunk.usage.prompt_tokens);
          const ct = Number(chunk.usage.completion_tokens);
          const tt = Number(chunk.usage.total_tokens);
          usage = {
            inputTokens: Number.isFinite(pt) ? pt : undefined,
            outputTokens: Number.isFinite(ct) ? ct : undefined,
            totalTokens: Number.isFinite(tt) ? tt : undefined,
          };
        }

        const delta = chunk.choices?.[0]?.delta?.content;
        if (delta) yield delta;

        const finish = chunk.choices?.[0]?.finish_reason;
        if (finish) {
          finishReason = String(finish);
          return { usage, finishReason, providerRequestId };
        }
      }

      return { usage, finishReason, providerRequestId };
    },
  };
}


