import { buildMcpToolsSystemPrompt, extractMcpToolCall, formatMcpCallResultContent, redactForDisplay } from "./toolCalling";

describe("mcp toolCalling", () => {
  it("extracts an MCP tool call from the final JSON line", () => {
    const output = [
      "Some assistant text",
      '{"crosstalk_tool":"mcp_call","serverId":"srv1","toolName":"search","arguments":{"q":"hello"}}',
    ].join("\n");

    const res = extractMcpToolCall(output);
    expect(res.cleaned).toBe("Some assistant text");
    expect(res.toolCall).toEqual({
      serverId: "srv1",
      toolName: "search",
      arguments: { q: "hello" },
    });
  });

  it("extracts an MCP tool call when the entire output is a multi-line JSON object", () => {
    const output = [
      "{",
      '  "crosstalk_tool": "mcp_call",',
      '  "serverId": "srv1",',
      '  "toolName": "search",',
      '  "arguments": {',
      '    "q": "hello"',
      "  }",
      "}",
    ].join("\n");

    const res = extractMcpToolCall(output);
    expect(res.cleaned).toBe("");
    expect(res.toolCall).toEqual({
      serverId: "srv1",
      toolName: "search",
      arguments: { q: "hello" },
    });
  });

  it("extracts an MCP tool call when wrapped in a fenced JSON block", () => {
    const output = [
      "```json",
      '{ "crosstalk_tool": "mcp_call", "serverId": "srv1", "toolName": "search", "arguments": { "q": "hello" } }',
      "```",
    ].join("\n");

    const res = extractMcpToolCall(output);
    expect(res.cleaned).toBe("");
    expect(res.toolCall?.toolName).toBe("search");
  });

  it("ignores non-tool JSON or non-JSON endings", () => {
    expect(extractMcpToolCall("hi\nnot json").toolCall).toBeNull();
    expect(extractMcpToolCall('hi\n{"crosstalk_tool":"stop_autopilot"}').toolCall).toBeNull();
  });

  it("normalizes non-object arguments to {}", () => {
    const output =
      'x\n{"crosstalk_tool":"mcp_call","serverId":"s","toolName":"t","arguments":"nope"}';
    const res = extractMcpToolCall(output);
    expect(res.toolCall?.arguments).toEqual({});
  });

  it("redacts obvious secret-like keys for display", () => {
    const input = { token: "abc", nested: { apiKey: "def", ok: 1 } };
    expect(redactForDisplay(input)).toEqual({
      token: "[REDACTED]",
      nested: { apiKey: "[REDACTED]", ok: 1 },
    });
  });

  it("formats MCP tool call results with text content", () => {
    const result = {
      content: [
        { type: "text", text: "Line 1" },
        { type: "text", text: "Line 2" },
      ],
    };
    expect(formatMcpCallResultContent(result, 10_000)).toBe("Line 1\n\nLine 2");
  });

  it("builds a tool system prompt listing allowed servers/tools", () => {
    const prompt = buildMcpToolsSystemPrompt({
      allowed: [
        {
          serverId: "srv1",
          serverName: "Test Server",
          transport: "HTTP",
          locationLabel: "https://example.com/mcp",
          tools: [{ name: "search", description: "Find things" }],
        },
      ],
    });
    expect(prompt).toContain("srv1");
    expect(prompt).toContain("Test Server");
    expect(prompt).toContain("search");
  });
});

