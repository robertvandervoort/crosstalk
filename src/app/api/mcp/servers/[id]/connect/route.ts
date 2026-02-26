import { prisma } from "@/lib/db";
import { buildMcpConnectConfigFromDb, discoverMcpServer } from "@/lib/mcp/client";
import { getMcpServerForUse } from "@/lib/repos/mcpServers";

export const runtime = "nodejs";

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  try {
    const { server, authSecret } = await getMcpServerForUse(id);

    const connect = buildMcpConnectConfigFromDb({
      transport: server.transport,
      baseUrl: server.baseUrl ?? null,
      command: server.command ?? null,
      args: server.argsJson,
      authType: server.authType,
      headerName: server.headerName ?? null,
      authSecret,
    });

    const result = await discoverMcpServer(connect);

    await prisma.mcpServer.update({
      where: { id: server.id },
      data: {
        instructions: result.instructions,
        toolsJson: result.tools as any,
        toolsUpdatedAt: new Date(),
      },
    });

    return Response.json({
      ok: true,
      serverId: server.id,
      tools: result.tools,
      instructions: result.instructions,
      warnings: result.warnings,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Connect failed";
    const status = message === "MCP server not found" ? 404 : 502;
    return Response.json({ ok: false, message }, { status });
  }
}

