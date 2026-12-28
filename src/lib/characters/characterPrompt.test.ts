import { buildProviderMessagesForAgentTurn } from "@/lib/orchestrator/prompting";
import { trimMessagesToContextWindow } from "@/lib/llm/context";

import { buildCharacterPrompt, type Character } from "./characterPrompt";

const entry = {
  secondaryKeys: [],
  enabled: true,
  constant: false,
  selective: false,
  useRegex: false,
  caseSensitive: false,
  insertionOrder: 1,
  priority: null,
  position: "before_char",
};

const vera: Character = {
  name: "Vera",
  nickname: "Vee",
  systemPrompt: "{{char}} mentors {{user}}.",
  exampleDialogue: "<START>\n{{char}}: Hm.",
  postHistoryInstructions: "Keep {{char}} terse.",
  defaultScenarioText: "{{user}} visits the hangar.",
  books: [
    {
      id: "b",
      scanDepth: null,
      tokenBudget: null,
      recursiveScanning: false,
      entries: [
        { ...entry, id: "1", keys: ["plane"], content: "The plane is red." },
        { ...entry, id: "2", keys: ["plane"], content: "@@depth 1\nIt needs fuel." },
      ],
    },
  ],
};

const history = [
  { role: "USER" as const, content: "Hello" },
  { role: "USER" as const, content: "Nice plane" },
];

const build = (conversationScenarioText: string) =>
  buildCharacterPrompt({
    character: vera,
    conversationId: "c",
    conversationScenarioText,
    historyMessages: history,
    userName: "Robert",
    aboutMeText: "",
    groupNames: ["Vera"],
  });

describe("buildCharacterPrompt", () => {
  it("expands macros with the nickname and places lore around the persona", () => {
    expect(build("").agentPrompt).toBe(
      "The plane is red.\n\nVee mentors Robert.\n\n" +
        "Example dialogue (shows style only; it is not part of this chat):\n---\nVee: Hm.",
    );
  });

  it("uses the agent's scenario only when the chat has none", () => {
    expect(build("").scenarioText).toBe("Robert visits the hangar.");
    expect(build("On the moon.").scenarioText).toBe("On the moon.");
  });

  it("keeps at-depth lore and post-history instructions through context trimming", () => {
    const built = buildProviderMessagesForAgentTurn({
      historyMessages: history,
      agentNameById: {},
      userName: "Robert",
      agentName: "Vera",
      aboutMeBlock: "",
      responseGuidelinesBlock: "",
      stopToolEnabled: false,
      stopToolInstructions: "",
      ...build(""),
    });
    const { messages } = trimMessagesToContextWindow({
      messages: built.messages,
      contextWindowTokens: 4096,
    });
    expect(messages.slice(1, 4).map((m) => m.content)).toEqual([
      "Robert: Hello",
      "[Background: It needs fuel.]",
      "Robert: Nice plane",
    ]);
    expect(messages.at(-1)?.content).toMatch(/It is now Vera's turn\.[\s\S]*Keep Vee terse\.$/);
  });
});
