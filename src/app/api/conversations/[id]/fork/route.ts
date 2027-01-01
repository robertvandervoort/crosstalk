import { Prisma } from "@prisma/client";

import { prisma } from "@/lib/db";

export const runtime = "nodejs";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: sourceConversationId } = await params;
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const messageId = String(body.messageId || "").trim();
  const title = body.title ? String(body.title) : null;

  if (!messageId) {
    return new Response("messageId is required", { status: 400 });
  }

  const message = await prisma.message.findFirst({
    where: { id: messageId, conversationId: sourceConversationId },
    select: { id: true, createdAt: true },
  });
  if (!message) return new Response("Message not found", { status: 404 });

  const forked = await prisma.$transaction(async (tx) => {
    const source = await tx.conversation.findUnique({
      where: { id: sourceConversationId },
      select: { scenarioId: true },
    });
    if (!source) throw new Error("Source conversation not found");

    const conversation = await tx.conversation.create({
      data: {
        title,
        forkedFromConversationId: sourceConversationId,
        forkedFromMessageId: messageId,
        scenarioId: source.scenarioId,
      },
    });

    const participants = await tx.conversationParticipant.findMany({
      where: { conversationId: sourceConversationId },
      select: { agentId: true, active: true, sortOrder: true },
    });
    if (participants.length) {
      await tx.conversationParticipant.createMany({
        data: participants.map((p) => ({
          conversationId: conversation.id,
          agentId: p.agentId,
          active: p.active,
          sortOrder: p.sortOrder,
        })),
        skipDuplicates: true,
      });
    }

    // Copy messages up to the chosen message (inclusive).
    const messages = await tx.message.findMany({
      where: {
        conversationId: sourceConversationId,
        createdAt: { lte: message.createdAt },
      },
      orderBy: { createdAt: "asc" },
      select: {
        endpointId: true,
        agentId: true,
        role: true,
        content: true,
        toolCalls: true,
        tokenEstimate: true,
        createdAt: true,
      },
    });

    if (messages.length) {
      await tx.message.createMany({
        data: messages.map((m) => ({
          conversationId: conversation.id,
          endpointId: m.endpointId,
          agentId: m.agentId,
          role: m.role,
          content: m.content,
          toolCalls: m.toolCalls ?? Prisma.DbNull,
          tokenEstimate: m.tokenEstimate,
          // Preserve timestamps for better provenance/debuggability; ordering is chronological.
          createdAt: m.createdAt,
        })),
      });
    }

    // Ensure fork appears as most-recently updated.
    await tx.conversation.update({
      where: { id: conversation.id },
      data: { updatedAt: new Date() },
    });

    return conversation;
  });

  return Response.json({ conversation: forked }, { status: 201 });
}


