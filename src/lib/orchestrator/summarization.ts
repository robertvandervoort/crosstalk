import type { Message } from "@prisma/client";

import { prisma } from "@/lib/db";
import { createAdapterForEndpoint } from "@/lib/providers";
import type { ChatMessage } from "@/lib/providers/types";
import { estimateTokensForText } from "@/lib/llm/context";
import { getSystemEndpointSettings, getUserName } from "@/lib/repos/appSettings";
import { getEndpointForUse } from "@/lib/repos/endpoints";
import { getConversationParticipants } from "@/lib/repos/conversationParticipants";
import { getConversationSummaryByUpToMessageId, getLatestConversationSummary } from "@/lib/repos/conversationSummaries";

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

function computeMaxSummaryTokens(minAgentContextWindowTokens: number | null): number {
  if (!minAgentContextWindowTokens || minAgentContextWindowTokens <= 0) return 2048;
  const estimate = Math.floor(minAgentContextWindowTokens * 0.1);
  // Keep summaries smaller by default to reduce repeated long-context work.
  return Math.min(2048, Math.max(512, estimate));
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

function formatTranscriptLines(params: {
  messages: Array<Pick<Message, "role" | "content" | "agentId">>;
  userName: string;
  agentNameById: Record<string, string>;
}): string[] {
  const { messages, userName, agentNameById } = params;
  const lines: string[] = [];
  for (const m of messages) {
    if (m.role === "SYSTEM") continue;
    if (m.role === "USER") {
      lines.push(`${userName}: ${m.content}`);
      continue;
    }
    // ASSISTANT
    const speaker = labelForAssistant({ agentId: m.agentId ?? null, agentNameById });
    lines.push(`${speaker}: ${m.content}`);
  }
  return lines;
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

  // In plan-only mode we avoid contacting the provider entirely.
  let adapter: ReturnType<typeof createAdapterForEndpoint> | null = null;
  if (!planOnly) {
    const { endpoint, apiKey } = await getEndpointForUse(systemSettings.endpointId);
    adapter = createAdapterForEndpoint({ endpoint, apiKey });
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
  const maxOutputTokens = computeMaxSummaryTokens(minCtx);
  const intermediateMaxOutputTokens = Math.min(maxOutputTokens, 1024);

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
    select: { id: true, role: true, content: true, agentId: true, createdAt: true },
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

  const lines = formatTranscriptLines({
    messages: newMessages as any,
    userName,
    agentNameById,
  });

  if (!lines.length) {
    // Nothing new; return the previous summary (or empty if none).
    onDebugEvent?.({
      event: "meta",
      conversationId,
      upToMessageId,
      systemEndpointId: systemSettings.endpointId,
      systemModel: systemSettings.selectedModel,
      maxOutputTokens,
      chunkTokenLimit: DEFAULT_CHUNK_TOKEN_LIMIT,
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

  const chunks = chunkTranscriptLines(lines, DEFAULT_CHUNK_TOKEN_LIMIT);

  let runningSummary = previousSummaryText;

  // Emit meta + chunk plan before the first provider call (useful if the run crashes mid-flight).
  onDebugEvent?.({
    event: "meta",
    conversationId,
    upToMessageId,
    systemEndpointId: systemSettings.endpointId,
    systemModel: systemSettings.selectedModel,
    maxOutputTokens,
    chunkTokenLimit: DEFAULT_CHUNK_TOKEN_LIMIT,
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
      systemModel: systemSettings.selectedModel,
    });

    let out = "";
    const startedAt = Date.now();
    if (isLast && onDelta) {
      for await (const delta of adapter!.streamChat({
        model: systemSettings.selectedModel,
        messages: prompt,
        temperature: 0.2,
        maxTokens: maxOutputTokens,
        signal,
      })) {
        out += delta;
        onDelta(delta);
      }
    } else {
      for await (const delta of adapter!.streamChat({
        model: systemSettings.selectedModel,
        messages: prompt,
        temperature: 0.2,
        maxTokens: intermediateMaxOutputTokens,
        signal,
      })) {
        out += delta;
      }
    }

    const next = out.trim();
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
  messages: Array<{ id: string; role: "USER" | "ASSISTANT" | "SYSTEM" }>;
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

  const cutoffIdx = ua.length - keepLastMessages - 1;
  const cutoff = ua[Math.max(0, cutoffIdx)];
  if (!cutoff?.id) return null;
  if (latestSummaryUpToMessageId && cutoff.id === latestSummaryUpToMessageId) return null;
  return cutoff.id;
}

