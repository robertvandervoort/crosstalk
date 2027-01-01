import { estimateTokensForMessages } from "@/lib/llm/context";
import type { ChatMessage, EndpointAdapter, StreamChatParams } from "@/lib/providers/types";

import { clockTools } from "./clock";
import { createInlineCallReader } from "./inlineCalls";
import { sayDate, sayTime } from "./sayClock";
import { estimateToolTokens, streamChatWithTools, type ToolEvent } from "./run";
import type { Tool, ToolCall, ToolRecord } from "./types";

describe("time and date tools", () => {
  const [time, date] = clockTools("America/Chicago", () => new Date("2027-01-01T19:37:00Z"));

  it("answer for the user's zone unless another is asked for", async () => {
    expect((await time!.run({})).replace(/\s/g, " ")).toBe("Friday 1:37 PM (America/Chicago). In words: one thirty-seven in the afternoon on Friday.");
    expect((await time!.run({ timezone: "Asia/Tokyo" })).replace(/\s/g, " ")).toBe("Saturday 4:37 AM (Asia/Tokyo). In words: four thirty-seven in the morning on Saturday.");
    expect(await date!.run({})).toBe(
      "Friday, January 1, 2027 (America/Chicago). In words: Friday, January first, twenty twenty-seven.",
    );
    expect(await date!.run({ timezone: "Asia/Tokyo" })).toBe(
      "Saturday, January 2, 2027 (Asia/Tokyo). In words: Saturday, January second, twenty twenty-seven.",
    );
  });

  it("put the time into words", () => {
    const say = (time: string) => sayTime(new Date(`2027-01-01T${time}:00Z`), "UTC").replace(" on Friday", "");
    expect(["00:00", "00:20", "09:05", "12:00", "12:01", "15:00", "18:30", "23:59"].map(say)).toEqual([
      "midnight", "twelve twenty in the morning", "nine oh five in the morning", "noon", "twelve oh one in the afternoon",
      "three o'clock in the afternoon", "six thirty in the evening", "eleven fifty-nine at night",
    ]);
  });

  it("put the date into words", () => {
    const say = (date: string) => sayDate(new Date(`${date}T12:00:00Z`), "UTC").replace(/^\w+, /, "");
    expect(["2027-03-05", "2026-02-12", "2000-08-20", "2009-10-31", "1905-07-22", "1900-04-09"].map(say)).toEqual([
      "March fifth, twenty twenty-seven", "February twelfth, twenty twenty-six", "August twentieth, two thousand",
      "October thirty-first, two thousand nine", "July twenty-second, nineteen oh five", "April ninth, nineteen hundred",
    ]);
  });

  it("say so when the zone does not exist", async () => {
    await expect(time!.run({ timezone: "Mars/Base" })).rejects.toThrow(/Mars\/Base/);
  });
});

describe("tool calls written into the text", () => {
  const read = (text: string, size: number) => {
    const reader = createInlineCallReader();
    let words = "";
    for (let i = 0; i < text.length; i += size) words += reader.push(text.slice(i, i + size));
    return { words: words + reader.finish(), calls: reader.calls };
  };
  const call = (name: string, args = "{}") => `<tool_call>\n{"name": "${name}", "arguments": ${args}}\n</tool_call>`;

  it("are found however the text is cut up", () => {
    const text = `One sec.${call("a", '{"x": "</b>"}')}\n${call("b")}`;
    for (let size = 1; size <= text.length; size++) {
      const { words, calls } = read(text, size);
      expect(words.trim()).toBe("One sec.");
      expect(calls.map((c) => [c.name, c.arguments])).toEqual([["a", { x: "</b>" }], ["b", {}]]);
    }
  });

  it("leave other text with angle brackets alone", () => {
    for (const text of ["a < b and <tool> or <tool_cal", "plain"])
      for (let size = 1; size <= text.length; size++) expect(read(text, size)).toEqual({ words: text, calls: [] });
  });

  it("are reported as unreadable when they are broken or cut off", () => {
    for (const text of ["<tool_call>{oops</tool_call>", '<tool_call>{"name": "a"'])
      expect(read(text, 5).calls.map((c) => c.name)).toEqual(["unreadable_request"]);
  });
});

describe("a reply with tools", () => {
  /** A model that gives one scripted answer per request. */
  function scripted(rounds: { text?: string; calls?: ToolCall[] }[]) {
    const requests: StreamChatParams[] = [];
    const adapter: EndpointAdapter = {
      listModels: async () => [],
      async *streamChat(params) {
        requests.push({ ...params, messages: params.messages.slice() });
        const round = rounds[Math.min(requests.length, rounds.length) - 1]!;
        if (round.text) yield round.text;
        return { toolCalls: round.calls, usage: { inputTokens: 10, outputTokens: 1 } };
      },
    };
    return { adapter, requests };
  }
  const ask = (name: string): ToolCall => ({ id: "x", name, arguments: { q: 1 } });
  const tool = (run: Tool["run"]): Tool => ({ name: "look", description: "", inputSchema: {}, run });

  async function reply(adapter: EndpointAdapter, tools: Tool[], contextWindowTokens: number | null = null, more: Partial<Pick<StreamChatParams, "messages" | "maxTokens">> = {}) {
    const used: ToolRecord[] = [];
    const events: ToolEvent[] = [];
    const stream = streamChatWithTools(adapter, {
      model: "m",
      messages: [{ role: "user", content: "hi" }],
      tools,
      contextWindowTokens,
      ...more,
      used,
      onTool: (e) => events.push(e),
    });
    let text = "";
    while (true) {
      const next = await stream.next();
      if (next.done) return { text, result: next.value, used, events };
      text += next.value;
    }
  }

  it("gives the result to the model and streams the answer", async () => {
    const { adapter, requests } = scripted([{ text: "Let me see.", calls: [ask("look")] }, { text: "It is blue." }]);
    const { text, result, used, events } = await reply(adapter, [tool(async (a) => `blue ${a.q}`)]);
    expect(text).toBe("Let me see.\n\nIt is blue.");
    expect(result.usage).toMatchObject({ inputTokens: 20, outputTokens: 2 });
    expect(used).toEqual([{ name: "look", arguments: { q: 1 }, result: "blue 1", ok: true }]);
    expect(events.map((e) => e.status)).toEqual(["running", "done"]);
    const [, request, answer] = requests[1]!.messages as ChatMessage[];
    expect(request).toMatchObject({ role: "assistant", toolCalls: [{ name: "look" }] });
    expect(answer).toMatchObject({ role: "tool", content: "blue 1" });
    expect((answer as { toolCallId: string }).toolCallId).toBe((request as { toolCalls: ToolCall[] }).toolCalls[0]!.id);
  });

  it("tells the model about failures and unknown tools, and cuts long results", async () => {
    const fail = tool(async () => {
      throw new Error("server is down");
    });
    expect((await reply(scripted([{ calls: [ask("look")] }, { text: "ok" }]).adapter, [fail])).used[0]).toMatchObject({
      ok: false,
      result: "The tool failed: server is down",
    });
    expect((await reply(scripted([{ calls: [ask("nope")] }, { text: "ok" }]).adapter, [fail])).used[0]!.result).toContain(
      "Available: look",
    );
    const long = await reply(scripted([{ calls: [ask("look")] }, { text: "ok" }]).adapter, [tool(async () => "z ".repeat(9000))]);
    expect(long.used[0]!.result).toMatch(/^(z ){6000}\n\[cut off/);
  });

  const sizeOf = (r: StreamChatParams) =>
    estimateTokensForMessages(r.messages).totalTokens + estimateToolTokens(r.tools ?? []) + (r.maxTokens ?? 0);
  const big = JSON.stringify(Array.from({ length: 200 }, (_, i) => ({ id: `a1b2-${i}`, at: "2026-10-04T12:30", text: "sage green" })));

  it("keeps every request inside the context, however much the tools return", async () => {
    const { adapter, requests } = scripted([1, 2, 3, 4].map((n) => ({ calls: [1, 2, 3].map((c) => ({ ...ask("look"), arguments: { n, c } })) })).concat([{ text: "ok" } as never]));
    const history: ChatMessage[] = [
      { role: "system", content: "You are Marlow." },
      ...Array.from({ length: 60 }, (_, i): ChatMessage => ({ role: i % 2 ? "assistant" : "user", content: `message ${i} ` + "about the harbour ".repeat(20) })),
      { role: "user", content: "What colour did I choose?" },
      { role: "user", content: "It is now your turn." },
    ];
    const { text, used } = await reply(adapter, [tool(async () => big)], 8192, { messages: history, maxTokens: 2048 });
    expect(text).toBe("ok");
    expect(used).toHaveLength(12);
    expect(requests).toHaveLength(5);
    for (const r of requests) {
      expect(sizeOf(r)).toBeLessThanOrEqual(8192);
      expect(r.maxTokens).toBeGreaterThanOrEqual(1024);
      const texts = r.messages.map((m) => m.content);
      expect(texts[0]).toBe("You are Marlow.");
      expect(texts).toContain("What colour did I choose?");
      expect(texts).toContain("It is now your turn.");
    }
    // A short result is left whole, and the long ones say that they were cut.
    expect(requests[1]!.messages.filter((m) => m.role === "tool").every((m) => m.content.includes("cut off here"))).toBe(true);
  });

  it("makes the reply shorter before it cuts the question when tools take most of the context", async () => {
    const { adapter, requests } = scripted([{ text: "ok" }]);
    const wordy = { ...tool(async () => ""), description: "word ".repeat(2000) };
    const messages: ChatMessage[] = [
      { role: "user", content: "about the harbour ".repeat(8) },
      { role: "user", content: "It is now your turn." },
    ];
    await reply(adapter, [wordy], 3000, { messages, maxTokens: 750 });
    expect(requests[0]!.messages).toEqual(messages);
    expect(requests[0]!.maxTokens).toBe(375);
    await expect(reply(adapter, [wordy], 2500, { messages, maxTokens: 750 })).rejects.toThrow("switch off tools");
  });

  it("tries again with less when the server says that it is too long", async () => {
    const { adapter, requests } = scripted([{ calls: [ask("look")] }, { text: "ok" }]);
    const send = adapter.streamChat;
    adapter.streamChat = async function* (params) {
      if (sizeOf(params) > 3000) throw new Error("Chat request failed (400): This model's maximum context length is 3000 tokens. However, your prompt contains at least 3001 input tokens");
      return yield* send(params);
    };
    for (const context of [8192, null]) {
      requests.length = 0;
      expect((await reply(adapter, [tool(async () => big)], context, { maxTokens: 1000 })).text).toBe("ok");
      expect(requests).toHaveLength(2);
    }
  });

  it("passes other errors on, and explains when the instructions alone are too long", async () => {
    const { adapter } = scripted([{ text: "ok" }]);
    await expect(reply(adapter, [], 2048, { messages: [{ role: "system", content: "word ".repeat(3000) }, { role: "user", content: "hi" }] })).rejects.toThrow("no room left");
    let asked = 0;
    adapter.streamChat = async function* () {
      asked++;
      throw new Error("Chat request failed (401): no key");
    };
    await expect(reply(adapter, [], 2048)).rejects.toThrow("no key");
    expect(asked).toBe(1);
  });

  it("makes the model answer when it repeats itself or keeps going", async () => {
    const choices = (requests: StreamChatParams[]) => requests.map((r) => r.toolChoice);

    const same = scripted([{ calls: [ask("look")] }, { calls: [ask("look")] }, { text: "Fine." }]);
    expect((await reply(same.adapter, [tool(async () => "again")])).text).toBe("Fine.");
    expect(choices(same.requests)).toEqual(["auto", "auto", "none"]);
    // The last request holds what the tools said as plain text, once, and no tool calls.
    const messages = same.requests.at(-1)!.messages;
    expect(messages.map((m) => m.role)).toEqual(["user", "user"]);
    expect(messages[1]!.content.match(/again/g)).toHaveLength(1);

    const other = scripted([1, 2, 3, 4, 5, 6].map((q) => ({ calls: [{ ...ask("look"), arguments: { q } }] })));
    await expect(reply(other.adapter, [tool(async () => "more")])).rejects.toThrow(/gave no answer/);
    expect(choices(other.requests)).toEqual(["auto", "auto", "auto", "auto", "none"]);
  });
});
