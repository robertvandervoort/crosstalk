import { describe, expect, it } from "vitest";

import { selectAutoSummaryCutoffMessageId } from "./summarization";

describe("summarization helpers", () => {
  it("selects an auto-summary cutoff, ignoring SYSTEM messages", () => {
    const messages = [
      { id: "s1", role: "SYSTEM" as const },
      { id: "u1", role: "USER" as const },
      { id: "a1", role: "ASSISTANT" as const },
      { id: "u2", role: "USER" as const },
      { id: "a2", role: "ASSISTANT" as const },
      { id: "u3", role: "USER" as const },
      { id: "a3", role: "ASSISTANT" as const },
    ];

    // keepLast=2 => summarize up to the message before the last 2 UA messages.
    const cutoff = selectAutoSummaryCutoffMessageId({
      messages,
      latestSummaryUpToMessageId: null,
      keepLastMessages: 2,
      triggerNewMessages: 3,
    });
    // UA messages are: u1,a1,u2,a2,u3,a3 -> 6 total; cutoff index = 6-2-1=3 -> a2
    expect(cutoff).toBe("a2");
  });

  it("does not select a cutoff when there are not enough new messages since last summary", () => {
    const messages = [
      { id: "u1", role: "USER" as const },
      { id: "a1", role: "ASSISTANT" as const },
      { id: "u2", role: "USER" as const },
      { id: "a2", role: "ASSISTANT" as const },
      { id: "u3", role: "USER" as const },
    ];

    const cutoff = selectAutoSummaryCutoffMessageId({
      messages,
      latestSummaryUpToMessageId: "a2",
      keepLastMessages: 2,
      triggerNewMessages: 3,
    });
    // New messages after a2: only u3 (1) < triggerNewMessages
    expect(cutoff).toBeNull();
  });
});

