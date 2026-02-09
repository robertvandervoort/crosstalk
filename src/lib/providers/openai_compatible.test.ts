import { beforeEach, afterEach, vi } from "vitest";

import { createOpenAICompatibleAdapter } from "./openai_compatible";

function streamFromString(input: string): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(input));
      controller.close();
    },
  });
}

describe("OpenAI-compatible adapter", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("lists models", async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ data: [{ id: "m-a" }, { id: "m-b" }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const adapter = createOpenAICompatibleAdapter({
      baseUrl: "http://example.test",
      apiKey: null,
    });

    const models = await adapter.listModels();
    expect(models.map((m) => m.id)).toEqual(["m-a", "m-b"]);
  });

  it("streams deltas from chat completions SSE", async () => {
    const fetchMock = vi.mocked(fetch);

    const sse =
      'data: {"choices":[{"delta":{"content":"Hello"}}]}\n\n' +
      'data: {"choices":[{"delta":{"content":" world"}}]}\n\n' +
      "data: [DONE]\n\n";

    fetchMock.mockResolvedValueOnce(
      new Response(streamFromString(sse), {
        status: 200,
        headers: { "Content-Type": "text/event-stream" },
      }),
    );

    const adapter = createOpenAICompatibleAdapter({
      baseUrl: "http://example.test",
      apiKey: null,
    });

    let out = "";
    for await (const delta of adapter.streamChat({
      model: "m-a",
      messages: [{ role: "user", content: "hi" }],
    })) {
      out += delta;
    }
    expect(out).toBe("Hello world");
  });
});


