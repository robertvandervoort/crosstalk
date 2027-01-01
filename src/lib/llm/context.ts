import type { ChatMessage } from "@/lib/providers/types";

export type TokenEstimate = {
  totalTokens: number;
  perMessage: number[];
};

// Words, capitals, digits, East Asian signs, other letters outside ASCII, punctuation, wide space.
const PIECES =
  /([A-Z]?[a-z]+)|([A-Z]+)|(\s?\d)|([\u2e80-\uffff])|([\u0080-\u2e7f])|([!-/:-@[-`{-~]+)|\s{2,}/g;

/**
 * A guess that is rather too high than too low. Counting four characters per token is fine for
 * English, but tool results are often JSON with ids and dates, which takes twice as many tokens.
 */
export function estimateTokensForText(text: string): number {
  let tokens = 0;
  for (const [piece, word, capitals, digit, eastAsian, letter, signs] of text.matchAll(PIECES)) {
    if (word) tokens += Math.max(1, word.length / 5);
    else if (capitals || signs) tokens += Math.max(1, piece.length / 2);
    else if (digit) tokens += digit.length;
    else if (eastAsian) tokens += 0.8;
    else if (letter) tokens += 0.6;
    else tokens += 1;
  }
  return Math.ceil(tokens);
}

/** Cuts a text to about this many tokens and says so at the end. */
export function cutToTokens(text: string, maxTokens: number): string {
  const tokens = estimateTokensForText(text);
  if (tokens <= maxTokens) return text;
  let keep = Math.floor((text.length * maxTokens) / tokens);
  // Parts of a text differ in tokens per character, so the first guess can be too long.
  while (keep > 0 && estimateTokensForText(text.slice(0, keep)) > maxTokens) keep = Math.floor(keep * 0.9);
  return `${text.slice(0, keep)}\n[cut off here: the rest is too long]`;
}

/** Shortens the longest texts first, until all of them together fit. */
export function cutAllToTokens(texts: string[], maxTokens: number): string[] {
  const sizes = texts.map(estimateTokensForText);
  let left = Math.max(0, maxTokens);
  let share = Infinity;
  const ascending = [...sizes].sort((a, b) => a - b);
  for (const [i, size] of ascending.entries()) {
    share = left / (ascending.length - i);
    if (size > share) break;
    left -= size;
    share = Infinity;
  }
  return texts.map((t, i) => (sizes[i]! <= share ? t : cutToTokens(t, Math.floor(share))));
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

  const baseMessages = system ? [system] : [];
  let tokens = estimateTokensForMessages(baseMessages).totalTokens;
  const keptReversed: ChatMessage[] = [];
  let wasTrimmed = false;

  for (let i = nonSystem.length - 1; i >= 0; i--) {
    const message = nonSystem[i]!;
    const size = estimateTokensForMessages([message]).perMessage[0]!;
    if (tokens + size > maxInputTokens) {
      // Always keep the two most recent messages, the turn cue and what it asks to reply to.
      // The one that exceeds the budget is truncated.
      const room = maxInputTokens - tokens - 20;
      const isLast = keptReversed.length === 0;
      if (isLast || (keptReversed.length === 1 && room > 50 && message.role !== "tool")) {
        keptReversed.push({ ...message, content: cutToTokens(message.content, Math.max(1, room)) });
        wasTrimmed = true;
        if (isLast) continue;
      }
      break;
    }
    keptReversed.push(message);
    tokens += size;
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


