import { prisma } from "@/lib/db";
import { mcpTools } from "@/lib/mcp/tools";

import { CLOCK_INSTRUCTIONS, clockTools, readTimeZone } from "./clock";
import type { Tool } from "./types";

export type AgentTools = {
  tools: Tool[];
  /** How to use the tools, including what the connected servers say about theirs. */
  instructions: string;
  /** Room in the context window that the tool descriptions take. */
  estimatedTokens: number;
  maxResultChars: number;
};

const MAX_RESULT_CHARS = 12_000;

const HOW_TO_USE_TOOLS =
  "You have tools. Use one only when your reply needs it. When a tool gives you the answer to a question, say that answer exactly and in full in your reply, in your own voice.";

/** Collects the tools an agent may use. `timeZone` comes from the user's browser. */
export async function loadAgentTools(
  agent: { id: string; clock: boolean; contextWindowTokens: number | null },
  timeZone: unknown,
): Promise<AgentTools> {
  const links = await prisma.agentMcpServer.findMany({
    where: { agentId: agent.id, mcpServer: { enabled: true } },
    include: { mcpServer: true },
    orderBy: { mcpServer: { createdAt: "asc" } },
  });
  const servers = links.map((l) => l.mcpServer).filter((s) => s.enabledTools.length > 0);

  const zone = readTimeZone(timeZone) ?? new Intl.DateTimeFormat().resolvedOptions().timeZone;
  const tools = [...(agent.clock ? clockTools(zone) : []), ...servers.flatMap(mcpTools)];
  const instructions = [
    HOW_TO_USE_TOOLS,
    ...(agent.clock ? [CLOCK_INSTRUCTIONS] : []),
    ...servers
      .filter((s) => s.instructions.trim())
      .map((s) => `About the ${s.name} tools:\n${s.instructions.trim()}`),
  ].join("\n\n");

  const described = tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema }));
  const context = agent.contextWindowTokens;
  return {
    tools,
    instructions,
    estimatedTokens: tools.length ? Math.ceil(JSON.stringify(described).length / 4) + 150 : 0,
    // About a tenth of the context window, so several results fit in one reply.
    maxResultChars: context ? Math.min(MAX_RESULT_CHARS, Math.max(800, Math.floor(context * 0.4))) : MAX_RESULT_CHARS,
  };
}
