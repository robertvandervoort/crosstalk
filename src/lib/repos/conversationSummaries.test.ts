import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => {
  return {
    prisma: {
      conversationSummary: {
        create: vi.fn(),
        findFirst: vi.fn(),
        findMany: vi.fn(),
      },
      message: {
        findFirst: vi.fn(),
      },
    },
  };
});

import { prisma } from "@/lib/db";
import { createConversationSummaryIfMissing } from "./conversationSummaries";

describe("conversationSummaries repo", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("returns existing summary on unique constraint race (P2002)", async () => {
    const createMock = vi.mocked((prisma as any).conversationSummary.create);
    const findFirstMock = vi.mocked((prisma as any).conversationSummary.findFirst);

    createMock.mockRejectedValueOnce({ code: "P2002" });
    findFirstMock.mockResolvedValueOnce({
      id: "s1",
      conversationId: "c1",
      upToMessageId: "m9",
      trigger: "MANUAL",
      content: "hello",
      createdAt: new Date("2026-02-09T00:00:00.000Z"),
      systemEndpointId: null,
      systemModel: null,
    });

    const res = await createConversationSummaryIfMissing({
      conversationId: "c1",
      upToMessageId: "m9",
      trigger: "MANUAL" as any,
      content: "new",
    });

    expect(res.id).toBe("s1");
    expect(res.content).toBe("hello");
    expect(findFirstMock).toHaveBeenCalledTimes(1);
  });
});

