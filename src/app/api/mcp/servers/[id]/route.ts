import type { McpAuthType, McpTransportType } from "@prisma/client";

import { deleteMcpServer, getMcpServerPublic, updateMcpServer } from "@/lib/repos/mcpServers";
import { isMcpStdioEnabled } from "@/lib/mcp/client";

export const runtime = "nodejs";

const TRANSPORTS = ["HTTP", "STDIO"] as const;
const AUTH_TYPES = ["NONE", "BEARER", "HEADER"] as const;

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const server = await getMcpServerPublic(id);
  if (!server) return new Response("Not found", { status: 404 });
  return Response.json({ server });
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;

  const patch: Record<string, unknown> = {};
  if (body.name !== undefined) patch.name = String(body.name ?? "");

  if (body.transport !== undefined) {
    const raw = String(body.transport);
    if (!TRANSPORTS.includes(raw as any)) {
      return Response.json(
        { error: `transport must be one of: ${TRANSPORTS.join(", ")}` },
        { status: 400 },
      );
    }
    if (raw === "STDIO" && !isMcpStdioEnabled()) {
      return Response.json(
        { error: "STDIO transport is disabled (set CROSSTALK_ENABLE_MCP_STDIO=1)" },
        { status: 400 },
      );
    }
    patch.transport = raw as McpTransportType;
  }

  if (body.baseUrl !== undefined) patch.baseUrl = body.baseUrl ? String(body.baseUrl) : null;
  if (body.command !== undefined) patch.command = body.command ? String(body.command) : null;
  if (body.args !== undefined) patch.args = Array.isArray(body.args) ? body.args.map((a) => String(a)) : null;

  if (body.enabled !== undefined) patch.enabled = Boolean(body.enabled);
  if (body.sortOrder !== undefined) patch.sortOrder = Number(body.sortOrder);

  if (body.authType !== undefined) {
    const raw = String(body.authType);
    if (!AUTH_TYPES.includes(raw as any)) {
      return Response.json(
        { error: `authType must be one of: ${AUTH_TYPES.join(", ")}` },
        { status: 400 },
      );
    }
    patch.authType = raw as McpAuthType;
  }
  if (body.headerName !== undefined) patch.headerName = body.headerName ? String(body.headerName) : null;
  if (body.authSecret !== undefined) patch.authSecret = body.authSecret ? String(body.authSecret) : null;

  const server = await updateMcpServer(id, patch as any);
  return Response.json({ server });
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await deleteMcpServer(id);
  return new Response(null, { status: 204 });
}

