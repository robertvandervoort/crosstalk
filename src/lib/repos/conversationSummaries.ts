import type { ConversationSummaryTrigger } from "@prisma/client";

import { prisma } from "@/lib/db";

export type ConversationSummaryPublic = {
  id: string;
  conversationId: string;
  upToMessageId: string;
  trigger: ConversationSummaryTrigger;
  content: string;
  createdAt: Date;
  systemEndpointId: string | null;
  systemModel: string | null;
};

function toPublic(row: any): ConversationSummaryPublic {
  return {
    id: row.id,
    conversationId: row.conversationId,
    upToMessageId: row.upToMessageId,
    trigger: row.trigger,
    content: row.content,
    createdAt: row.createdAt,
    systemEndpointId: row.systemEndpointId ?? null,
    systemModel: row.systemModel ?? null,
  };
}

export async function listConversationSummaries(
  conversationId: string,
): Promise<ConversationSummaryPublic[]> {
  const rows = await prisma.conversationSummary.findMany({
    where: { conversationId },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  return rows.map(toPublic);
}

export async function getLatestConversationSummary(
  conversationId: string,
): Promise<ConversationSummaryPublic | null> {
  const row = await prisma.conversationSummary.findFirst({
    where: { conversationId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
  return row ? toPublic(row) : null;
}

export async function getLatestConversationSummaryAtOrBeforeMessage(
  conversationId: string,
  messageId: string,
): Promise<ConversationSummaryPublic | null> {
  const msg = await prisma.message.findFirst({
    where: { id: messageId, conversationId },
    select: { createdAt: true },
  });
  if (!msg) return null;

  const row = await prisma.conversationSummary.findFirst({
    where: {
      conversationId,
      upToMessage: {
        createdAt: { lte: msg.createdAt },
      },
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
  return row ? toPublic(row) : null;
}

export async function getConversationSummaryByUpToMessageId(params: {
  conversationId: string;
  upToMessageId: string;
}): Promise<ConversationSummaryPublic | null> {
  const row = await prisma.conversationSummary.findFirst({
    where: { conversationId: params.conversationId, upToMessageId: params.upToMessageId },
  });
  return row ? toPublic(row) : null;
}

export async function createConversationSummaryIfMissing(params: {
  conversationId: string;
  upToMessageId: string;
  trigger: ConversationSummaryTrigger;
  content: string;
  systemEndpointId?: string | null;
  systemModel?: string | null;
}): Promise<ConversationSummaryPublic> {
  try {
    const row = await prisma.conversationSummary.create({
      data: {
        conversationId: params.conversationId,
        upToMessageId: params.upToMessageId,
        trigger: params.trigger,
        content: params.content,
        systemEndpointId: params.systemEndpointId ?? null,
        systemModel: params.systemModel ?? null,
      },
    });
    return toPublic(row);
  } catch (err: any) {
    // Unique constraint (conversationId, upToMessageId) -> fetch existing
    if (err?.code === "P2002") {
      const existing = await prisma.conversationSummary.findFirst({
        where: { conversationId: params.conversationId, upToMessageId: params.upToMessageId },
      });
      if (existing) return toPublic(existing);
    }
    throw err;
  }
}

