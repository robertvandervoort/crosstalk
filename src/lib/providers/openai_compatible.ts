import type {
  ChatMessage,
  EndpointAdapter,
  ModelInfo,
  StreamChatParams,
  StreamChatResult,
  StreamChatUsage,
} from "./types";

import { parseSSE } from "@/lib/streaming/sse";
import { createInlineCallReader } from "@/lib/tools/inlineCalls";
import type { ToolCall, ToolDefinition } from "@/lib/tools/types";
import { readAudioChunk } from "@/lib/voice/wav";

type OpenAIModelListResponse = {
  // vLLM calls the longest context max_model_len. Other servers use one of the other names.
  data?: Array<{
    id: string;
    max_model_len?: number | null;
    context_length?: number | null;
    context_window?: number | null;
  }>;
};

type OpenAIChatCompletionChunk = {
  choices?: Array<{
    delta?: {
      content?: string;
      tool_calls?: Array<{
        index?: number;
        id?: string;
        function?: { name?: string; arguments?: string };
      }>;
    };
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

function toWireMessage(m: ChatMessage) {
  if (m.role === "tool") return { role: "tool", tool_call_id: m.toolCallId, content: m.content };
  if (m.role !== "assistant" || !m.toolCalls?.length) return { role: m.role, content: m.content };
  return {
    role: "assistant",
    content: m.content,
    tool_calls: m.toolCalls.map((c) => ({
      id: c.id,
      type: "function",
      function: { name: c.name, arguments: JSON.stringify(c.arguments) },
    })),
  };
}

function toWireTool(t: ToolDefinition) {
  return {
    type: "function",
    function: { name: t.name, description: t.description, parameters: t.inputSchema },
  };
}

/** Servers that refused `tool_choice: "auto"`, so that they are not asked again before every reply. */
const withoutToolParser = new Set<string>();

function parseArguments(text: string): Record<string, unknown> {
  try {
    const value = JSON.parse(text || "{}") as unknown;
    return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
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
      return (json.data ?? [])
        .filter((m) => m.id)
        .map((m) => {
          const contextTokens = m.max_model_len ?? m.context_length ?? m.context_window;
          return contextTokens ? { id: m.id, contextTokens } : { id: m.id };
        })
        .sort((a, b) => a.id.localeCompare(b.id));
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
      tools,
      toolChoice,
    }: StreamChatParams): AsyncGenerator<string, StreamChatResult, void> {
      let usage: StreamChatUsage | undefined = undefined;
      let finishReason: string | undefined = undefined;
      let providerRequestId: string | undefined = undefined;

      const offered = toolChoice === "none" ? [] : (tools ?? []);
      // Ends the request early once the model has asked for a tool.
      const done = new AbortController();
      const request = (choice: "auto" | "none") =>
        fetch(urlJoin(baseUrl, "/v1/chat/completions"), {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...buildAuthHeaders(apiKey),
          },
          body: JSON.stringify({
            model,
            messages: messages.map(toWireMessage),
            ...(offered.length ? { tools: offered.map(toWireTool), tool_choice: choice } : {}),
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
          signal: signal ? AbortSignal.any([signal, done.signal]) : done.signal,
        });

      let res = await request(withoutToolParser.has(baseUrl) ? "none" : "auto");
      let failure = res.ok && res.body ? null : await res.text().catch(() => "");
      if (offered.length && res.status === 400 && failure?.includes("--enable-auto-tool-choice")) {
        // This vLLM server was started without a tool-call parser. With "none" the model still
        // sees the tools, and its requests arrive as text, which the reader below takes out.
        withoutToolParser.add(baseUrl);
        res = await request("none");
        failure = res.ok && res.body ? null : await res.text().catch(() => "");
      }
      if (failure !== null || !res.body) {
        throw new Error(`Chat request failed (${res.status}): ${failure || res.statusText}`);
      }

      const inline = tools?.length ? createInlineCallReader() : null;
      const native: Array<{ id: string; name: string; args: string }> = [];
      const askedForTool = () => Boolean(inline?.found) || native.length > 0;
      const toolCalls = (): ToolCall[] => [
        ...native
          .filter(Boolean)
          .map((c) => ({ id: c.id, name: c.name, arguments: parseArguments(c.args) })),
        ...(inline?.calls ?? []),
      ];
      // A spoken reply shows its words when the sound starts. Until then they are held, because
      // the model may turn out to be asking for a tool, and then it starts over with the result.
      let held: string | null = voice && inline ? "" : null;

      let sampleRate = 24000;
      try {
        for await (const msg of parseSSE(res.body)) {
          if (msg.data === "[DONE]") break;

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

          for (const part of chunk.choices?.[0]?.delta?.tool_calls ?? []) {
            const call = (native[part.index ?? 0] ??= { id: "", name: "", args: "" });
            if (part.id) call.id = part.id;
            call.name += part.function?.name ?? "";
            call.args += part.function?.arguments ?? "";
          }

          const delta = chunk.choices?.[0]?.delta?.content;
          if (chunk.modality === "audio") {
            if (delta && !askedForTool()) {
              if (held) yield held;
              held = null;
              const audio = readAudioChunk(Buffer.from(delta, "base64"), sampleRate);
              sampleRate = audio.sampleRate;
              if (audio.pcm.length > 0) onAudio?.(audio);
            }
            continue;
          }
          // vLLM-Omni ends the words with an empty piece and reports the finish only after the
          // sound. Speech of a tool call is not wanted and can take seconds, so stop here.
          if (delta === "" && inline?.complete) break;
          const finish = chunk.choices?.[0]?.finish_reason;
          let words = delta ?? "";
          if (inline) words = inline.push(words) + (finish ? inline.finish() : "");
          if (held !== null) held += words;
          else if (words) yield words;

          if (finish) {
            finishReason = String(finish);
            // The words finish before the speech does, so a spoken reply is read to its end.
            if (!voice || askedForTool()) break;
            if (held) yield held;
            held = null;
          }
        }
      } finally {
        done.abort();
      }

      const rest = (held ?? "") + (inline?.finish() ?? "");
      if (rest && !askedForTool()) yield rest;
      return { usage, finishReason, providerRequestId, toolCalls: toolCalls() };
    },
  };
}


