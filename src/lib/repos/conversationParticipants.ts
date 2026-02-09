import { prisma } from "@/lib/db";

export type ConversationParticipantView = {
  agentId: string;
  active: boolean;
  sortOrder: number;
  agent: {
    id: string;
    name: string;
    characterDescription: string;
    selectedModel: string | null;
    contextWindowTokens: number | null;
    temperature: number | null;
    maxResponseTokens: number | null;
    enabled: boolean;
    endpoint: {
      id: string;
      name: string;
      providerType: string;
      enabled: boolean;
    };
  };
};

function normalizeAgentName(agent: any): string {
  const name = String(agent?.name || "").trim();
  return name || "AI";
}

export async function getConversationParticipants(conversationId: string): Promise<{
  active: ConversationParticipantView[];
  available: ConversationParticipantView[];
}> {
  // Only consider enabled agents (and enabled endpoints) as candidates.
  const agents = await prisma.agent.findMany({
    where: {
      enabled: true,
      endpoint: { enabled: true },
    },
    include: { endpoint: true },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
  });

  const existing = await prisma.conversationParticipant.findMany({
    where: { conversationId },
  });
  const existingByAgentId = new Map(existing.map((p) => [p.agentId, p]));

  // Create missing participants as AVAILABLE by default.
  const inactiveMax =
    existing
      .filter((p) => !p.active)
      .reduce((m, p) => Math.max(m, p.sortOrder), -1) ?? -1;

  const creates: Array<{
    conversationId: string;
    agentId: string;
    active: boolean;
    sortOrder: number;
  }> = [];
  let nextInactive = inactiveMax + 1;

  for (const a of agents as any[]) {
    if (!existingByAgentId.has(a.id)) {
      creates.push({
        conversationId,
        agentId: a.id,
        active: false,
        sortOrder: nextInactive++,
      });
    }
  }

  if (creates.length) {
    await prisma.conversationParticipant.createMany({
      data: creates,
    });
  }

  const participants = await prisma.conversationParticipant.findMany({
    where: {
      conversationId,
      agentId: { in: agents.map((a) => a.id) },
    },
    orderBy: [{ active: "desc" }, { sortOrder: "asc" }, { createdAt: "asc" }],
    include: { agent: { include: { endpoint: true } } },
  });

  const mapped: ConversationParticipantView[] = participants.map((p: any) => ({
    agentId: p.agentId,
    active: p.active,
    sortOrder: p.sortOrder,
    agent: {
      id: p.agent.id,
      name: normalizeAgentName(p.agent),
      characterDescription: String(p.agent.characterDescription || ""),
      selectedModel: p.agent.selectedModel,
      contextWindowTokens:
        typeof p.agent.contextWindowTokens === "number" ? p.agent.contextWindowTokens : null,
      temperature: typeof p.agent.temperature === "number" ? p.agent.temperature : null,
      maxResponseTokens:
        typeof p.agent.maxResponseTokens === "number" ? p.agent.maxResponseTokens : null,
      enabled: Boolean(p.agent.enabled),
      endpoint: {
        id: p.agent.endpoint.id,
        name: p.agent.endpoint.name,
        providerType: String(p.agent.endpoint.providerType),
        enabled: Boolean(p.agent.endpoint.enabled),
      },
    },
  }));

  const active = mapped
    .filter((p) => p.active)
    .sort((a, b) => a.sortOrder - b.sortOrder);
  const available = mapped
    .filter((p) => !p.active)
    .sort((a, b) => a.sortOrder - b.sortOrder);

  return { active, available };
}

export async function setConversationParticipants(params: {
  conversationId: string;
  activeAgentIds: string[];
  availableAgentIds: string[];
}) {
  const { conversationId, activeAgentIds, availableAgentIds } = params;

  const uniqueActive = Array.from(new Set(activeAgentIds));
  const uniqueAvailable = Array.from(new Set(availableAgentIds)).filter(
    (id) => !uniqueActive.includes(id),
  );

  const allIds = [...uniqueActive, ...uniqueAvailable];

  // Ensure rows exist (in case callers send new ids).
  const existing = await prisma.conversationParticipant.findMany({
    where: { conversationId, agentId: { in: allIds } },
  });
  const existingSet = new Set(existing.map((p) => p.agentId));
  const missing = allIds.filter((id) => !existingSet.has(id));
  if (missing.length) {
    await prisma.conversationParticipant.createMany({
      data: missing.map((agentId, idx) => ({
        conversationId,
        agentId,
        active: false,
        sortOrder: idx,
      })),
    });
  }

  await prisma.$transaction([
    ...uniqueActive.map((agentId, idx) =>
      prisma.conversationParticipant.update({
        where: { conversationId_agentId: { conversationId, agentId } },
        data: { active: true, sortOrder: idx },
      }),
    ),
    ...uniqueAvailable.map((agentId, idx) =>
      prisma.conversationParticipant.update({
        where: { conversationId_agentId: { conversationId, agentId } },
        data: { active: false, sortOrder: idx },
      }),
    ),
  ]);
}


