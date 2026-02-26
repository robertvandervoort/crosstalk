import type { McpAuthType, McpTransportType } from "@prisma/client";

import { createMcpServer, listMcpServersPublic } from "@/lib/repos/mcpServers";
import type { McpConnectConfig } from "@/lib/mcp/client";
import { discoverMcpServer, isMcpStdioEnabled } from "@/lib/mcp/client";

export const runtime = "nodejs";

const TRANSPORTS = ["HTTP", "STDIO"] as const;
const AUTH_TYPES = ["NONE", "BEARER", "HEADER"] as const;

function summarizeConnectionError(e: unknown): string {
  if (e instanceof Error) {
    const msg = e.message ? String(e.message) : "Failed to connect to MCP server";
    const cause = (e as any)?.cause as unknown;
    if (cause instanceof Error) {
      const causeMsg = cause.message ? String(cause.message) : "";
      if (causeMsg && msg.toLowerCase() === "fetch failed") return causeMsg;
      if (causeMsg && causeMsg !== msg) return `${msg} (${causeMsg})`;
    }
    return msg;
  }
  return "Failed to connect to MCP server";
}

export async function GET() {
  const servers = await listMcpServersPublic();
  return Response.json({ servers, stdioEnabled: isMcpStdioEnabled() });
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;

  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!name) return Response.json({ error: "name is required" }, { status: 400 });

  const transportRaw = typeof body.transport === "string" ? body.transport : "HTTP";
  if (!TRANSPORTS.includes(transportRaw as any)) {
    return Response.json(
      { error: `transport must be one of: ${TRANSPORTS.join(", ")}` },
      { status: 400 },
    );
  }
  const transport = transportRaw as McpTransportType;

  if (transport === "STDIO" && !isMcpStdioEnabled()) {
    return Response.json(
      { error: "STDIO transport is disabled (set CROSSTALK_ENABLE_MCP_STDIO=1)" },
      { status: 400 },
    );
  }

  const baseUrl = body.baseUrl ? String(body.baseUrl).trim() : "";
  const command = body.command ? String(body.command).trim() : "";
  const args = Array.isArray(body.args) ? body.args.map((a) => String(a)) : null;

  if (transport === "HTTP") {
    if (!baseUrl) return Response.json({ error: "baseUrl is required for HTTP transport" }, { status: 400 });
  } else {
    if (!command) return Response.json({ error: "command is required for STDIO transport" }, { status: 400 });
  }

  const authTypeRaw = typeof body.authType === "string" ? body.authType : "NONE";
  if (!AUTH_TYPES.includes(authTypeRaw as any)) {
    return Response.json(
      { error: `authType must be one of: ${AUTH_TYPES.join(", ")}` },
      { status: 400 },
    );
  }
  const authType = authTypeRaw as McpAuthType;

  const headerName = body.headerName ? String(body.headerName).trim() : "";
  const authSecret = body.authSecret ? String(body.authSecret).trim() : "";

  if (authType === "BEARER") {
    if (!authSecret) return Response.json({ error: "authSecret (token) is required for BEARER auth" }, { status: 400 });
  }
  if (authType === "HEADER") {
    if (!headerName) return Response.json({ error: "headerName is required for HEADER auth" }, { status: 400 });
    if (!authSecret) return Response.json({ error: "authSecret (header value) is required for HEADER auth" }, { status: 400 });
  }

  // Test connection/discover tools as part of "Save".
  let connect: McpConnectConfig;
  try {
    if (transport === "HTTP") {
      const auth =
        authType === "BEARER"
          ? ({ type: "BEARER", token: authSecret } as const)
          : authType === "HEADER"
            ? ({ type: "HEADER", name: headerName, value: authSecret } as const)
            : ({ type: "NONE" } as const);
      connect = {
        transport: "HTTP",
        baseUrl,
        auth,
        allowSseFallback: auth.type === "NONE",
      };
    } else {
      connect = {
        transport: "STDIO",
        command,
        args: args ?? [],
      };
    }
  } catch (e) {
    return Response.json(
      { error: e instanceof Error ? e.message : "Invalid MCP server config" },
      { status: 400 },
    );
  }

  let discovery: Awaited<ReturnType<typeof discoverMcpServer>> | null = null;
  try {
    discovery = await discoverMcpServer(connect);
  } catch (e) {
    const message = summarizeConnectionError(e);
    return Response.json({ error: `Connection test failed: ${message}` }, { status: 502 });
  }

  const enabled = body.enabled === undefined ? true : Boolean(body.enabled);
  const sortOrder =
    typeof body.sortOrder === "number" ? body.sortOrder : body.sortOrder ? Number(body.sortOrder) : 0;

  const server = await createMcpServer({
    name,
    transport,
    baseUrl: baseUrl || null,
    command: command || null,
    args,
    enabled,
    sortOrder,
    authType,
    headerName: headerName || null,
    authSecret: authSecret || null,
    instructions: discovery?.instructions ?? null,
    tools: discovery?.tools ?? null,
    toolsUpdatedAt: discovery ? new Date() : null,
  });

  return Response.json({ server, discovery }, { status: 201 });
}

