import {
  buildProviderMessagesForAgentTurn,
  dbMessagesToMultiAgentChatMessages,
  sliceHistoryBeforeMessageId,
} from "./prompting";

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

  it("replays only the agent's own tool use, without the name in front of that reply", () => {
    const toolCalls = [{ name: "look", arguments: {}, result: "blue", ok: true }];
    const clock = [{ name: "get_current_time", arguments: {}, result: "1:37 PM", ok: true }];
    const old = dbMessagesToMultiAgentChatMessages({
      messages: [{ role: "ASSISTANT", content: "Past one.", agentId: "a1", toolCalls: clock }],
      agentNameById: { a1: "Ann" },
      userName: "Bo",
      toolsOfAgentId: "a1",
    });
    expect(old[1]!.content).toMatch(/call the tool again/);
    expect(old[1]!.content).not.toContain("1:37");
    const built = buildProviderMessagesForAgentTurn({
      historyMessages: [
        { role: "ASSISTANT", content: "It is blue.", agentId: "a1", toolCalls },
        { role: "ASSISTANT", content: "Blue indeed.", agentId: "a2", toolCalls },
      ],
      agentNameById: { a1: "Alice", a2: "Bob" },
      userName: "Ryan",
      agentName: "Alice",
      scenarioText: "",
      aboutMeBlock: "",
      agentPrompt: "P",
      responseGuidelinesBlock: "",
      stopToolEnabled: false,
      stopToolInstructions: "",
      tools: { agentId: "a1", instructions: "HOWTO" },
    });
    expect(built.combinedSystemPrompt).toBe("P\n\nHOWTO");
    expect(built.messages.slice(1, -1)).toEqual([
      { role: "assistant", content: "", toolCalls: [{ id: "past_0_0", name: "look", arguments: {} }] },
      { role: "tool", toolCallId: "past_0_0", content: "blue" },
      { role: "assistant", content: "It is blue." },
      { role: "assistant", content: "Bob: Blue indeed." },
    ]);
  });
});

