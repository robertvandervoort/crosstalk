import { replaceAgentMcpTools } from "@/lib/repos/agentMcp";

export const runtime = "nodejs";

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string; agentMcpServerId: string }> },
) {
  const { id: agentId, agentMcpServerId } = await params;
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const toolNames = (body as any).toolNames;

  try {
    const link = await replaceAgentMcpTools({ agentId, agentMcpServerId, toolNames });
    return Response.json({ link });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to update tools";
    const status = message === "Agent MCP server link not found" ? 404 : 400;
    return Response.json({ error: message }, { status });
  }
}

