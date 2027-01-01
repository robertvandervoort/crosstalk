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

  it("sends the voice, keeps sound out of the text and reads past the end of the words", async () => {
    const fetchMock = vi.mocked(fetch);
    const chunk = (modality: string, content: string, finish: string | null = null) =>
      `data: ${JSON.stringify({ modality, choices: [{ delta: { content }, finish_reason: finish }] })}\n\n`;
    const pcm = (n: number) => Buffer.from([n, 0]).toString("base64");
    fetchMock.mockResolvedValueOnce(
      new Response(
        streamFromString(
          chunk("text", "Hi") +
            chunk("audio", pcm(1)) +
            chunk("text", " there", "stop") +
            chunk("audio", pcm(2), "stop") +
            chunk("audio", pcm(3)) +
            "data: [DONE]\n\n",
        ),
        { status: 200 },
      ),
    );

    const adapter = createOpenAICompatibleAdapter({ baseUrl: "http://example.test", apiKey: null });
    const heard: number[] = [];
    let text = "";
    for await (const delta of adapter.streamChat({
      model: "m",
      messages: [{ role: "user", content: "x" }],
      voice: "aiden",
      onAudio: (a) => heard.push(a.pcm[0]!),
    })) {
      text += delta;
    }

    expect(text).toBe("Hi there");
    expect(heard).toEqual([1, 2, 3]);
    const body = JSON.parse(String(fetchMock.mock.calls[0]![1]!.body));
    expect(body).toMatchObject({ modalities: ["text", "audio"], speaker: "aiden" });
  });

  it("asks for text only when told to, and otherwise leaves modalities out", async () => {
    const fetchMock = vi.mocked(fetch);
    for (const requestTextOnly of [true, false]) {
      fetchMock.mockResolvedValueOnce(new Response(streamFromString("data: [DONE]\n\n")));
      const adapter = createOpenAICompatibleAdapter({
        baseUrl: "http://example.test",
        apiKey: null,
        requestTextOnly,
      });
      for await (const _ of adapter.streamChat({ model: "m", messages: [] })) void _;
      const body = JSON.parse(String(fetchMock.mock.calls.at(-1)![1]!.body));
      expect(body.modalities).toEqual(requestTextOnly ? ["text"] : undefined);
      expect(body.speaker).toBeUndefined();
    }
  });

  it("returns the words of a recording, and nothing when nobody speaks", async () => {
    const fetchMock = vi.mocked(fetch);
    const adapter = createOpenAICompatibleAdapter({ baseUrl: "http://example.test", apiKey: null });
    for (const [reply, expected] of [[" Hello. ", "Hello."], ["[silence]", ""]] as const) {
      fetchMock.mockResolvedValueOnce(
        new Response(JSON.stringify({ choices: [{ message: { content: reply } }] })),
      );
      expect(await adapter.transcribe!({ model: "m", wav: Buffer.from("x") })).toBe(expected);
    }
  });
});
