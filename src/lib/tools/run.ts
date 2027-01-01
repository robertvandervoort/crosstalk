import type { ChatMessage, EndpointAdapter, StreamChatParams, StreamChatResult } from "@/lib/providers/types";

import type { Tool, ToolCall, ToolRecord } from "./types";

/** After this many rounds of tool use the model has to answer with what it has. */
const MAX_ROUNDS = 4;
/**
 * The last request of a reply that used up its tools. What the tools said goes in as plain text:
 * with the calls still in view the model can ask for yet another one and never answer.
 */
function lastRequest(messages: ChatMessage[], used: ToolRecord[], said: string): ChatMessage[] {
  const lines = used.map((u) => `${u.name} ${JSON.stringify(u.arguments)}: ${u.result}`);
  const results = [...new Set(lines)].join("\n\n");
  const note =
    `[You looked things up for this reply. This is what you got:\n\n${results}\n\n` +
    (said ? `You have already said: ${said}\n\n` : "") +
    "You cannot look up anything else. Answer now with this and with what you already know.]";
  return [...messages, { role: "user", content: note }];
}
const MAX_CALLS_PER_ROUND = 8;

export type ToolEvent = { id: string; name: string; arguments: Record<string, unknown> } & (
  | { status: "running" }
  | { status: "done" | "failed"; result: string }
);

export function cutText(text: string, maxChars: number): string {
  return text.length <= maxChars ? text : `${text.slice(0, maxChars)}\n[cut off here: the rest is too long]`;
}

async function runCall(
  call: ToolCall,
  tools: Tool[],
  maxChars: number,
  signal?: AbortSignal,
): Promise<ToolRecord> {
  const record = { name: call.name, arguments: call.arguments };
  const tool = tools.find((t) => t.name === call.name);
  if (!tool) {
    const names = tools.map((t) => t.name).join(", ");
    return { ...record, ok: false, result: `There is no tool called ${call.name}. Available: ${names}.` };
  }
  try {
    return { ...record, ok: true, result: cutText(await tool.run(call.arguments, signal), maxChars) };
  } catch (err) {
    const message = err instanceof Error ? err.message : "unknown error";
    return { ...record, ok: false, result: cutText(`The tool failed: ${message}`, maxChars) };
  }
}

function addUsage(a: StreamChatResult["usage"], b: StreamChatResult["usage"]): StreamChatResult["usage"] {
  if (!a || !b) return a ?? b;
  const add = (x?: number, y?: number) => (x === undefined && y === undefined ? undefined : (x ?? 0) + (y ?? 0));
  return {
    inputTokens: add(a.inputTokens, b.inputTokens),
    outputTokens: add(a.outputTokens, b.outputTokens),
    totalTokens: add(a.totalTokens, b.totalTokens),
  };
}

/** Streams a reply like `adapter.streamChat`, running the tools the model asks for along the way. */
export async function* streamChatWithTools(
  adapter: EndpointAdapter,
  params: Omit<StreamChatParams, "tools" | "toolChoice"> & {
    tools: Tool[];
    /** Longest tool result to hand to the model. */
    maxResultChars: number;
    onTool?: (event: ToolEvent) => void;
    /** Filled with the tools that were used. */
    used?: ToolRecord[];
  },
): AsyncGenerator<string, StreamChatResult, void> {
  const { tools, maxResultChars, onTool, used, ...chat } = params;
  if (!tools.length) return yield* adapter.streamChat(chat);

  const definitions = tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema }));
  const messages: ChatMessage[] = chat.messages.slice();
  let usage: StreamChatResult["usage"];
  let said = "";
  let outOfTools = false;
  const records: ToolRecord[] = [];
  const asked = new Set<string>();
  const keyOf = (c: ToolCall) => `${c.name} ${JSON.stringify(c.arguments)}`;

  for (let round = 0; ; round++) {
    const stream = adapter.streamChat({
      ...chat,
      messages: outOfTools ? lastRequest(chat.messages, records, said) : messages,
      tools: definitions,
      toolChoice: outOfTools ? "none" : "auto",
    });
    let text = "";
    let result: StreamChatResult;
    while (true) {
      const next = await stream.next();
      if (next.done) {
        result = next.value;
        break;
      }
      if (!text && said && next.value.trim()) yield "\n\n";
      text += next.value;
      yield next.value;
    }
    said = `${said}\n\n${text.trim()}`.trim();
    usage = addUsage(usage, result.usage);

    const calls = (result.toolCalls ?? []).slice(0, MAX_CALLS_PER_ROUND);
    if (!calls.length || outOfTools || chat.signal?.aborted) {
      if (outOfTools && !said && !chat.signal?.aborted)
        throw new Error("The model kept asking for tools and gave no answer.");
      return { ...result, usage };
    }

    const turn = calls.map((c, i) => ({ ...c, id: `r${round}_${i}_${c.id}` }));
    messages.push({ role: "assistant", content: text.trim(), toolCalls: turn });
    // Asking for the same thing again means the model is going in circles.
    const repeats = turn.every((c) => asked.has(keyOf(c)));
    for (const call of turn) {
      asked.add(keyOf(call));
      const shown = { id: call.id, name: call.name, arguments: call.arguments };
      onTool?.({ ...shown, status: "running" });
      const record = await runCall(call, tools, maxResultChars, chat.signal);
      if (chat.signal?.aborted) return { ...result, usage };
      onTool?.({ ...shown, status: record.ok ? "done" : "failed", result: record.result });
      records.push(record);
      used?.push(record);
      messages.push({ role: "tool", toolCallId: call.id, content: record.result });
    }
    outOfTools = repeats || round + 1 >= MAX_ROUNDS;
  }
}
