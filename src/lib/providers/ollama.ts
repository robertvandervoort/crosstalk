import type { EndpointAdapter, ModelInfo, StreamChatParams, StreamChatResult } from "./types";

import { parseJsonLines } from "@/lib/streaming/jsonl";

type OllamaTagsResponse = {
  models?: Array<{ name: string }>;
};

type OllamaChatChunk = {
  message?: { role?: string; content?: string };
  done?: boolean;
  error?: string;
  // Present in final chunks on many Ollama versions.
  prompt_eval_count?: number;
  eval_count?: number;
};

function urlJoin(baseUrl: string, path: string): string {
  return new URL(path, baseUrl).toString();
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
    }: StreamChatParams): AsyncGenerator<string, StreamChatResult, void> {
      const res = await fetch(urlJoin(baseUrl, "/api/chat"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model,
          stream: true,
          messages,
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

      for await (const chunk of parseJsonLines<OllamaChatChunk>(res.body)) {
        if (chunk.error) throw new Error(chunk.error);
        const delta = chunk.message?.content;
        if (delta) yield delta;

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
          return { usage, finishReason: "stop" };
        }
      }

      return { usage: undefined };
    },
  };
}


