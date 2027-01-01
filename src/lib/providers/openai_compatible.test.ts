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

  const tools = [{ name: "look", description: "d", inputSchema: { type: "object" } }];
  const line = (o: unknown) => `data: ${JSON.stringify(o)}\n\n`;
  const text = (content: string, finish: string | null = null) =>
    line({ modality: "text", choices: [{ delta: { content }, finish_reason: finish }] });
  const sound = line({ modality: "audio", choices: [{ delta: { content: Buffer.from([1, 0]).toString("base64") } }] });

  async function ask(voice?: string) {
    const adapter = createOpenAICompatibleAdapter({ baseUrl: "http://example.test", apiKey: null });
    const heard: unknown[] = [];
    const stream = adapter.streamChat({
      model: "m",
      messages: [
        { role: "assistant", content: "", toolCalls: [{ id: "c1", name: "look", arguments: { a: 1 } }] },
        { role: "tool", toolCallId: "c1", content: "seen" },
      ],
      tools,
      voice,
      onAudio: (a) => heard.push(a),
    });
    let words = "";
    while (true) {
      const next = await stream.next();
      if (next.done) return { words, heard: heard.length, calls: next.value.toolCalls };
      words += next.value;
    }
  }

  it("collects tool calls that arrive in pieces", async () => {
    const part = (fn: object, id?: string) => line({ choices: [{ delta: { tool_calls: [{ index: 0, id, function: fn }] } }] });
    vi.mocked(fetch).mockResolvedValueOnce(
      new Response(
        streamFromString(
          part({ name: "look", arguments: "" }, "c9") +
            part({ arguments: '{"b":' }) +
            part({ arguments: "2}" }) +
            line({ choices: [{ delta: {}, finish_reason: "tool_calls" }] }),
        ),
      ),
    );
    expect((await ask()).calls).toEqual([{ id: "c9", name: "look", arguments: { b: 2 } }]);
    const body = JSON.parse(String(vi.mocked(fetch).mock.calls[0]![1]!.body));
    expect(body.tool_choice).toBe("auto");
    expect(body.tools[0].function).toMatchObject({ name: "look", parameters: { type: "object" } });
    expect(body.messages).toEqual([
      {
        role: "assistant",
        content: "",
        tool_calls: [{ id: "c1", type: "function", function: { name: "look", arguments: '{"a":1}' } }],
      },
      { role: "tool", tool_call_id: "c1", content: "seen" },
    ]);
  });

  it("works with a vLLM server that has no tool-call parser, and never speaks a tool call", async () => {
    const refusal = () =>
      new Response('{"error":{"message":"\\"auto\\" tool choice requires --enable-auto-tool-choice"}}', { status: 400 });
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValueOnce(refusal()).mockResolvedValueOnce(
      new Response(
        streamFromString(text("Hm. <tool") + text('_call>{"name": "look", "arguments": {}}</tool_call>') + text("") + sound + text("late")),
      ),
    );
    expect(await ask("ethan")).toEqual({ words: "", heard: 0, calls: [{ id: "call_0", name: "look", arguments: {} }] });
    expect(fetchMock.mock.calls.map((c) => JSON.parse(String(c[1]!.body)).tool_choice)).toEqual(["auto", "none"]);

    // The server is not asked again once it has refused.
    fetchMock.mockClear();
    fetchMock.mockResolvedValueOnce(
      new Response(streamFromString(text("It is ") + sound + text("blue.", "stop") + sound)),
    );
    expect(await ask("ethan")).toEqual({ words: "It is blue.", heard: 2, calls: [] });
    expect(fetchMock.mock.calls.map((c) => JSON.parse(String(c[1]!.body)).tool_choice)).toEqual(["none"]);
  });
});
