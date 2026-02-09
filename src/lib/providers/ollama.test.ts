import { beforeEach, afterEach, vi } from "vitest";

import { createOllamaAdapter } from "./ollama";

function streamFromString(input: string): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(input));
      controller.close();
    },
  });
}

describe("Ollama adapter", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("lists models", async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ models: [{ name: "llama3" }, { name: "qwen2" }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const adapter = createOllamaAdapter({ baseUrl: "http://example.test", apiKey: null });
    const models = await adapter.listModels();
    expect(models.map((m) => m.id)).toEqual(["llama3", "qwen2"]);
  });

  it("streams jsonl deltas", async () => {
    const fetchMock = vi.mocked(fetch);
    const jsonl =
      '{"message":{"content":"Hi"},"done":false}\n' +
      '{"message":{"content":"!"},"done":false}\n' +
      '{"done":true}\n';

    fetchMock.mockResolvedValueOnce(
      new Response(streamFromString(jsonl), {
        status: 200,
        headers: { "Content-Type": "application/x-ndjson" },
      }),
    );

    const adapter = createOllamaAdapter({ baseUrl: "http://example.test", apiKey: null });
    let out = "";
    for await (const delta of adapter.streamChat({
      model: "llama3",
      messages: [{ role: "user", content: "hi" }],
    })) {
      out += delta;
    }
    expect(out).toBe("Hi!");
  });
});


