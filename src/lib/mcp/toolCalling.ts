export type McpToolCall = {
  serverId: string;
  toolName: string;
  arguments: Record<string, unknown>;
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function extractMcpToolCall(output: string): { cleaned: string; toolCall: McpToolCall | null } {
  const trimmedEnd = output.replace(/\s+$/, "");
  const lines = trimmedEnd.split(/\r?\n/);
  const lastLine = (lines[lines.length - 1] ?? "").trim();
  if (!lastLine.startsWith("{") || !lastLine.endsWith("}")) {
    return { cleaned: output, toolCall: null };
  }

  try {
    const obj = JSON.parse(lastLine) as any;
    if (obj?.crosstalk_tool !== "mcp_call") return { cleaned: output, toolCall: null };
    const serverId = typeof obj?.serverId === "string" ? obj.serverId.trim() : "";
    const toolName = typeof obj?.toolName === "string" ? obj.toolName.trim() : "";
    const args = obj?.arguments;
    const argumentsObj: Record<string, unknown> = isPlainObject(args) ? args : {};
    if (!serverId || !toolName) return { cleaned: output, toolCall: null };

    const cleaned = lines.slice(0, -1).join("\n").replace(/\s+$/, "");
    return { cleaned, toolCall: { serverId, toolName, arguments: argumentsObj } };
  } catch {
    return { cleaned: output, toolCall: null };
  }
}

export function redactForDisplay(value: unknown): unknown {
  const keyLooksSensitive = (k: string) => /secret|token|password|api[_-]?key|auth|authorization/i.test(k);

  if (Array.isArray(value)) return value.map(redactForDisplay);
  if (!isPlainObject(value)) return value;

  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    if (keyLooksSensitive(k)) out[k] = "[REDACTED]";
    else out[k] = redactForDisplay(v);
  }
  return out;
}

export function safeJsonStringify(value: unknown, maxChars: number): string {
  let s = "";
  try {
    s = JSON.stringify(value, null, 2);
  } catch {
    s = String(value);
  }
  if (s.length <= maxChars) return s;
  return s.slice(0, Math.max(0, maxChars - 1)) + "…";
}

export function formatMcpCallResultContent(result: unknown, maxChars: number): string {
  // The MCP SDK result is usually: { content: Array<{type:'text', text:string} | ...>, structuredContent?: any }
  // We store a readable summary for chat display and prompt continuity.
  if (!result) return "(no result)";
  if (typeof result === "string") return result.length <= maxChars ? result : result.slice(0, maxChars - 1) + "…";

  const maybeContent = (result as any)?.content;
  if (Array.isArray(maybeContent)) {
    const parts: string[] = [];
    for (const item of maybeContent) {
      const t = (item as any)?.type;
      if (t === "text" && typeof (item as any)?.text === "string") parts.push((item as any).text);
      else parts.push(safeJsonStringify(item, 2000));
    }
    const joined = parts.join("\n\n").trim();
    if (joined) return joined.length <= maxChars ? joined : joined.slice(0, maxChars - 1) + "…";
  }

  const fallback = safeJsonStringify(result, maxChars);
  return fallback;
}

export function buildMcpToolsSystemPrompt(params: {
  allowed: Array<{
    serverId: string;
    serverName: string;
    transport: string;
    locationLabel: string;
    tools: Array<{ name: string; description?: string; inputSchema?: unknown }>;
  }>;
}): string {
  const { allowed } = params;
  if (!allowed.length) return "";

  const lines: string[] = [];
  lines.push("MCP tools are available to you.");
  lines.push('To call a tool, respond with ONLY one final line of JSON (no backticks), and nothing else:');
  lines.push('{"crosstalk_tool":"mcp_call","serverId":"<server id>","toolName":"<tool name>","arguments":{...}}');
  lines.push("Call tools one-at-a-time. After each call you will receive a Tool result message.");
  lines.push("Only call tools listed below for this agent.");
  lines.push("");

  for (const s of allowed) {
    lines.push(`Server ${s.serverId} — ${s.serverName} (${s.transport}; ${s.locationLabel})`);
    if (!s.tools.length) {
      lines.push("  (no tools selected)");
      lines.push("");
      continue;
    }
    for (const t of s.tools) {
      const desc = t.description ? String(t.description).trim() : "";
      lines.push(`  - ${t.name}${desc ? `: ${desc}` : ""}`);
      if (t.inputSchema !== undefined) {
        const schemaText = safeJsonStringify(t.inputSchema, 2000);
        lines.push(`    inputSchema: ${schemaText.replace(/\s+/g, " ").trim()}`);
      }
    }
    lines.push("");
  }

  return lines.join("\n").trim();
}

