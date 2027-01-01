import type {
  EndpointAdapter,
  ModelInfo,
  StreamChatParams,
  StreamChatResult,
  StreamChatUsage,
} from "./types";

import { parseSSE } from "@/lib/streaming/sse";
import { readAudioChunk } from "@/lib/voice/wav";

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
  /** vLLM-Omni marks each chunk as "text" or "audio". Audio arrives as base64 in `content`. */
  modality?: string;
  error?: { message?: string };
};

// Without a way to say "nothing", the model makes up a sentence when it only hears noise.
const NOTHING_SAID = "[silence]";
const TRANSCRIBE_PROMPT =
  "Transcribe the audio into text. Reply with only the words that are spoken, in the language they are spoken in. Do not answer them. " +
  `If nobody speaks in the audio, reply with exactly: ${NOTHING_SAID}`;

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
  /** Ask for text explicitly. vLLM-Omni speaks every reply unless told not to. */
  requestTextOnly?: boolean;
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

    async transcribe({ model, wav, signal }): Promise<string> {
      const res = await fetch(urlJoin(baseUrl, "/v1/chat/completions"), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...buildAuthHeaders(apiKey),
        },
        body: JSON.stringify({
          model,
          messages: [
            {
              role: "user",
              content: [
                {
                  type: "input_audio",
                  input_audio: { data: wav.toString("base64"), format: "wav" },
                },
                { type: "text", text: TRANSCRIBE_PROMPT },
              ],
            },
          ],
          temperature: 0,
          modalities: ["text"],
        }),
        signal,
      });
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        throw new Error(`Transcription failed (${res.status}): ${body || res.statusText}`);
      }
      const json = (await res.json()) as {
        choices?: Array<{ message?: { content?: string | null } }>;
      };
      const text = String(json.choices?.[0]?.message?.content ?? "").trim();
      return text === NOTHING_SAID ? "" : text;
    },

    async *streamChat({
      model,
      messages,
      temperature,
      maxTokens,
      signal,
      voice,
      onAudio,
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
          ...(voice
            ? { modalities: ["text", "audio"], speaker: voice }
            : params.requestTextOnly
              ? { modalities: ["text"] }
              : {}),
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

      let sampleRate = 24000;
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
        if (chunk.modality === "audio") {
          if (delta) {
            const audio = readAudioChunk(Buffer.from(delta, "base64"), sampleRate);
            sampleRate = audio.sampleRate;
            if (audio.pcm.length > 0) onAudio?.(audio);
          }
          continue;
        }
        if (delta) yield delta;

        const finish = chunk.choices?.[0]?.finish_reason;
        if (finish) {
          finishReason = String(finish);
          // The words finish before the speech does, so a spoken reply is read to its end.
          if (!voice) return { usage, finishReason, providerRequestId };
        }
      }

      return { usage, finishReason, providerRequestId };
    },
  };
}


