export type McpToolCall = {
  serverId: string;
  toolName: string;
  arguments: Record<string, unknown>;
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function parseMcpToolCallJson(jsonText: string): McpToolCall | null {
  try {
    const obj = JSON.parse(jsonText) as any;
    if (obj?.crosstalk_tool !== "mcp_call") return null;
    const serverId = typeof obj?.serverId === "string" ? obj.serverId.trim() : "";
    const toolName = typeof obj?.toolName === "string" ? obj.toolName.trim() : "";
    const args = obj?.arguments;
    const argumentsObj: Record<string, unknown> = isPlainObject(args) ? args : {};
    if (!serverId || !toolName) return null;
    return { serverId, toolName, arguments: argumentsObj };
  } catch {
    return null;
  }
}

function unwrapWholeJsonCodeFence(text: string): string | null {
  const trimmed = text.trim();
  const m = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (!m) return null;
  return String(m[1] ?? "").trim();
}

function extractTrailingJsonObject(text: string): { prefix: string; json: string } | null {
  const s = text.replace(/\s+$/, "");
  if (!s.endsWith("}")) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = s.length - 1; i >= 0; i -= 1) {
    const ch = s[i];
    if (inString) {
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === "\\") {
        escaped = true;
        continue;
      }
      if (ch === '"') {
        inString = false;
        continue;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      escaped = false;
      continue;
    }
    if (ch === "}") {
      depth += 1;
      continue;
    }
    if (ch === "{") {
      depth -= 1;
      if (depth === 0) {
        const json = s.slice(i);
        const prefix = s.slice(0, i);
        return { prefix, json };
      }
    }
  }

  return null;
}

export function extractMcpToolCall(output: string): { cleaned: string; toolCall: McpToolCall | null } {
  const trimmedEnd = output.replace(/\s+$/, "");

  // Common LLM behavior: return a pretty-printed JSON block as the entire response.
  // Accept that format (and fenced JSON) in addition to the intended one-line sentinel.
  const whole = trimmedEnd.trim();
  if (whole.startsWith("```")) {
    const unfenced = unwrapWholeJsonCodeFence(whole);
    if (unfenced && unfenced.startsWith("{") && unfenced.endsWith("}")) {
      const toolCall = parseMcpToolCallJson(unfenced);
      if (toolCall) return { cleaned: "", toolCall };
    }
  }
  if (whole.startsWith("{") && whole.endsWith("}")) {
    const toolCall = parseMcpToolCallJson(whole);
    if (toolCall) return { cleaned: "", toolCall };
  }

  const lines = trimmedEnd.split(/\r?\n/);
  const lastLine = (lines[lines.length - 1] ?? "").trim();
  if (!lastLine.startsWith("{") || !lastLine.endsWith("}")) {
    const trailing = extractTrailingJsonObject(trimmedEnd);
    if (!trailing) return { cleaned: output, toolCall: null };
    const toolCall = parseMcpToolCallJson(trailing.json);
    if (!toolCall) return { cleaned: output, toolCall: null };
    const cleaned = trailing.prefix.replace(/\s+$/, "");
    return { cleaned, toolCall };
  }

  const toolCall = parseMcpToolCallJson(lastLine);
  if (!toolCall) return { cleaned: output, toolCall: null };
  const cleaned = lines.slice(0, -1).join("\n").replace(/\s+$/, "");
  return { cleaned, toolCall };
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

