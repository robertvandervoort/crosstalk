import { buildProviderMessagesForAgentTurn, sliceHistoryBeforeMessageId } from "./prompting";

describe("prompting", () => {
  it("preserves assistant-role history, appends a final user turn cue, and composes the system prompt in order", () => {
    const built = buildProviderMessagesForAgentTurn({
      historyMessages: [
        { role: "USER", content: "Start the debate." },
        { role: "ASSISTANT", content: "Argument A.", agentId: "a1" },
        { role: "ASSISTANT", content: "Argument B.", agentId: "a2" },
      ],
      agentNameById: { a1: "Alice", a2: "Bob" },
      userName: "Ryan",
      agentName: "Bob",
      scenarioText: "SCENARIO",
      aboutMeBlock: "About the user:\nABOUTME",
      memorySummaryBlock: "Conversation summary so far:\nSUMMARY",
      agentPrompt: "AGENTPROMPT",
      responseGuidelinesBlock: "Response guidelines:\nGUIDELINES",
      stopToolEnabled: true,
      stopToolInstructions: "STOP_TOOL",
      mcpToolEnabled: false,
      mcpToolInstructions: "",
    });

    const msgs = built.messages;
    expect(msgs[0]).toEqual({
      role: "system",
      content: built.combinedSystemPrompt,
    });

    const sys = built.combinedSystemPrompt;
    expect(sys.indexOf("SCENARIO")).toBeLessThan(sys.indexOf("About the user:\nABOUTME"));
    expect(sys.indexOf("About the user:\nABOUTME")).toBeLessThan(
      sys.indexOf("Conversation summary so far:\nSUMMARY"),
    );
    expect(sys.indexOf("Conversation summary so far:\nSUMMARY")).toBeLessThan(
      sys.indexOf("AGENTPROMPT"),
    );
    expect(sys.indexOf("AGENTPROMPT")).toBeLessThan(
      sys.indexOf("Response guidelines:\nGUIDELINES"),
    );
    expect(sys.indexOf("Response guidelines:\nGUIDELINES")).toBeLessThan(sys.indexOf("STOP_TOOL"));

    expect(msgs).toContainEqual({ role: "user", content: "Ryan: Start the debate." });
    expect(msgs).toContainEqual({ role: "assistant", content: "Alice: Argument A." });
    expect(msgs).toContainEqual({ role: "assistant", content: "Bob: Argument B." });

    const last = msgs[msgs.length - 1];
    expect(last.role).toBe("user");
    expect(last.content).toContain("It is now Bob's turn.");
  });

  it("slices history before a target message id (used for regeneration)", () => {
    const m1 = { id: "m1", content: "a" };
    const m2 = { id: "m2", content: "b" };
    const m3 = { id: "m3", content: "c" };

    const sliced = sliceHistoryBeforeMessageId({ messages: [m1, m2, m3], messageId: "m2" });
    expect(sliced.index).toBe(1);
    expect(sliced.targetMessage).toEqual(m2);
    expect(sliced.historyMessages).toEqual([m1]);

    const missing = sliceHistoryBeforeMessageId({ messages: [m1, m2, m3], messageId: "nope" });
    expect(missing.index).toBe(-1);
    expect(missing.targetMessage).toBeNull();
    expect(missing.historyMessages).toEqual([]);
  });
});

