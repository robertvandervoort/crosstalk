export type SSEMessage = {
  event?: string;
  data: string;
};

export async function* parseSSE(
  body: ReadableStream<Uint8Array>,
): AsyncGenerator<SSEMessage, void, void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();

  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    // Normalize CRLF / CR to LF so we can split frames reliably.
    buffer = buffer.replace(/\r\n/g, "\n").replace(/\r/g, "\n");

    // SSE frames are separated by a blank line.
    const parts = buffer.split("\n\n");
    buffer = parts.pop() ?? "";

    for (const frame of parts) {
      const lines = frame.split("\n").filter((l) => l.length > 0);
      if (lines.length === 0) continue;

      let event: string | undefined;
      const dataLines: string[] = [];

      for (const line of lines) {
        if (line.startsWith("event:")) {
          event = line.slice("event:".length).trim();
        } else if (line.startsWith("data:")) {
          dataLines.push(line.slice("data:".length).trimStart());
        }
      }

      if (dataLines.length === 0) continue;

      yield {
        event,
        data: dataLines.join("\n"),
      };
    }
  }

  // Flush remaining buffer if it contains a final frame without trailing blank line.
  const tail = buffer.trim();
  if (tail) {
    const normalized = tail.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
    const lines = normalized.split("\n").filter((l) => l.length > 0);
    let event: string | undefined;
    const dataLines: string[] = [];
    for (const line of lines) {
      if (line.startsWith("event:")) event = line.slice("event:".length).trim();
      if (line.startsWith("data:"))
        dataLines.push(line.slice("data:".length).trimStart());
    }
    if (dataLines.length) {
      yield { event, data: dataLines.join("\n") };
    }
  }
}


