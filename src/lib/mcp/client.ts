import type { McpAuthType, McpTransportType } from "@prisma/client";

import { Client } from "@modelcontextprotocol/sdk/client";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

export type McpToolDefinition = {
  name: string;
  description?: string;
  inputSchema?: unknown;
};

export type McpConnectConfig =
  | {
      transport: "HTTP";
      baseUrl: string;
      auth:
        | { type: "NONE" }
        | { type: "BEARER"; token: string }
        | { type: "HEADER"; name: string; value: string };
      allowSseFallback?: boolean;
    }
  | {
      transport: "STDIO";
      command: string;
      args: string[];
    };

export type McpDiscoveryResult = {
  tools: McpToolDefinition[];
  instructions: string | null;
  warnings: Array<{ message: string }>;
};

export type McpCallToolResult = {
  content: unknown;
  structuredContent?: unknown;
};

function isTruthyEnv(v: string | undefined): boolean {
  if (!v) return false;
  const s = v.trim().toLowerCase();
  return s === "1" || s === "true" || s === "yes" || s === "on";
}

export function isMcpStdioEnabled(): boolean {
  return isTruthyEnv(process.env.CROSSTALK_ENABLE_MCP_STDIO);
}

function validateHttpUrl(raw: string): { url: URL; warnings: Array<{ message: string }> } {
  const warnings: Array<{ message: string }> = [];
  const trimmed = String(raw ?? "").trim();
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new Error("Invalid MCP base URL");
  }

  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new Error("MCP base URL must use http or https");
  }
  if (url.username || url.password) {
    throw new Error("MCP base URL must not include embedded credentials");
  }

  const host = url.hostname.toLowerCase();
  const isLocalhost =
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "::1" ||
    host.endsWith(".localhost") ||
    host === "host.docker.internal" ||
    host === "docker.for.mac.host.internal" ||
    host === "docker.for.win.host.internal";
  if (url.protocol === "http:" && !isLocalhost) {
    warnings.push({ message: "This MCP server uses HTTP. Prefer HTTPS when possible." });
  }

  return { url, warnings };
}

function withAuthFetch(params: {
  auth:
    | { type: "NONE" }
    | { type: "BEARER"; token: string }
    | { type: "HEADER"; name: string; value: string };
}): typeof fetch {
  const auth = params.auth;
  if (auth.type === "NONE") return fetch;

  return async (input: any, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    if (auth.type === "BEARER") {
      headers.set("Authorization", `Bearer ${auth.token}`);
    } else if (auth.type === "HEADER") {
      headers.set(auth.name, auth.value);
    }
    return await fetch(input, { ...(init ?? {}), headers });
  };
}

async function withClient<T>(
  connect: McpConnectConfig,
  fn: (client: Client, transport: any) => Promise<T>,
): Promise<T> {
  const client = new Client({ name: "crosstalk", version: "0.1.0" });
  let transport: any = null;
  try {
    if (connect.transport === "HTTP") {
      const { url } = validateHttpUrl(connect.baseUrl);
      transport = new StreamableHTTPClientTransport(url, {
        fetch: withAuthFetch({ auth: connect.auth }),
      } as any);
      await client.connect(transport);
      return await fn(client, transport);
    }

    if (!isMcpStdioEnabled()) {
      throw new Error("Local MCP stdio servers are disabled (set CROSSTALK_ENABLE_MCP_STDIO=1)");
    }
    transport = new StdioClientTransport({
      command: connect.command,
      args: connect.args,
    } as any);
    await client.connect(transport);
    return await fn(client, transport);
  } catch (err) {
    // Optional: HTTP transport fallback to legacy SSE for servers that don't support Streamable HTTP.
    if (connect.transport === "HTTP" && connect.allowSseFallback) {
      const isAuthNone = connect.auth.type === "NONE";
      if (!isAuthNone) throw err;
      try {
        const { url } = validateHttpUrl(connect.baseUrl);
        transport = new SSEClientTransport(url);
        await client.connect(transport);
        return await fn(client, transport);
      } catch {
        throw err;
      }
    }
    throw err;
  } finally {
    try {
      if (transport && typeof transport.terminateSession === "function") {
        await transport.terminateSession();
      }
    } catch {
      // ignore
    }
    try {
      await client.close();
    } catch {
      // ignore
    }
  }
}

export async function discoverMcpServer(connect: McpConnectConfig): Promise<McpDiscoveryResult> {
  const warnings: Array<{ message: string }> = [];
  if (connect.transport === "HTTP") warnings.push(...validateHttpUrl(connect.baseUrl).warnings);

  return await withClient(connect, async (client) => {
    const tools: McpToolDefinition[] = [];
    let cursor: string | undefined = undefined;
    do {
      const res = await client.listTools({ cursor } as any);
      const page = Array.isArray((res as any)?.tools) ? ((res as any).tools as any[]) : [];
      for (const t of page) {
        const name = typeof t?.name === "string" ? t.name.trim() : "";
        if (!name) continue;
        tools.push({
          name,
          description: typeof t?.description === "string" ? t.description : undefined,
          inputSchema: t?.inputSchema ?? undefined,
        });
      }
      cursor = typeof (res as any)?.nextCursor === "string" ? (res as any).nextCursor : undefined;
    } while (cursor);

    const instructionsRaw = client.getInstructions?.() as unknown;
    const instructions =
      typeof instructionsRaw === "string" && instructionsRaw.trim() ? instructionsRaw.trim() : null;

    return { tools, instructions, warnings };
  });
}

export async function callMcpTool(params: {
  connect: McpConnectConfig;
  name: string;
  arguments: Record<string, unknown>;
  timeoutMs?: number;
}): Promise<McpCallToolResult> {
  const toolName = String(params.name ?? "").trim();
  if (!toolName) throw new Error("tool name is required");

  const args = params.arguments ?? {};
  const timeoutMs = typeof params.timeoutMs === "number" && params.timeoutMs > 0 ? params.timeoutMs : 60_000;

  return await withClient(params.connect, async (client) => {
    const result = await client.callTool(
      { name: toolName, arguments: args } as any,
      undefined,
      { timeout: timeoutMs } as any,
    );

    return {
      content: (result as any)?.content,
      structuredContent: (result as any)?.structuredContent,
    };
  });
}

export function buildMcpConnectConfigFromDb(params: {
  transport: McpTransportType;
  baseUrl: string | null;
  command: string | null;
  args: unknown;
  authType: McpAuthType;
  headerName: string | null;
  authSecret: string | null;
}): McpConnectConfig {
  const transport = params.transport;

  if (transport === "STDIO") {
    const command = String(params.command ?? "").trim();
    if (!command) throw new Error("STDIO MCP server requires command");
    const args = Array.isArray(params.args) ? params.args.map((a) => String(a)) : [];
    return { transport: "STDIO", command, args };
  }

  const baseUrl = String(params.baseUrl ?? "").trim();
  if (!baseUrl) throw new Error("HTTP MCP server requires baseUrl");

  const authType = params.authType ?? "NONE";
  if (authType === "BEARER") {
    if (!params.authSecret) throw new Error("Bearer auth requires a token");
    return { transport: "HTTP", baseUrl, auth: { type: "BEARER", token: params.authSecret }, allowSseFallback: false };
  }
  if (authType === "HEADER") {
    const headerName = String(params.headerName ?? "").trim();
    if (!headerName) throw new Error("Header auth requires a header name");
    if (!params.authSecret) throw new Error("Header auth requires a header value");
    return {
      transport: "HTTP",
      baseUrl,
      auth: { type: "HEADER", name: headerName, value: params.authSecret },
      allowSseFallback: false,
    };
  }

  return { transport: "HTTP", baseUrl, auth: { type: "NONE" }, allowSseFallback: true };
}

