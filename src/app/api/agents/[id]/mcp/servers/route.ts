import { attachMcpServerToAgent } from "@/lib/repos/agentMcp";

export const runtime = "nodejs";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: agentId } = await params;
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const mcpServerId = typeof body.mcpServerId === "string" ? body.mcpServerId : "";
  try {
    const link = await attachMcpServerToAgent({ agentId, mcpServerId });
    return Response.json({ link }, { status: 201 });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to attach MCP server";
    const status = message === "Agent not found" || message === "MCP server not found" ? 404 : 400;
    return Response.json({ error: message }, { status });
  }
}

