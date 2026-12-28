import type { Character } from "@/lib/characters/characterPrompt";
import { prisma } from "@/lib/db";

/** Loads prompt data for agents, including linked and global lorebooks. */
export async function loadCharacters(agentIds: string[]): Promise<Map<string, Character>> {
  const [agents, globalBooks] = await Promise.all([
    prisma.agent.findMany({
      where: { id: { in: agentIds } },
      select: {
        id: true,
        name: true,
        nickname: true,
        systemPrompt: true,
        exampleDialogue: true,
        postHistoryInstructions: true,
        defaultScenario: { select: { scenarioText: true, enabled: true } },
        lorebooks: {
          where: { lorebook: { enabled: true, isGlobal: false } },
          orderBy: { sortOrder: "asc" },
          select: { lorebook: { include: { entries: { where: { enabled: true } } } } },
        },
      },
    }),
    prisma.lorebook.findMany({
      where: { enabled: true, isGlobal: true },
      orderBy: { createdAt: "asc" },
      include: { entries: { where: { enabled: true } } },
    }),
  ]);

  return new Map(
    agents.map((a) => [
      a.id,
      {
        name: a.name,
        nickname: a.nickname,
        systemPrompt: a.systemPrompt,
        exampleDialogue: a.exampleDialogue,
        postHistoryInstructions: a.postHistoryInstructions,
        defaultScenarioText: a.defaultScenario?.enabled ? a.defaultScenario.scenarioText : "",
        books: [...a.lorebooks.map((l) => l.lorebook), ...globalBooks],
      },
    ]),
  );
}

/** Names of the chat's active participants, for `{{group}}`. */
export async function loadGroupNames(conversationId: string): Promise<string[]> {
  const rows = await prisma.conversationParticipant.findMany({
    where: { conversationId, active: true, agent: { enabled: true } },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    select: { agent: { select: { name: true } } },
  });
  return rows.map((r) => r.agent.name.trim() || "AI");
}
