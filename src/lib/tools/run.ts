import { MIN_RESPONSE_TOKENS } from "@/lib/llm/limits";
import {
  cutAllToTokens,
  estimateTokensForMessages,
  estimateTokensForText,
  trimMessagesToContextWindow,
} from "@/lib/llm/context";
import type { ChatMessage, EndpointAdapter, StreamChatParams, StreamChatResult } from "@/lib/providers/types";

import type { Tool, ToolCall, ToolDefinition, ToolRecord } from "./types";

/** After this many rounds of tool use the model has to answer with what it has. */
const MAX_ROUNDS = 4;
const MAX_CALLS_PER_ROUND = 8;
/** Longest tool result that is kept. What the model gets to see can be shorter. */
const MAX_RESULT_CHARS = 12_000;
/** How often a request is made shorter when the server says that it is too long. */
const MAX_RETRIES = 3;
/** Of the newest messages at least this much has to fit, or the whole of them if they are shorter. */
const MIN_CHAT_TOKENS = 256;

/** One request of the model for tools, with what came back. */
type Step = { text: string; calls: ToolCall[]; records: ToolRecord[] };

function stepMessages(steps: Step[], results: string[]): ChatMessage[] {
  let next = 0;
  return steps.flatMap((s): ChatMessage[] => [
    { role: "assistant", content: s.text, toolCalls: s.calls },
    ...s.calls.map((c): ChatMessage => ({ role: "tool", toolCallId: c.id, content: results[next++] ?? "" })),
  ]);
}

/**
 * The end of the last request of a reply that used up its tools. What the tools said goes in as
 * plain text: with the calls still in view the model can ask for yet another one and never answer.
 */
function lastMessage(steps: Step[], shown: string[], said: string): ChatMessage {
  const used = steps.flatMap((s) => s.records);
  const lines = used.map((u, i) => `${u.name} ${JSON.stringify(u.arguments)}: ${shown[i]}`);
  const results = [...new Set(lines)].join("\n\n");
  const note =
    `[You looked things up for this reply. This is what you got:\n\n${results}\n\n` +
    (said ? `You have already said: ${said}\n\n` : "") +
    "You cannot look up anything else. Answer now with this and with what you already know.]";
  return { role: "user", content: note };
}

/** Room in the context window that the tool descriptions take. */
export function estimateToolTokens(tools: ToolDefinition[]): number {
  if (!tools.length) return 0;
  const described = tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema }));
  return estimateTokensForText(JSON.stringify(described)) + 150;
}

type FittedRequest = {
  messages: ChatMessage[];
  maxTokens: number | undefined;
  estimatedInputTokens: number;
  wasTrimmed: boolean;
  /** Set when the instructions and the tools leave no room for the chat: what to do about it. */
  problem?: string;
};

/**
 * Makes one request fit the context window. Tool results are shortened and older messages are left
 * out. The results get at least half of the free room, and all that the older messages do not need.
 */
function fitRequest(params: {
  history: ChatMessage[];
  results: string[];
  /** The messages after the history, with the results as the model gets to see them. */
  turn: (results: string[]) => ChatMessage[];
  toolTokens: number;
  context: number | null;
  maxTokens: number | undefined;
}): FittedRequest {
  const { history, results, turn, toolTokens, context } = params;
  const size = (messages: ChatMessage[]) => estimateTokensForMessages(messages).totalTokens;
  if (!context) {
    const messages = [...history, ...turn(results)];
    return { messages, maxTokens: params.maxTokens, estimatedInputTokens: size(messages), wasTrimmed: false };
  }

  const system = history.filter((m) => m.role === "system");
  const essential = size([...system, ...history.filter((m) => m.role !== "system").slice(-2)]);
  const freeWith = (reply: number) =>
    context - reply - 64 - toolTokens - essential - size(turn(results.map(() => "")));

  let maxTokens = params.maxTokens ?? Math.floor(context / 4);
  // When it gets tight, a shorter reply is better than one that knows nothing of the chat.
  if (freeWith(maxTokens) < context / 4)
    maxTokens = Math.min(maxTokens, Math.max(MIN_RESPONSE_TOKENS, Math.floor(context / 8)));

  const prompt = size(system);
  const forChat = context - maxTokens - 64 - toolTokens - prompt;
  const problem =
    forChat < Math.min(essential - prompt, MIN_CHAT_TOKENS)
      ? `There is no room left for the chat. This character has ${context} tokens of context, and of those its ` +
        `instructions need about ${prompt} and its tools about ${toolTokens}. Raise its context limit if the ` +
        "model allows more, switch off tools it does not need, or shorten its instructions."
      : undefined;

  const free = Math.max(0, freeWith(maxTokens));
  const older = Math.max(0, size(history) - essential);
  const added = turn(cutAllToTokens(results, Math.max(Math.floor(free / 2), free - older)));
  const { messages, wasTrimmed } = trimMessagesToContextWindow({
    messages: history,
    contextWindowTokens: context,
    reserveForResponseTokens: maxTokens + toolTokens + (added.length ? size(added) : 0),
  });
  const all = [...messages, ...added];
  return { messages: all, maxTokens, estimatedInputTokens: size(all), wasTrimmed, problem };
}

/** The first request of a reply, as `streamChatWithTools` will send it. For logs and for the user. */
export function firstRequest(params: {
  messages: ChatMessage[];
  tools: ToolDefinition[];
  contextWindowTokens: number | null;
  maxTokens: number | undefined;
}): FittedRequest {
  return fitRequest({
    history: params.messages,
    results: [],
    turn: () => [],
    toolTokens: estimateToolTokens(params.tools),
    context: params.contextWindowTokens,
    maxTokens: params.maxTokens,
  });
}

const TOO_LONG =
  /maximum context length|max_model_len|context_length_exceeded|prompt is too long|exceeds? the (available )?context/i;
const SERVER_LIMIT = /maximum context length is (\d+)|max_model_len=(\d+)|context size \((\d+)|> (\d+) maximum/i;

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
  signal?: AbortSignal,
): Promise<ToolRecord> {
  const record = { name: call.name, arguments: call.arguments };
  const tool = tools.find((t) => t.name === call.name);
  if (!tool) {
    const names = tools.map((t) => t.name).join(", ");
    return { ...record, ok: false, result: `There is no tool called ${call.name}. Available: ${names}.` };
  }
  try {
    return { ...record, ok: true, result: cutText(await tool.run(call.arguments, signal), MAX_RESULT_CHARS) };
  } catch (err) {
    const message = err instanceof Error ? err.message : "unknown error";
    return { ...record, ok: false, result: cutText(`The tool failed: ${message}`, MAX_RESULT_CHARS) };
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
    /** The model's context, or null when it is not known. Every request is made to fit. */
    contextWindowTokens: number | null;
    onTool?: (event: ToolEvent) => void;
    /** Filled with the tools that were used. */
    used?: ToolRecord[];
  },
): AsyncGenerator<string, StreamChatResult, void> {
  const { tools, contextWindowTokens, onTool, used, ...chat } = params;
  const definitions = tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema }));
  const toolTokens = estimateToolTokens(definitions);
  const steps: Step[] = [];
  let context = contextWindowTokens;
  let retries = 0;
  let usage: StreamChatResult["usage"];
  let said = "";
  let outOfTools = false;
  const asked = new Set<string>();
  const keyOf = (c: ToolCall) => `${c.name} ${JSON.stringify(c.arguments)}`;

  for (let round = 0; ; round++) {
    const { messages, maxTokens, problem } = fitRequest({
      history: chat.messages,
      results: steps.flatMap((s) => s.records.map((r) => r.result)),
      turn: (shown) => (outOfTools ? [lastMessage(steps, shown, said)] : stepMessages(steps, shown)),
      toolTokens,
      context,
      maxTokens: chat.maxTokens,
    });
    if (problem) throw new Error(problem);
    const stream = adapter.streamChat({
      ...chat,
      messages,
      maxTokens,
      tools: definitions,
      toolChoice: outOfTools ? "none" : "auto",
    });
    let text = "";
    let result: StreamChatResult | null = null;
    while (true) {
      let next;
      try {
        next = await stream.next();
      } catch (err) {
        const message = err instanceof Error ? err.message : "";
        if (text || !TOO_LONG.test(message) || retries >= MAX_RETRIES) throw err;
        // The server counts more tokens than were guessed here, or has a shorter context than it
        // had when it was connected. Its own number is used when it gives one.
        retries++;
        const limit = Number(SERVER_LIMIT.exec(message)?.slice(1).find(Boolean));
        const guessed = context ?? estimateTokensForMessages(messages).totalTokens + toolTokens;
        context = Math.floor(Math.min(guessed, limit || guessed) * 0.8);
        break;
      }
      if (next.done) {
        result = next.value;
        break;
      }
      if (!text && said && next.value.trim()) yield "\n\n";
      text += next.value;
      yield next.value;
    }
    if (!result) {
      round--;
      continue;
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
    const records: ToolRecord[] = [];
    // Asking for the same thing again means the model is going in circles.
    const repeats = turn.every((c) => asked.has(keyOf(c)));
    for (const call of turn) {
      asked.add(keyOf(call));
      const shown = { id: call.id, name: call.name, arguments: call.arguments };
      onTool?.({ ...shown, status: "running" });
      const record = await runCall(call, tools, chat.signal);
      if (chat.signal?.aborted) return { ...result, usage };
      onTool?.({ ...shown, status: record.ok ? "done" : "failed", result: record.result });
      records.push(record);
      used?.push(record);
    }
    steps.push({ text: text.trim(), calls: turn, records });
    outOfTools = repeats || round + 1 >= MAX_ROUNDS;
  }
}
