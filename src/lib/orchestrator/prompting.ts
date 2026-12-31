import type { LoreAtDepth } from "@/lib/characters/lorebook";
import { withSystemPrompt } from "@/lib/providers";
import type { ChatMessage } from "@/lib/providers/types";

export type DbMessageLike = {
  role: "USER" | "ASSISTANT" | "SYSTEM";
  content: string;
  agentId?: string | null;
  endpointId?: string | null;
};

export function sliceHistoryBeforeMessageId<T extends { id: string }>(params: {
  messages: T[];
  messageId: string;
}): { historyMessages: T[]; targetMessage: T | null; index: number } {
  const { messages, messageId } = params;
  const idx = messages.findIndex((m) => m.id === messageId);
  if (idx < 0) return { historyMessages: [], targetMessage: null, index: -1 };
  return { historyMessages: messages.slice(0, idx), targetMessage: messages[idx]!, index: idx };
}

export function dbMessagesToMultiAgentChatMessages(params: {
  messages: DbMessageLike[];
  agentNameById: Record<string, string>;
  userName: string;
}): ChatMessage[] {
  const { messages, agentNameById, userName } = params;

  return messages.map((m) => {
    if (m.role === "USER") return { role: "user", content: `${userName}: ${m.content}` };
    if (m.role === "SYSTEM") return { role: "system", content: m.content };

    // Multi-agent chats: preserve assistant/user roles for better semantics, but
    // include speaker attribution in the content because most providers don't
    // support true multi-speaker metadata.
    const speakerId = m.agentId ?? m.endpointId;
    const speaker = speakerId ? agentNameById[String(speakerId)] : undefined;
    const prefix = speaker ? `${speaker}: ` : "AI: ";
    return { role: "assistant", content: `${prefix}${m.content}` };
  });
}

export function buildTurnCue(agentName: string): string {
  const safeName = String(agentName || "").trim() || "AI";
  return [
    `It is now ${safeName}'s turn.`,
    "Reply to the most recent message above and continue the conversation naturally.",
    "Do not restart from the beginning.",
    `Do not prefix your reply with \"${safeName}:\".`,
  ].join(" ");
}

function insertLoreAtDepth(messages: ChatMessage[], lore: LoreAtDepth[]): ChatMessage[] {
  if (!lore.length) return messages;
  const out = messages.slice();
  // Deepest first, so earlier insertions do not shift later positions.
  for (const item of lore.slice().sort((a, b) => b.depth - a.depth)) {
    const index = Math.max(0, messages.length - item.depth);
    const shift = out.length - messages.length;
    out.splice(index + shift, 0, {
      // Context trimming keeps only the leading system message, so a system note in the
      // middle of the chat would be dropped.
      role: item.role === "assistant" ? "assistant" : "user",
      content: item.role === "system" ? `[Background: ${item.content}]` : item.content,
    });
  }
  return out;
}

export function composeCombinedSystemPrompt(params: {
  scenarioText: string;
  aboutMeBlock: string;
  memorySummaryBlock?: string;
  agentPrompt: string;
  responseGuidelinesBlock: string;
  stopToolEnabled: boolean;
  stopToolInstructions: string;
  spokenReplyInstructions?: string;
}): string {
  const {
    scenarioText,
    aboutMeBlock,
    memorySummaryBlock,
    agentPrompt,
    responseGuidelinesBlock,
    stopToolEnabled,
    stopToolInstructions,
  } = params;

  return [
    scenarioText,
    aboutMeBlock,
    memorySummaryBlock || "",
    agentPrompt,
    responseGuidelinesBlock,
    stopToolEnabled ? stopToolInstructions : "",
    params.spokenReplyInstructions ?? "",
  ]
    .filter((p) => p && String(p).trim())
    .join("\n\n");
}

export function buildProviderMessagesForAgentTurn(params: {
  historyMessages: DbMessageLike[];
  agentNameById: Record<string, string>;
  userName: string;
  agentName: string;
  scenarioText: string;
  aboutMeBlock: string;
  memorySummaryBlock?: string;
  agentPrompt: string;
  responseGuidelinesBlock: string;
  stopToolEnabled: boolean;
  stopToolInstructions: string;
  /** Set when the reply is spoken aloud. */
  spokenReplyInstructions?: string;
  /** Agent instructions that belong after the chat history. */
  postHistoryInstructions?: string;
  /** Lorebook text to place among the most recent messages. */
  loreAtDepth?: LoreAtDepth[];
}): { combinedSystemPrompt: string; messages: ChatMessage[] } {
  const {
    historyMessages,
    agentNameById,
    userName,
    agentName,
    scenarioText,
    aboutMeBlock,
    memorySummaryBlock,
    agentPrompt,
    responseGuidelinesBlock,
    stopToolEnabled,
    stopToolInstructions,
  } = params;

  const multiAgent = dbMessagesToMultiAgentChatMessages({
    messages: historyMessages,
    agentNameById,
    userName,
  });

  const combinedSystemPrompt = composeCombinedSystemPrompt({
    scenarioText,
    aboutMeBlock,
    memorySummaryBlock,
    agentPrompt,
    responseGuidelinesBlock,
    stopToolEnabled,
    stopToolInstructions,
    spokenReplyInstructions: params.spokenReplyInstructions,
  });

  const withSystem = withSystemPrompt(
    insertLoreAtDepth(multiAgent, params.loreAtDepth ?? []),
    combinedSystemPrompt,
  );
  const postHistory = params.postHistoryInstructions?.trim();
  const withTurnCue: ChatMessage[] = [
    ...withSystem,
    // The cue comes first because an oversized last message is cut from the end.
    { role: "user", content: [buildTurnCue(agentName), postHistory].filter(Boolean).join("\n\n") },
  ];

  return { combinedSystemPrompt, messages: withTurnCue };
}

