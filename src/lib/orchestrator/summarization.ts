import type { Message } from "@prisma/client";
import { SpanStatusCode, trace } from "@opentelemetry/api";

import { prisma } from "@/lib/db";
import { createAdapterForEndpoint } from "@/lib/providers";
import type { ChatMessage } from "@/lib/providers/types";
import { estimateTokensForMessages, estimateTokensForText } from "@/lib/llm/context";
import { getSystemEndpointSettings, getUserName } from "@/lib/repos/appSettings";
import { getEndpointForUse } from "@/lib/repos/endpoints";
import { getConversationParticipants } from "@/lib/repos/conversationParticipants";
import { getConversationSummaryByUpToMessageId, getLatestConversationSummary } from "@/lib/repos/conversationSummaries";
import {
  chatPayloadMaxChars,
  computeTokenCounts,
  consumeStreamChat,
  emitLlmPromptLog,
  emitLlmResponseLog,
  includeChatInSpanEventsMode,
  recordLlmMetrics,
  sha256Hex,
  truncateText,
} from "@/lib/observability/llm";

export type SummaryTrigger = "MANUAL" | "AUTO";

export type GenerateSummaryParams = {
  conversationId: string;
  upToMessageId: string;
  trigger: SummaryTrigger;
  signal?: AbortSignal;
  onDelta?: (delta: string) => void;
  onDebugEvent?: (event: SummaryDebugEvent) => void;
  planOnly?: boolean;
};

export type GenerateSummaryResult = {
  content: string;
  systemEndpointId: string;
  systemModel: string;
  usedPreviousSummary: boolean;
  previousSummaryId: string | null;
};

export type SummaryDebugEvent =
  | {
      event: "start";
      conversationId: string;
      upToMessageId: string;
      trigger: SummaryTrigger;
    }
  | {
      event: "meta";
      conversationId: string;
      upToMessageId: string;
      systemEndpointId: string;
      systemModel: string;
      maxOutputTokens: number;
      chunkTokenLimit: number;
      usedPreviousSummary: boolean;
      previousSummaryId: string | null;
      previousSummaryUpToMessageId: string | null;
      uaMessagesTotal: number;
      uaMessagesNew: number;
    }
  | {
      event: "chunk_plan";
      conversationId: string;
      upToMessageId: string;
      chunkCount: number;
      maxChunkTokenEstimate: number;
      maxChunkIndex: number;
      maxChunkChars: number;
      maxChunkCharsIndex: number;
    }
  | {
      event: "chunk_start";
      conversationId: string;
      upToMessageId: string;
      chunkIndex: number;
      chunkCount: number;
      chunkChars: number;
      chunkTokenEstimate: number;
      userPromptChars: number;
      runningSummaryChars: number;
      maxOutputTokens: number;
      maxOutputTokensThisChunk: number;
      systemModel: string;
    }
  | {
      event: "chunk_end";
      conversationId: string;
      upToMessageId: string;
      chunkIndex: number;
      chunkCount: number;
      tookMs: number;
      outputChars: number;
    }
  | {
      event: "done";
      conversationId: string;
      upToMessageId: string;
      chunkCount: number;
      finalSummaryChars: number;
      usedPreviousSummary: boolean;
    };

// NOTE: This is an estimate-driven chunking heuristic (not exact tokenization).
// We keep it conservative because local inference stacks (LM Studio/llama.cpp)
// can become unstable with repeated very-long-context requests on some GPUs/drivers.
const DEFAULT_CHUNK_TOKEN_LIMIT = 6_000;
const MAX_SAFE_CHUNK_TOKEN_LIMIT = 12_000;

function computeMaxSummaryTokens(params: {
  minAgentContextWindowTokens: number | null;
  systemContextTokens: number | null;
}): number {
  const { minAgentContextWindowTokens, systemContextTokens } = params;

  // Base: keep summaries relatively small to reduce repeated long-context work.
  let base = 2048;
  if (minAgentContextWindowTokens && minAgentContextWindowTokens > 0) {
    const estimate = Math.floor(minAgentContextWindowTokens * 0.1);
    base = Math.min(2048, Math.max(512, estimate));
  }

  if (!systemContextTokens || systemContextTokens <= 0) return base;

  // Cap by system context so we never reserve too much output budget on small-context models.
  const capBySystem = Math.floor(systemContextTokens * 0.12); // ~12% of context
  return Math.min(base, Math.max(256, Math.min(2048, capBySystem)));
}

function computeChunkTokenLimit(params: {
  systemContextTokens: number | null;
  maxOutputTokens: number;
}): number {
  const { systemContextTokens, maxOutputTokens } = params;
  if (!systemContextTokens || systemContextTokens <= 0) return DEFAULT_CHUNK_TOKEN_LIMIT;

  const C = systemContextTokens;
  const O = Math.max(128, Math.floor(maxOutputTokens));
  const S = O; // worst-case previous summary tokens (bounded by maxTokens)
  const H = 512; // prompt + framing overhead (heuristic)
  const B = Math.max(256, Math.floor(C * 0.02)); // buffer for estimation error / tokenization variance

  const transcriptBudget = Math.floor((C - O - S - H - B) * 0.9);
  if (!Number.isFinite(transcriptBudget) || transcriptBudget <= 0) return 800;

  return Math.min(MAX_SAFE_CHUNK_TOKEN_LIMIT, Math.max(800, transcriptBudget));
}

export function computeSystemSummaryBudgets(params: {
  systemContextTokens: number | null;
  minAgentContextWindowTokens: number | null;
}): {
  maxOutputTokens: number;
  intermediateMaxOutputTokens: number;
  chunkTokenLimit: number;
  safeSingleMessageTranscriptTokens: number;
} {
  const maxOutputTokens = computeMaxSummaryTokens({
    minAgentContextWindowTokens: params.minAgentContextWindowTokens,
    systemContextTokens: params.systemContextTokens,
  });
  const chunkTokenLimit = computeChunkTokenLimit({
    systemContextTokens: params.systemContextTokens,
    maxOutputTokens,
  });
  return {
    maxOutputTokens,
    intermediateMaxOutputTokens: Math.min(maxOutputTokens, 1024),
    chunkTokenLimit,
    safeSingleMessageTranscriptTokens: chunkTokenLimit,
  };
}

function buildSummarySystemPrompt(maxOutputTokens: number): string {
  return [
    "You are a summarization utility for a multi-agent conversation.",
    "Write a neutral, factual summary suitable as long-term memory for continuing the conversation.",
    "",
    "Requirements:",
    "- Capture key claims, hypotheses, experiments/steps taken, results, and disagreements.",
    "- Preserve important numbers, equations, units, and definitions if present.",
    "- Include open questions and the most likely next steps.",
    "- Do not roleplay; do not invent facts not present in the transcript.",
    `- Keep the summary concise and information-dense. Target <= ~${maxOutputTokens} tokens of output.`,
  ].join("\n");
}

function labelForAssistant(params: {
  agentId: string | null;
  agentNameById: Record<string, string>;
}): string {
  const { agentId, agentNameById } = params;
  if (!agentId) return "AI";
  return agentNameById[agentId] ?? "AI";
}

type TranscriptMessage = Pick<Message, "id" | "role" | "content" | "agentId" | "roundIndex">;

type TranscriptItem = {
  effectiveRoundIndex: number;
  line: string;
  tokenEstimate: number;
};

function inferRoundIndexes(messages: TranscriptMessage[]): number[] {
  const out: number[] = new Array(messages.length);
  let started = false;
  let round = 0;
  const seenAssistantAgents = new Set<string>();

  for (let i = 0; i < messages.length; i++) {
    const m = messages[i]!;

    if (m.role === "USER") {
      if (started) round += 1;
      started = true;
      seenAssistantAgents.clear();
      out[i] = round;
      continue;
    }

    // ASSISTANT
    if (!started) started = true;
    const agentId = m.agentId ? String(m.agentId) : "";
    if (agentId) {
      // Heuristic for legacy autopilot transcripts: treat a repeated agent as the start of a new cycle.
      if (seenAssistantAgents.has(agentId)) {
        round += 1;
        seenAssistantAgents.clear();
      }
      seenAssistantAgents.add(agentId);
    }
    out[i] = round;
  }

  return out;
}

function computeEffectiveRoundIndexes(messages: TranscriptMessage[]): number[] {
  const firstStored = messages.findIndex((m) => typeof m.roundIndex === "number");
  if (firstStored < 0) return inferRoundIndexes(messages);

  const firstStoredRound = messages[firstStored]!.roundIndex as number;
  const prefix = messages.slice(0, firstStored);
  const suffix = messages.slice(firstStored);

  const prefixInferred = inferRoundIndexes(prefix);
  const prefixMax = prefixInferred.length ? Math.max(...prefixInferred) : -1;
  const offset = firstStoredRound - (prefixMax + 1);

  const out: number[] = new Array(messages.length);
  for (let i = 0; i < prefix.length; i++) out[i] = prefixInferred[i]! + offset;

  for (let i = 0; i < suffix.length; i++) {
    const m = suffix[i]!;
    out[firstStored + i] =
      typeof m.roundIndex === "number" ? (m.roundIndex as number) : firstStoredRound + i;
  }

  return out;
}

function buildTranscriptItems(params: {
  messages: TranscriptMessage[];
  userName: string;
  agentNameById: Record<string, string>;
}): TranscriptItem[] {
  const { messages, userName, agentNameById } = params;
  const effectiveRounds = computeEffectiveRoundIndexes(messages);

  const items: TranscriptItem[] = [];
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i]!;
    if (m.role === "SYSTEM") continue;

    const line =
      m.role === "USER"
        ? `${userName}: ${m.content}`
        : `${labelForAssistant({ agentId: m.agentId ?? null, agentNameById })}: ${m.content}`;

    items.push({
      effectiveRoundIndex: effectiveRounds[i] ?? 0,
      line,
      tokenEstimate: estimateTokensForText(line) + 2,
    });
  }
  return items;
}

function chunkTranscriptLines(lines: string[], tokenLimit: number): string[] {
  const out: string[] = [];
  let buf: string[] = [];
  let tokens = 0;

  const flush = () => {
    if (!buf.length) return;
    out.push(buf.join("\n"));
    buf = [];
    tokens = 0;
  };

  for (const line of lines) {
    const t = estimateTokensForText(line) + 2;
    if (buf.length && tokens + t > tokenLimit) flush();
    buf.push(line);
    tokens += t;
  }
  flush();
  return out;
}

function chunkTranscriptItemsByRound(items: TranscriptItem[], tokenLimit: number): string[] {
  const rounds: Array<{ round: number; lines: string[]; tokens: number }> = [];
  for (const it of items) {
    const last = rounds[rounds.length - 1];
    if (!last || last.round !== it.effectiveRoundIndex) {
      rounds.push({ round: it.effectiveRoundIndex, lines: [it.line], tokens: it.tokenEstimate });
    } else {
      last.lines.push(it.line);
      last.tokens += it.tokenEstimate;
    }
  }

  const chunks: string[] = [];
  let bufLines: string[] = [];
  let bufTokens = 0;

  const flush = () => {
    if (!bufLines.length) return;
    chunks.push(bufLines.join("\n"));
    bufLines = [];
    bufTokens = 0;
  };

  for (const r of rounds) {
    if (r.tokens > tokenLimit) {
      // Prefer not to split a round, but if a single round is too large, fallback to message-level chunking.
      flush();
      for (const c of chunkTranscriptLines(r.lines, tokenLimit)) chunks.push(c);
      continue;
    }

    if (bufLines.length && bufTokens + r.tokens > tokenLimit) flush();
    if (bufLines.length) {
      bufLines.push(""); // blank line between rounds for readability
      bufTokens += 1;
    }
    bufLines.push(...r.lines);
    bufTokens += r.tokens;
  }
  flush();
  return chunks;
}

async function getMinActiveAgentContextWindowTokens(conversationId: string): Promise<number | null> {
  const participants = await getConversationParticipants(conversationId);
  const active = participants.active;
  if (!active.length) return null;

  let min: number | null = null;
  for (const p of active) {
    const v = p.agent.contextWindowTokens;
    if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) continue;
    min = min === null ? v : Math.min(min, v);
  }
  return min;
}

export async function generateConversationSummary({
  conversationId,
  upToMessageId,
  trigger,
  signal,
  onDelta,
  onDebugEvent,
  planOnly,
}: GenerateSummaryParams): Promise<GenerateSummaryResult> {
  onDebugEvent?.({ event: "start", conversationId, upToMessageId, trigger });

  // Validate message boundary exists and get its timestamp.
  const upToMessage = await prisma.message.findFirst({
    where: { id: upToMessageId, conversationId },
    select: { id: true, createdAt: true },
  });
  if (!upToMessage) throw new Error("Message not found");

  const systemSettings = await getSystemEndpointSettings();
  if (!systemSettings.endpointId || !systemSettings.selectedModel) {
    throw new Error("System Endpoint is not configured (endpoint and model required)");
  }
  const systemModel = systemSettings.selectedModel;

  // In plan-only mode we avoid contacting the provider entirely.
  let adapter: ReturnType<typeof createAdapterForEndpoint> | null = null;
  let endpointMeta: { id: string; name: string; providerType: string } | null = null;
  if (!planOnly) {
    const { endpoint, apiKey } = await getEndpointForUse(systemSettings.endpointId);
    adapter = createAdapterForEndpoint({ endpoint, apiKey });
    endpointMeta = {
      id: endpoint.id,
      name: String(endpoint.name || "").trim() || endpoint.id,
      providerType: String(endpoint.providerType),
    };
  }

  // If a summary already exists for this exact boundary, return it.
  const existing = await getConversationSummaryByUpToMessageId({
    conversationId,
    upToMessageId,
  });
  if (existing) {
    return {
      content: existing.content,
      systemEndpointId: systemSettings.endpointId,
      systemModel: systemSettings.selectedModel,
      usedPreviousSummary: false,
      previousSummaryId: null,
    };
  }

  const [userName, minCtx] = await Promise.all([
    getUserName(),
    getMinActiveAgentContextWindowTokens(conversationId),
  ]);
  const systemContextTokens =
    systemSettings.loadedContextTokens ?? systemSettings.maxContextTokens ?? null;
  const budgets = computeSystemSummaryBudgets({
    systemContextTokens,
    minAgentContextWindowTokens: minCtx,
  });
  const maxOutputTokens = budgets.maxOutputTokens;
  const intermediateMaxOutputTokens = budgets.intermediateMaxOutputTokens;
  const chunkTokenLimit = budgets.chunkTokenLimit;

  // Determine prior summary to increment from.
  const latest = await getLatestConversationSummary(conversationId);
  const previousSummaryText = latest?.content?.trim() || "";
  const usedPreviousSummary = Boolean(previousSummaryText);
  const previousSummaryId = latest?.id ?? null;
  const previousSummaryUpToMessageId = latest?.upToMessageId ?? null;

  // Load transcript up to target boundary (USER/ASSISTANT only).
  const msgs = await prisma.message.findMany({
    where: {
      conversationId,
      role: { in: ["USER", "ASSISTANT"] },
      createdAt: { lte: upToMessage.createdAt },
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { id: true, role: true, content: true, agentId: true, roundIndex: true, createdAt: true },
  });

  // If we have a previous summary, only include new messages since its boundary.
  let newMessages = msgs;
  if (latest?.upToMessageId) {
    const idx = msgs.findIndex((m) => m.id === latest.upToMessageId);
    if (idx >= 0) newMessages = msgs.slice(idx + 1);
  }

  const allAgents = await prisma.agent.findMany({ select: { id: true, name: true } });
  const agentNameById = Object.fromEntries(
    allAgents.map((a) => [a.id, String(a.name || "").trim() || "AI"]),
  ) as Record<string, string>;

  const items = buildTranscriptItems({
    messages: newMessages as any,
    userName,
    agentNameById,
  });

  if (!items.length) {
    // Nothing new; return the previous summary (or empty if none).
    onDebugEvent?.({
      event: "meta",
      conversationId,
      upToMessageId,
      systemEndpointId: systemSettings.endpointId,
      systemModel: systemSettings.selectedModel,
      maxOutputTokens,
      chunkTokenLimit,
      usedPreviousSummary,
      previousSummaryId,
      previousSummaryUpToMessageId,
      uaMessagesTotal: msgs.length,
      uaMessagesNew: newMessages.length,
    });
    onDebugEvent?.({
      event: "chunk_plan",
      conversationId,
      upToMessageId,
      chunkCount: 0,
      maxChunkTokenEstimate: 0,
      maxChunkIndex: -1,
      maxChunkChars: 0,
      maxChunkCharsIndex: -1,
    });
    onDebugEvent?.({
      event: "done",
      conversationId,
      upToMessageId,
      chunkCount: 0,
      finalSummaryChars: previousSummaryText.length,
      usedPreviousSummary,
    });
    return {
      content: previousSummaryText,
      systemEndpointId: systemSettings.endpointId,
      systemModel: systemSettings.selectedModel,
      usedPreviousSummary,
      previousSummaryId,
    };
  }

  const chunks = chunkTranscriptItemsByRound(items, chunkTokenLimit);

  let runningSummary = previousSummaryText;

  // Emit meta + chunk plan before the first provider call (useful if the run crashes mid-flight).
  onDebugEvent?.({
    event: "meta",
    conversationId,
    upToMessageId,
    systemEndpointId: systemSettings.endpointId,
    systemModel: systemSettings.selectedModel,
    maxOutputTokens,
    chunkTokenLimit,
    usedPreviousSummary,
    previousSummaryId,
    previousSummaryUpToMessageId,
    uaMessagesTotal: msgs.length,
    uaMessagesNew: newMessages.length,
  });
  {
    let maxTok = -1;
    let maxTokIdx = -1;
    let maxChars = -1;
    let maxCharsIdx = -1;
    for (let i = 0; i < chunks.length; i++) {
      const c = chunks[i]!;
      const chars = c.length;
      const tok = estimateTokensForText(c);
      if (tok > maxTok) {
        maxTok = tok;
        maxTokIdx = i;
      }
      if (chars > maxChars) {
        maxChars = chars;
        maxCharsIdx = i;
      }
    }
    onDebugEvent?.({
      event: "chunk_plan",
      conversationId,
      upToMessageId,
      chunkCount: chunks.length,
      maxChunkTokenEstimate: Math.max(0, maxTok),
      maxChunkIndex: maxTokIdx,
      maxChunkChars: Math.max(0, maxChars),
      maxChunkCharsIndex: maxCharsIdx,
    });
  }

  if (planOnly) {
    onDebugEvent?.({
      event: "done",
      conversationId,
      upToMessageId,
      chunkCount: chunks.length,
      finalSummaryChars: runningSummary.length,
      usedPreviousSummary,
    });
    return {
      content: runningSummary,
      systemEndpointId: systemSettings.endpointId,
      systemModel: systemSettings.selectedModel,
      usedPreviousSummary,
      previousSummaryId,
    };
  }

  const llmTracer = trace.getTracer("crosstalk.llm", "1");

  for (let i = 0; i < chunks.length; i++) {
    const isLast = i === chunks.length - 1;
    const transcriptChunk = chunks[i]!;

    const userContent = [
      runningSummary
        ? `Previous summary:\n${runningSummary}`
        : "Previous summary:\n(none)",
      "",
      "New transcript:\n" + transcriptChunk,
      "",
      "Write an updated summary that incorporates the new transcript. Return ONLY the summary text.",
    ].join("\n");

    const prompt: ChatMessage[] = [
      { role: "system", content: buildSummarySystemPrompt(maxOutputTokens) },
      { role: "user", content: userContent },
    ];

    onDebugEvent?.({
      event: "chunk_start",
      conversationId,
      upToMessageId,
      chunkIndex: i,
      chunkCount: chunks.length,
      chunkChars: transcriptChunk.length,
      chunkTokenEstimate: estimateTokensForText(transcriptChunk),
      userPromptChars: userContent.length,
      runningSummaryChars: runningSummary.length,
      maxOutputTokens,
      maxOutputTokensThisChunk: isLast ? maxOutputTokens : intermediateMaxOutputTokens,
      systemModel,
    });

    const startedAt = Date.now();

    const identity = {
      operation: "summary" as const,
      conversationId,
      agentName: "System",
      endpointId: endpointMeta?.id ?? systemSettings.endpointId,
      endpointName: endpointMeta?.name ?? endpointMeta?.id ?? systemSettings.endpointId,
      endpointProviderType: endpointMeta?.providerType ?? "",
      model: systemModel,
    };
    const estimatedInputTokens = estimateTokensForMessages(prompt).totalTokens;

    const out = await llmTracer.startActiveSpan(
      "crosstalk.llm.chat",
      {
        attributes: {
          "crosstalk.operation": "summary",
          "crosstalk.conversation.id": conversationId,
          "crosstalk.endpoint.id": identity.endpointId,
          "crosstalk.endpoint.name": identity.endpointName,
          "crosstalk.endpoint.provider_type": identity.endpointProviderType ?? "",
          "crosstalk.agent.name": identity.agentName,
          "gen_ai.request.model": identity.model,
          "crosstalk.summary.trigger": trigger,
          "crosstalk.summary.up_to_message_id": upToMessageId,
          "crosstalk.summary.chunk_index": i,
          "crosstalk.summary.chunk_count": chunks.length,
          "crosstalk.estimated_input_tokens": estimatedInputTokens,
        },
      },
      async (span) => {
        try {
          const mode = includeChatInSpanEventsMode();
          if (mode !== "off") {
            const maxChars =
              mode === "preview"
                ? Math.min(512, chatPayloadMaxChars())
                : chatPayloadMaxChars();
            const promptJson = JSON.stringify(prompt);
            const tp = truncateText(promptJson, maxChars);
            span.addEvent("crosstalk.llm.prompt_preview", {
              "crosstalk.preview.truncated": tp.truncated,
              "crosstalk.preview.text": tp.text,
              "crosstalk.prompt.sha256": sha256Hex(promptJson),
            });
          }

          emitLlmPromptLog({
            identity,
            messages: prompt,
            estimatedInputTokens,
            trimmed: false,
          });

          const consumed = await consumeStreamChat(
            adapter!.streamChat({
              model: systemModel,
              messages: prompt,
              temperature: 0.2,
              maxTokens: isLast ? maxOutputTokens : intermediateMaxOutputTokens,
              signal,
            }),
            {
              onDelta: isLast && onDelta ? onDelta : undefined,
              signal,
            },
          );

          if (signal?.aborted) {
            span.setAttribute("crosstalk.run.stopped", true);
            span.setStatus({ code: SpanStatusCode.ERROR, message: "aborted" });
            throw new Error("aborted");
          }

          const next = String(consumed.output ?? "").trim();
          if (!next) throw new Error("Summary model returned empty output");

          const tokens = computeTokenCounts({
            estimatedInputTokens,
            outputText: next,
            reportedUsage: consumed.result.usage,
          });

          span.setAttribute("crosstalk.llm.delta_count", consumed.deltaCount);
          span.setAttribute("crosstalk.llm.duration_ms", consumed.durationMs);
          if (typeof consumed.timeToFirstTokenMs === "number") {
            span.setAttribute("crosstalk.llm.time_to_first_token_ms", consumed.timeToFirstTokenMs);
          }
          if (consumed.result.finishReason) {
            span.setAttribute("gen_ai.response.finish_reason", consumed.result.finishReason);
          }
          if (consumed.result.providerRequestId) {
            span.setAttribute("crosstalk.provider.request_id", consumed.result.providerRequestId);
          }
          span.setAttribute("crosstalk.response.sha256", sha256Hex(next));

          if (tokens.inputTokens) {
            span.setAttribute("gen_ai.usage.input_tokens", tokens.inputTokens.value);
            span.setAttribute("crosstalk.token_source.input", tokens.inputTokens.source);
          }
          if (tokens.outputTokens) {
            span.setAttribute("gen_ai.usage.output_tokens", tokens.outputTokens.value);
            span.setAttribute("crosstalk.token_source.output", tokens.outputTokens.source);
          }
          if (tokens.totalTokens) {
            span.setAttribute("gen_ai.usage.total_tokens", tokens.totalTokens.value);
            span.setAttribute("crosstalk.token_source.total", tokens.totalTokens.source);
          }

          {
            const mode = includeChatInSpanEventsMode();
            if (mode !== "off") {
              const maxChars =
                mode === "preview"
                  ? Math.min(512, chatPayloadMaxChars())
                  : chatPayloadMaxChars();
              const tr = truncateText(next, maxChars);
              span.addEvent("crosstalk.llm.response_preview", {
                "crosstalk.preview.truncated": tr.truncated,
                "crosstalk.preview.text": tr.text,
                "crosstalk.response.sha256": sha256Hex(next),
              });
            }
          }

          recordLlmMetrics({
            identity,
            inputTokens: tokens.inputTokens,
            outputTokens: tokens.outputTokens,
            totalTokens: tokens.totalTokens,
            durationMs: consumed.durationMs,
            timeToFirstTokenMs: consumed.timeToFirstTokenMs,
          });

          emitLlmResponseLog({
            identity,
            responseText: next,
            tokens,
            timeToFirstTokenMs: consumed.timeToFirstTokenMs,
            durationMs: consumed.durationMs,
            deltaCount: consumed.deltaCount,
            finishReason: consumed.result.finishReason,
            providerRequestId: consumed.result.providerRequestId,
          });

          span.setStatus({ code: SpanStatusCode.OK });
          return { next, tookMs: consumed.durationMs };
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          try {
            span.recordException(err as any);
          } catch {
            // ignore
          }
          span.setStatus({ code: SpanStatusCode.ERROR, message });
          throw err;
        } finally {
          try {
            span.end();
          } catch {
            // ignore
          }
        }
      },
    );

    const next = out.next;
    if (!next) throw new Error("Summary model returned empty output");
    runningSummary = next;

    onDebugEvent?.({
      event: "chunk_end",
      conversationId,
      upToMessageId,
      chunkIndex: i,
      chunkCount: chunks.length,
      tookMs: Date.now() - startedAt,
      outputChars: next.length,
    });
  }

  onDebugEvent?.({
    event: "done",
    conversationId,
    upToMessageId,
    chunkCount: chunks.length,
    finalSummaryChars: runningSummary.length,
    usedPreviousSummary,
  });
  return {
    content: runningSummary,
    systemEndpointId: systemSettings.endpointId,
    systemModel: systemSettings.selectedModel,
    usedPreviousSummary,
    previousSummaryId,
  };
}

export function selectAutoSummaryCutoffMessageId(params: {
  messages: Array<{
    id: string;
    role: "USER" | "ASSISTANT" | "SYSTEM";
    agentId?: string | null;
    roundIndex?: number | null;
  }>;
  latestSummaryUpToMessageId: string | null;
  keepLastMessages: number;
  triggerNewMessages: number;
}): string | null {
  const { messages, latestSummaryUpToMessageId, keepLastMessages, triggerNewMessages } = params;

  const ua = messages.filter((m) => m.role === "USER" || m.role === "ASSISTANT");
  if (ua.length <= keepLastMessages + triggerNewMessages) return null;

  if (latestSummaryUpToMessageId) {
    const idx = ua.findIndex((m) => m.id === latestSummaryUpToMessageId);
    if (idx >= 0) {
      const newCount = ua.length - (idx + 1);
      if (newCount < triggerNewMessages) return null;
    }
  }

  const keepStartIdx = ua.length - keepLastMessages;
  if (keepStartIdx <= 0) return null;

  // Prefer round boundaries: keep the "last N messages" starting at the beginning of a round.
  const uaTranscript = ua.map(
    (m) =>
      ({
        id: m.id,
        role: m.role as any,
        content: "",
        agentId: (m as any).agentId ?? null,
        roundIndex:
          typeof (m as any).roundIndex === "number" ? ((m as any).roundIndex as number) : null,
      }) satisfies TranscriptMessage,
  );
  const rounds = computeEffectiveRoundIndexes(uaTranscript);

  const keepRound = rounds[keepStartIdx] ?? null;
  if (keepRound === null) return null;

  let roundStartIdx = keepStartIdx;
  while (roundStartIdx > 0 && rounds[roundStartIdx - 1] === keepRound) roundStartIdx -= 1;
  const cutoffIdx = roundStartIdx - 1;
  if (cutoffIdx < 0) return null;

  const cutoff = ua[cutoffIdx];
  if (!cutoff?.id) return null;
  if (latestSummaryUpToMessageId && cutoff.id === latestSummaryUpToMessageId) return null;

  if (latestSummaryUpToMessageId) {
    const latestIdx = ua.findIndex((m) => m.id === latestSummaryUpToMessageId);
    if (latestIdx >= 0 && cutoffIdx <= latestIdx) return null;
  }

  return cutoff.id;
}

