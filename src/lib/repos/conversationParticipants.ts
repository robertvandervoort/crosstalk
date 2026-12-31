import { prisma } from "@/lib/db";

export type ConversationParticipantView = {
  agentId: string;
  active: boolean;
  sortOrder: number;
  agent: {
    id: string;
    name: string;
    characterDescription: string;
    avatarVersion: number | null;
    selectedModel: string | null;
    contextWindowTokens: number | null;
    temperature: number | null;
    maxResponseTokens: number | null;
    voice: string | null;
    enabled: boolean;
    endpoint: {
      id: string;
      name: string;
      providerType: string;
      enabled: boolean;
    };
  };
};

export type AvailableParticipantsPage = {
  offset: number;
  limit: number;
  total: number;
  hasMore: boolean;
};

export type ConversationParticipantsResult = {
  active: ConversationParticipantView[];
  available: ConversationParticipantView[];
  availablePage: AvailableParticipantsPage;
};

// Leaves out image bytes and the original card, which can be large.
const AGENT_QUERY = {
  omit: { sourceCard: true },
  include: { endpoint: true, avatar: { select: { updatedAt: true } } },
} as const;

function normalizeAgentName(agent: any): string {
  const name = String(agent?.name || "").trim();
  return name || "AI";
}

function clampInt(
  value: unknown,
  opts: { min: number; max: number; fallback: number },
): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return opts.fallback;
  return Math.max(opts.min, Math.min(opts.max, Math.trunc(n)));
}

function clampOffset(offset: number, total: number, limit: number): number {
  if (total <= 0) return 0;
  if (limit <= 0) return 0;
  const max = Math.floor((total - 1) / limit) * limit;
  return Math.max(0, Math.min(offset, max));
}

function toViewFromAgent(params: {
  agent: any;
  active: boolean;
  sortOrder: number;
}): ConversationParticipantView {
  const a = params.agent;
  return {
    agentId: String(a.id),
    active: Boolean(params.active),
    sortOrder: Number(params.sortOrder ?? 0),
    agent: {
      id: String(a.id),
      name: normalizeAgentName(a),
      characterDescription: String(a.characterDescription || ""),
      avatarVersion: a.avatar?.updatedAt ? new Date(a.avatar.updatedAt).getTime() : null,
      selectedModel: a.selectedModel ?? null,
      contextWindowTokens:
        typeof a.contextWindowTokens === "number" && Number.isFinite(a.contextWindowTokens)
          ? a.contextWindowTokens
          : null,
      temperature:
        typeof a.temperature === "number" && Number.isFinite(a.temperature) ? a.temperature : null,
      maxResponseTokens:
        typeof a.maxResponseTokens === "number" && Number.isFinite(a.maxResponseTokens)
          ? a.maxResponseTokens
          : null,
      voice: a.voice ?? null,
      enabled: Boolean(a.enabled),
      endpoint: {
        id: String(a.endpoint?.id ?? ""),
        name: String(a.endpoint?.name ?? ""),
        providerType: String(a.endpoint?.providerType ?? ""),
        enabled: Boolean(a.endpoint?.enabled),
      },
    },
  };
}

export async function getConversationParticipants(
  conversationId: string,
  opts?: {
    includeAvailable?: boolean;
    available?: { limit?: number; offset?: number };
  },
): Promise<ConversationParticipantsResult> {
  const includeAvailable = Boolean(opts?.includeAvailable);

  const activeRows = await prisma.conversationParticipant.findMany({
    where: {
      conversationId,
      active: true,
      agent: { enabled: true, endpoint: { enabled: true } },
    },
    include: { agent: AGENT_QUERY },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
  });

  const active: ConversationParticipantView[] = activeRows.map((p: any) =>
    toViewFromAgent({
      agent: p.agent,
      active: true,
      sortOrder: p.sortOrder,
    }),
  );

  if (!includeAvailable) {
    return {
      active,
      available: [],
      availablePage: { offset: 0, limit: 0, total: 0, hasMore: false },
    };
  }

  const limit = clampInt(opts?.available?.limit, { min: 1, max: 50, fallback: 5 });
  const requestedOffset = clampInt(opts?.available?.offset, {
    min: 0,
    max: Number.MAX_SAFE_INTEGER,
    fallback: 0,
  });

  const activeAgentIds = activeRows.map((p: any) => String(p.agentId));
  const whereAvailable = {
    enabled: true,
    endpoint: { enabled: true },
    ...(activeAgentIds.length ? { id: { notIn: activeAgentIds } } : {}),
  } as const;

  const total = await prisma.agent.count({ where: whereAvailable as any });
  const offset = clampOffset(requestedOffset, total, limit);

  const availableAgents = await prisma.agent.findMany({
    where: whereAvailable as any,
    ...AGENT_QUERY,
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    skip: offset,
    take: limit,
  });

  const available: ConversationParticipantView[] = availableAgents.map((a: any) =>
    toViewFromAgent({
      agent: a,
      active: false,
      sortOrder: a.sortOrder ?? 0,
    }),
  );

  return {
    active,
    available,
    availablePage: {
      offset,
      limit,
      total,
      hasMore: offset + available.length < total,
    },
  };
}

export async function setConversationParticipants(params: {
  conversationId: string;
  activeAgentIds: string[];
}) {
  const { conversationId } = params;

  const uniqueActive = Array.from(
    new Set((params.activeAgentIds ?? []).map((id) => String(id).trim()).filter(Boolean)),
  );

  // Validate agent IDs to avoid foreign key errors on bad input.
  const existingAgents = uniqueActive.length
    ? await prisma.agent.findMany({
        where: { id: { in: uniqueActive } },
        select: { id: true },
      })
    : [];
  const existingSet = new Set(existingAgents.map((a) => String(a.id)));
  const activeAgentIds = uniqueActive.filter((id) => existingSet.has(id));

  await prisma.$transaction(async (tx) => {
    // Deactivate any currently-active participants not in the new list.
    await tx.conversationParticipant.updateMany({
      where: {
        conversationId,
        active: true,
        ...(activeAgentIds.length ? { agentId: { notIn: activeAgentIds } } : {}),
      },
      data: { active: false },
    });

    // Upsert active participants in their new order.
    for (let idx = 0; idx < activeAgentIds.length; idx++) {
      const agentId = activeAgentIds[idx]!;
      await tx.conversationParticipant.upsert({
        where: { conversationId_agentId: { conversationId, agentId } },
        create: { conversationId, agentId, active: true, sortOrder: idx },
        update: { active: true, sortOrder: idx },
      });
    }
  });
}


