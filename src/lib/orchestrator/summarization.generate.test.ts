import type { StreamChatParams, StreamChatResult } from "@/lib/providers/types";

const h = vi.hoisted(() => ({
  streamChat: vi.fn(),
  findMessages: vi.fn(),
  recordLlmMetrics: vi.fn(),
  emitLlmPromptLog: vi.fn(),
  emitLlmResponseLog: vi.fn(),
  spans: [] as Array<{ attributes: Record<string, unknown>; status?: unknown; ended: boolean }>,
}));

vi.mock("@opentelemetry/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@opentelemetry/api")>();
  const tracer = {
    startActiveSpan: (
      _name: string,
      opts: { attributes: Record<string, unknown> },
      fn: (span: unknown) => unknown,
    ) => {
      const rec = {
        attributes: { ...opts.attributes },
        status: undefined as unknown,
        ended: false,
      };
      h.spans.push(rec);
      return fn({
        setAttribute: (k: string, v: unknown) => {
          rec.attributes[k] = v;
        },
        addEvent: () => {},
        recordException: () => {},
        setStatus: (s: unknown) => {
          rec.status = s;
        },
        end: () => {
          rec.ended = true;
        },
      });
    },
  };
  return { ...actual, trace: { getTracer: () => tracer, getSpan: () => undefined } };
});

vi.mock("@/lib/db", () => ({
  prisma: {
    message: {
      findFirst: async () => ({ id: "m-last", createdAt: new Date(0) }),
      findMany: h.findMessages,
    },
    agent: { findMany: async () => [] },
  },
}));

vi.mock("@/lib/providers", () => ({
  createAdapterForEndpoint: () => ({ streamChat: h.streamChat }),
}));

vi.mock("@/lib/repos/appSettings", () => ({
  getSystemEndpointSettings: async () => ({
    endpointId: "ep1",
    selectedModel: "sys-model",
    loadedContextTokens: null,
    maxContextTokens: null,
  }),
  getUserName: async () => "User",
}));

vi.mock("@/lib/repos/modelContext", () => ({ getSystemContext: async () => null }));

vi.mock("@/lib/repos/endpoints", () => ({
  getEndpointForUse: async () => ({
    endpoint: { id: "ep1", name: "System EP", providerType: "OPENAI_COMPATIBLE" },
    apiKey: null,
  }),
}));

vi.mock("@/lib/repos/conversationParticipants", () => ({
  getConversationParticipants: async () => ({ active: [] }),
}));

vi.mock("@/lib/repos/conversationSummaries", () => ({
  getConversationSummaryByUpToMessageId: async () => null,
  getLatestConversationSummary: async () => null,
}));

vi.mock("@/lib/observability/llm", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/observability/llm")>()),
  recordLlmMetrics: h.recordLlmMetrics,
  emitLlmPromptLog: h.emitLlmPromptLog,
  emitLlmResponseLog: h.emitLlmResponseLog,
}));

import { generateConversationSummary, type SummaryDebugEvent } from "./summarization";

function replyWith(text: string) {
  return async function* (): AsyncGenerator<string, StreamChatResult, void> {
    yield text;
    return { usage: { inputTokens: 11, outputTokens: 7, totalTokens: 18 }, finishReason: "stop" };
  };
}

// Emits partial output, then stalls until aborted (like a stuck local model).
async function* stall(params: StreamChatParams): AsyncGenerator<string, StreamChatResult, void> {
  yield "partial";
  await new Promise((_, reject) => {
    params.signal?.addEventListener("abort", () => reject(params.signal?.reason), { once: true });
  });
  return {};
}

function message(id: string, content: string) {
  return { id, role: "USER", content, agentId: null, roundIndex: 0, createdAt: new Date(0) };
}

describe("generateConversationSummary", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.streamChat.mockReset();
    h.spans.length = 0;
    h.findMessages.mockResolvedValue([message("m-last", "hello")]);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("records telemetry for the raw response and returns normalized Markdown", async () => {
    const raw = "| a | b |\n|-------||\n| 1 | 2 |";
    h.streamChat.mockImplementation(replyWith(raw));
    const onReplace = vi.fn();

    const res = await generateConversationSummary({
      conversationId: "c1",
      upToMessageId: "m-last",
      trigger: "MANUAL",
      onReplace,
    });

    expect(res.content).toBe("| a | b |\n|-------|---|\n| 1 | 2 |");
    expect(onReplace).toHaveBeenCalledWith(res.content);
    expect(h.emitLlmPromptLog).toHaveBeenCalledTimes(1);
    expect(h.emitLlmResponseLog.mock.calls[0]![0].responseText).toBe(raw);
    expect(h.recordLlmMetrics.mock.calls[0]![0].totalTokens).toEqual({
      value: 18,
      source: "reported",
    });
    expect(h.spans).toHaveLength(1);
    expect(h.spans[0]!.attributes["gen_ai.usage.total_tokens"]).toBe(18);
    expect(h.spans[0]!.ended).toBe(true);
  });

  it("splits and retries a timed-out chunk, with one span per attempt", async () => {
    vi.useFakeTimers();
    // Two messages that share one chunk, but not one half-size chunk.
    h.findMessages.mockResolvedValue([
      message("m1", "a".repeat(9_000)),
      message("m-last", "b".repeat(9_000)),
    ]);
    h.streamChat
      .mockImplementationOnce(stall)
      .mockImplementationOnce(replyWith("first half"))
      .mockImplementationOnce(replyWith("full summary"));
    const events: SummaryDebugEvent[] = [];

    const run = generateConversationSummary({
      conversationId: "c1",
      upToMessageId: "m-last",
      trigger: "AUTO",
      onDebugEvent: (e) => events.push(e),
    });
    await vi.advanceTimersByTimeAsync(90_000);
    const res = await run;

    expect(res.content).toBe("full summary");
    expect(events.filter((e) => e.event === "chunk_retry_split")).toHaveLength(1);
    expect(h.spans.map((s) => s.attributes["crosstalk.summary.split_depth"])).toEqual([0, 1, 1]);
    expect(h.spans[0]!.attributes["crosstalk.summary.timed_out"]).toBe(true);
    expect(h.spans.every((s) => s.ended)).toBe(true);
    expect(h.recordLlmMetrics).toHaveBeenCalledTimes(2);
  });

  it("rejects without retrying when the caller aborts", async () => {
    h.streamChat.mockImplementation(stall);
    const ac = new AbortController();

    const run = generateConversationSummary({
      conversationId: "c1",
      upToMessageId: "m-last",
      trigger: "MANUAL",
      signal: ac.signal,
      onDelta: () => ac.abort(new Error("stopped by user")),
    });

    await expect(run).rejects.toThrow();
    expect(h.streamChat).toHaveBeenCalledTimes(1);
    expect(h.spans[0]!.attributes["crosstalk.run.stopped"]).toBe(true);
    expect(h.recordLlmMetrics).not.toHaveBeenCalled();
  });
});
