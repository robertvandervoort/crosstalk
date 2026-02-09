import { parseSSE } from "./sse";

function streamFromString(input: string): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(input));
      controller.close();
    },
  });
}

describe("parseSSE", () => {
  it("parses event + data frames", async () => {
    const frames =
      "event: foo\n" +
      'data: {"a":1}\n' +
      "\n" +
      "event: bar\n" +
      "data: hello\n" +
      "\n";

    const out: Array<{ event?: string; data: string }> = [];
    for await (const m of parseSSE(streamFromString(frames))) out.push(m);

    expect(out).toEqual([
      { event: "foo", data: '{"a":1}' },
      { event: "bar", data: "hello" },
    ]);
  });

  it("handles CRLF separators", async () => {
    const frames =
      "event: foo\r\n" +
      'data: {"a":1}\r\n' +
      "\r\n" +
      "event: bar\r\n" +
      "data: hello\r\n" +
      "\r\n";

    const out: Array<{ event?: string; data: string }> = [];
    for await (const m of parseSSE(streamFromString(frames))) out.push(m);

    expect(out).toEqual([
      { event: "foo", data: '{"a":1}' },
      { event: "bar", data: "hello" },
    ]);
  });
});


