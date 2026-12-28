import { selectLore, type Lore, type LoreAtDepth } from "./lorebook";
import { expandMacros, type MacroContext } from "./macros";

/** The parts of an agent that shape its prompt. */
export type Character = {
  name: string;
  nickname: string | null;
  systemPrompt: string;
  exampleDialogue: string;
  postHistoryInstructions: string;
  defaultScenarioText: string;
  books: Lore[];
};

export type CharacterPrompt = {
  scenarioText: string;
  agentPrompt: string;
  postHistoryInstructions: string;
  loreAtDepth: LoreAtDepth[];
};

export function characterMacros(params: {
  character: Pick<Character, "name" | "nickname">;
  conversationId: string;
  userName: string;
  groupNames: string[];
  fields?: Record<string, string>;
}): MacroContext {
  const { character } = params;
  return {
    char: character.nickname?.trim() || character.name.trim() || "AI",
    user: params.userName,
    group: params.groupNames,
    fields: params.fields,
    seed: `${params.conversationId}:${character.name}`,
  };
}

/** Expands macros and picks lorebook entries for one agent's next reply. */
export function buildCharacterPrompt(params: {
  character: Character;
  conversationId: string;
  /** Scenario chosen in the chat; it replaces the agent's own. */
  conversationScenarioText: string;
  historyMessages: { role: string; content: string }[];
  /** Defaults to the replies in `historyMessages`; pass it when that list was shortened. */
  replyCount?: number;
  userName: string;
  aboutMeText: string;
  groupNames: string[];
}): CharacterPrompt {
  const { character, historyMessages } = params;
  const rawScenario = params.conversationScenarioText.trim() || character.defaultScenarioText.trim();
  const macros = characterMacros({
    ...params,
    fields: { scenario: rawScenario, persona: params.aboutMeText },
  });
  const expand = (text: string) => expandMacros(text, macros).trim();

  const lore = selectLore({
    books: character.books,
    messages: historyMessages.filter((m) => m.role !== "SYSTEM").map((m) => m.content),
    replyCount:
      params.replyCount ?? historyMessages.filter((m) => m.role === "ASSISTANT").length,
    expand,
  });

  const examples = expand(character.exampleDialogue.replace(/<START>/gi, "---"));
  return {
    scenarioText: expand(rawScenario),
    agentPrompt: [
      ...lore.before,
      expand(character.systemPrompt),
      ...lore.after,
      examples && `Example dialogue (shows style only; it is not part of this chat):\n${examples}`,
    ]
      .filter(Boolean)
      .join("\n\n"),
    postHistoryInstructions: expand(character.postHistoryInstructions),
    loreAtDepth: lore.atDepth,
  };
}
