import type { ChatMessage } from "@/lib/providers/types";

export type TokenEstimate = {
  totalTokens: number;
  perMessage: number[];
};

// Best-effort heuristic: ~4 chars/token for English-ish text, plus small per-message overhead.
export function estimateTokensForText(text: string): number {
  if (!text) return 0;
  return Math.ceil(text.length / 4);
}

export function estimateTokensForMessages(messages: ChatMessage[]): TokenEstimate {
  const perMessage = messages.map((m) => {
    const overhead = 6; // role + separators (very rough)
    const calls = m.role === "assistant" && m.toolCalls ? JSON.stringify(m.toolCalls) : "";
    return overhead + estimateTokensForText(m.content) + estimateTokensForText(calls);
  });
  const totalTokens = perMessage.reduce((a, b) => a + b, 0) + 3; // priming
  return { totalTokens, perMessage };
}

export type TrimToContextParams = {
  messages: ChatMessage[];
  contextWindowTokens: number | null | undefined;
  // Reserve space for the model's response; prevents "input eats all context".
  reserveForResponseTokens?: number;
  // Extra buffer for estimation error.
  safetyMarginTokens?: number;
};

export type TrimResult = {
  messages: ChatMessage[];
  estimatedInputTokens: number;
  wasTrimmed: boolean;
};

function defaultReserve(contextWindowTokens: number): number {
  // 20% of context window, clamped.
  return Math.min(1024, Math.max(256, Math.floor(contextWindowTokens * 0.2)));
}

export function trimMessagesToContextWindow({
  messages,
  contextWindowTokens,
  reserveForResponseTokens,
  safetyMarginTokens = 64,
}: TrimToContextParams): TrimResult {
  if (!contextWindowTokens || contextWindowTokens <= 0) {
    const est = estimateTokensForMessages(messages);
    return {
      messages,
      estimatedInputTokens: est.totalTokens,
      wasTrimmed: false,
    };
  }

  const reserve =
    typeof reserveForResponseTokens === "number"
      ? reserveForResponseTokens
      : defaultReserve(contextWindowTokens);

  const maxInputTokens = Math.max(
    1,
    contextWindowTokens - reserve - safetyMarginTokens,
  );

  // Keep exactly one system message at the front (if present).
  const system = messages.find((m) => m.role === "system");
  const nonSystem = messages.filter((m) => m.role !== "system");

  const keptReversed: ChatMessage[] = [];
  const baseMessages = system ? [system] : [];
  let tokenBudget = estimateTokensForMessages(baseMessages).totalTokens;
  let wasTrimmed = false;

  // Always keep the most recent message; if it alone exceeds the budget, truncate it.
  if (nonSystem.length > 0) {
    const last = nonSystem[nonSystem.length - 1];
    keptReversed.push(last);
    tokenBudget = estimateTokensForMessages([...baseMessages, last]).totalTokens;

    if (tokenBudget > maxInputTokens) {
      // Truncate the last message content to best-effort fit the remaining budget.
      const overhead = 6 + 3; // message overhead + priming
      const remainingForContent = Math.max(
        1,
        maxInputTokens - estimateTokensForMessages(baseMessages).totalTokens - overhead,
      );
      const maxChars = remainingForContent * 4;
      const truncated: ChatMessage = {
        ...last,
        content: last.content.slice(0, Math.max(0, maxChars)),
      };
      keptReversed[0] = truncated;
      tokenBudget = estimateTokensForMessages([...baseMessages, truncated]).totalTokens;
      wasTrimmed = true;
    }
  }

  // Add older messages until we hit the budget.
  for (let i = nonSystem.length - 2; i >= 0; i--) {
    const candidate = nonSystem[i];
    const next = [...baseMessages, candidate, ...keptReversed.slice().reverse()];
    const est = estimateTokensForMessages(next);
    if (est.totalTokens > maxInputTokens) break;
    keptReversed.push(candidate);
    tokenBudget = est.totalTokens;
  }

  const kept = keptReversed.reverse();
  // A tool result is only valid after the request it answers.
  while (kept.length > 1 && kept[0]!.role === "tool") kept.shift();
  const finalMessages = [...baseMessages, ...kept];
  const finalEst = estimateTokensForMessages(finalMessages);

  return {
    messages: finalMessages,
    estimatedInputTokens: finalEst.totalTokens,
    wasTrimmed:
      wasTrimmed ||
      finalMessages.length !== messages.length ||
      Boolean(system && messages[0]?.role !== "system"),
  };
}


