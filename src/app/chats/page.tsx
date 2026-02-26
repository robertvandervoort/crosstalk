import { prisma } from "@/lib/db";
import { NewConversationButton } from "../new-conversation-button";
import { ChatsClient, type ConversationPreviewClient } from "./chats-client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export default async function ChatsPage() {
  const rows = await prisma.conversation.findMany({
    where: { archived: false },
    orderBy: { updatedAt: "desc" },
    take: 50,
    select: {
      id: true,
      title: true,
      archived: true,
      createdAt: true,
      updatedAt: true,
      forkedFromConversationId: true,
      forkedFromMessageId: true,
      _count: { select: { messages: true } },
      messages: {
        select: { role: true, content: true, agentId: true, createdAt: true },
        orderBy: { createdAt: "desc" },
        take: 1,
      },
    },
  });

  const agentIds = Array.from(
    new Set(
      rows
        .flatMap((c) => c.messages)
        .map((m) => m.agentId)
        .filter(Boolean) as string[],
    ),
  );
  const agents =
    agentIds.length > 0
      ? await prisma.agent.findMany({
          where: { id: { in: agentIds } },
          select: { id: true, name: true },
        })
      : [];
  const agentNameById = Object.fromEntries(
    agents.map((a) => [a.id, String(a.name || "").trim() || "AI"]),
  ) as Record<string, string>;

  const conversations: ConversationPreviewClient[] = rows.map((c) => {
    const last = c.messages[0];
    const lastAgentName = last?.agentId ? agentNameById[last.agentId] : null;
    return {
      id: c.id,
      title: c.title,
      archived: Boolean(c.archived),
      updatedAtLabel: c.updatedAt.toLocaleString(),
      forkedFromConversationId: c.forkedFromConversationId,
      forkedFromMessageId: c.forkedFromMessageId,
      messageCount: c._count.messages,
      lastMessage: last
        ? {
            role: last.role,
            content: last.content,
            agentName: lastAgentName,
          }
        : null,
    };
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight">Chats</h1>
          <p className="text-sm text-white/70">Your recent conversations (latest activity first).</p>
        </div>
        <NewConversationButton />
      </div>

      <ChatsClient initialConversations={conversations} />
    </div>
  );
}


