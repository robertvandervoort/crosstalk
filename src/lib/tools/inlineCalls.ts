import type { ToolCall } from "./types";

const OPEN = "<tool_call>";
const CLOSE = "</tool_call>";

function parseCall(text: string, id: string): ToolCall {
  try {
    const call = JSON.parse(text) as { name?: unknown; arguments?: unknown };
    const args = typeof call.arguments === "string" ? JSON.parse(call.arguments) : call.arguments;
    if (typeof call.name === "string" && call.name)
      return { id, name: call.name, arguments: args && typeof args === "object" ? args : {} };
  } catch {
    // Reported below, so the model can try again.
  }
  return { id, name: "unreadable_request", arguments: {} };
}

/**
 * Takes tool calls out of streamed text. Qwen models write them as
 * `<tool_call>{"name": ..., "arguments": {...}}</tool_call>`, and a server without a
 * tool-call parser passes that through as ordinary words.
 */
export function createInlineCallReader() {
  const calls: ToolCall[] = [];
  let pending = "";
  let inside = false;

  const close = (text: string) => {
    calls.push(parseCall(text.trim(), `call_${calls.length}`));
    inside = false;
  };

  return {
    calls,
    /** True from the first `<tool_call>` on. */
    get found() {
      return inside || calls.length > 0;
    },
    /** True when calls were read and none is still arriving. */
    get complete() {
      return !inside && calls.length > 0;
    },
    /** Returns the words in `delta` that are not part of a call. */
    push(delta: string): string {
      pending += delta;
      let words = "";
      while (true) {
        const tag = inside ? CLOSE : OPEN;
        const at = pending.indexOf(tag);
        if (at < 0) break;
        const before = pending.slice(0, at);
        pending = pending.slice(at + tag.length);
        if (inside) close(before);
        else {
          words += before;
          inside = true;
        }
      }
      if (inside) return words;
      // The end of the text may be the start of a tag that is still arriving.
      let keep = Math.min(OPEN.length - 1, pending.length);
      while (keep > 0 && !OPEN.startsWith(pending.slice(-keep))) keep--;
      words += pending.slice(0, pending.length - keep);
      pending = pending.slice(pending.length - keep);
      return words;
    },
    /** Call once at the end. Returns words that were held back. */
    finish(): string {
      const rest = pending;
      pending = "";
      if (!inside) return rest;
      close(rest);
      return "";
    },
  };
}
