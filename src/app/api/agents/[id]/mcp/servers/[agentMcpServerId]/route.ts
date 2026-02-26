import { detachAgentMcpServer } from "@/lib/repos/agentMcp";

export const runtime = "nodejs";

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string; agentMcpServerId: string }> },
) {
  const { id: agentId, agentMcpServerId } = await params;
  try {
    await detachAgentMcpServer({ agentId, agentMcpServerId });
    return new Response(null, { status: 204 });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to detach MCP server";
    const status =
      message === "Agent MCP server link not found" || message === "Agent not found" ? 404 : 400;
    return Response.json({ error: message }, { status });
  }
}

