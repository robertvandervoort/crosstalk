import { prisma } from "@/lib/db";

export type AgentMcpServerLinkPublic = {
  id: string;
  agentId: string;
  mcpServerId: string;
  enabled: boolean;
  sortOrder: number;
  toolNames: string[];
  createdAt: Date;
  updatedAt: Date;
};

function toPublic(row: any): AgentMcpServerLinkPublic {
  return {
    id: String(row.id),
    agentId: String(row.agentId),
    mcpServerId: String(row.mcpServerId),
    enabled: Boolean(row.enabled),
    sortOrder: Number(row.sortOrder ?? 0),
    toolNames: Array.isArray(row.tools)
      ? row.tools
          .map((t: any) => String(t.toolName ?? "").trim())
          .filter(Boolean)
          .sort((a: string, b: string) => a.localeCompare(b))
      : [],
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export async function attachMcpServerToAgent(params: {
  agentId: string;
  mcpServerId: string;
}): Promise<AgentMcpServerLinkPublic> {
  const agentId = String(params.agentId || "").trim();
  const mcpServerId = String(params.mcpServerId || "").trim();
  if (!agentId) throw new Error("agentId is required");
  if (!mcpServerId) throw new Error("mcpServerId is required");

  const [agent, server] = await Promise.all([
    prisma.agent.findUnique({ where: { id: agentId }, select: { id: true } }),
    prisma.mcpServer.findUnique({ where: { id: mcpServerId }, select: { id: true } }),
  ]);
  if (!agent) throw new Error("Agent not found");
  if (!server) throw new Error("MCP server not found");

  const existingCount = await prisma.agentMcpServer.count({ where: { agentId } });
  const row = await prisma.agentMcpServer.upsert({
    where: { agentId_mcpServerId: { agentId, mcpServerId } },
    create: { agentId, mcpServerId, enabled: true, sortOrder: existingCount },
    update: { enabled: true },
    include: { tools: true },
  });
  return toPublic(row);
}

export async function detachAgentMcpServer(params: {
  agentId: string;
  agentMcpServerId: string;
}): Promise<void> {
  const agentId = String(params.agentId || "").trim();
  const id = String(params.agentMcpServerId || "").trim();
  if (!agentId) throw new Error("agentId is required");
  if (!id) throw new Error("agentMcpServerId is required");

  const row = await prisma.agentMcpServer.findUnique({ where: { id }, select: { agentId: true } });
  if (!row) throw new Error("Agent MCP server link not found");
  if (String(row.agentId) !== agentId) throw new Error("Agent MCP server link does not belong to agent");

  await prisma.agentMcpServer.delete({ where: { id } });
}

function normalizeToolNames(input: unknown): string[] {
  const raw = Array.isArray(input) ? input : [];
  const names = raw
    .map((t) => String(t ?? "").trim())
    .filter(Boolean);
  return Array.from(new Set(names));
}

export async function replaceAgentMcpTools(params: {
  agentId: string;
  agentMcpServerId: string;
  toolNames: unknown;
}): Promise<AgentMcpServerLinkPublic> {
  const agentId = String(params.agentId || "").trim();
  const agentMcpServerId = String(params.agentMcpServerId || "").trim();
  if (!agentId) throw new Error("agentId is required");
  if (!agentMcpServerId) throw new Error("agentMcpServerId is required");

  const toolNames = normalizeToolNames(params.toolNames);
  if (toolNames.length > 500) throw new Error("Too many tools selected (max 500)");

  const link = await prisma.agentMcpServer.findUnique({
    where: { id: agentMcpServerId },
    include: { tools: true },
  });
  if (!link) throw new Error("Agent MCP server link not found");
  if (String(link.agentId) !== agentId) throw new Error("Agent MCP server link does not belong to agent");

  const next = await prisma.$transaction(async (tx) => {
    await tx.agentMcpTool.deleteMany({ where: { agentMcpServerId } });
    if (toolNames.length) {
      await tx.agentMcpTool.createMany({
        data: toolNames.map((toolName) => ({ agentMcpServerId, toolName })),
        skipDuplicates: true,
      });
    }
    return await tx.agentMcpServer.findUnique({
      where: { id: agentMcpServerId },
      include: { tools: true },
    });
  });

  if (!next) throw new Error("Failed to update tools");
  return toPublic(next);
}

