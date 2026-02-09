import { trimMessagesToContextWindow } from "./context";

describe("trimMessagesToContextWindow", () => {
  it("does not trim when contextWindowTokens is unset", () => {
    const res = trimMessagesToContextWindow({
      messages: [
        { role: "system", content: "sys" },
        { role: "user", content: "hello" },
      ],
      contextWindowTokens: null,
    });
    expect(res.wasTrimmed).toBe(false);
    expect(res.messages).toHaveLength(2);
  });

  it("keeps a system prompt and the latest message, trimming older messages first", () => {
    const res = trimMessagesToContextWindow({
      messages: [
        { role: "system", content: "sys" },
        { role: "user", content: "a".repeat(2000) },
        { role: "assistant", content: "b".repeat(2000) },
        { role: "user", content: "last-user" },
      ],
      contextWindowTokens: 200,
      reserveForResponseTokens: 50,
      safetyMarginTokens: 10,
    });

    expect(res.messages[0]?.role).toBe("system");
    expect(res.messages[res.messages.length - 1]?.content).toContain("last-user");
    expect(res.wasTrimmed).toBe(true);
  });

  it("truncates the most recent message if it alone exceeds the budget", () => {
    const huge = "x".repeat(10_000);
    const res = trimMessagesToContextWindow({
      messages: [
        { role: "system", content: "sys" },
        { role: "user", content: huge },
      ],
      contextWindowTokens: 300,
      reserveForResponseTokens: 50,
      safetyMarginTokens: 10,
    });

    const last = res.messages[res.messages.length - 1]!;
    expect(last.role).toBe("user");
    expect(last.content.length).toBeLessThan(huge.length);
    expect(res.wasTrimmed).toBe(true);
  });
});


