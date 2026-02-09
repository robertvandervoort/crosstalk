import Link from "next/link";

import { prisma } from "@/lib/db";
import { NewConversationButton } from "../new-conversation-button";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type ConversationPreview = {
  id: string;
  title: string | null;
  createdAt: Date;
  updatedAt: Date;
  forkedFromConversationId: string | null;
  forkedFromMessageId: string | null;
  messageCount: number;
  lastMessage: null | {
    role: "USER" | "ASSISTANT" | "SYSTEM";
    content: string;
    createdAt: Date;
    agentId: string | null;
    agentName: string | null;
  };
};

export default async function ChatsPage() {
  const rows = await prisma.conversation.findMany({
    orderBy: { updatedAt: "desc" },
    take: 50,
    select: {
      id: true,
      title: true,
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

  const conversations: ConversationPreview[] = rows.map((c) => {
    const last = c.messages[0];
    const lastAgentName = last?.agentId ? agentNameById[last.agentId] : null;
    return {
      id: c.id,
      title: c.title,
      createdAt: c.createdAt,
      updatedAt: c.updatedAt,
      forkedFromConversationId: c.forkedFromConversationId,
      forkedFromMessageId: c.forkedFromMessageId,
      messageCount: c._count.messages,
      lastMessage: last
        ? {
            role: last.role,
            content: last.content,
            createdAt: last.createdAt,
            agentId: last.agentId,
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

      {conversations.length === 0 ? (
        <div className="rounded-xl border border-white/10 bg-white/5 p-4 text-sm text-white/70">
          No conversations yet. Create one to get started.
        </div>
      ) : (
        <div className="grid gap-3">
          {conversations.map((c) => {
            const title = (c.title || "").trim() || "Untitled";
            const last = c.lastMessage;
            const preview =
              last?.content?.trim()
                ? last.content.trim().slice(0, 160) + (last.content.trim().length > 160 ? "…" : "")
                : "";
            const speaker =
              last?.role === "ASSISTANT"
                ? last.agentName || "AI"
                : last?.role === "USER"
                  ? "You"
                  : last?.role === "SYSTEM"
                    ? "System"
                    : "";

            return (
              <Link
                key={c.id}
                href={`/chat/${c.id}`}
                className="block rounded-xl border border-white/10 bg-white/5 p-4 hover:bg-white/10"
              >
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="truncate text-sm font-semibold">{title}</h2>
                      {c.forkedFromConversationId ? (
                        <span className="rounded-full border border-white/10 bg-black/20 px-2 py-0.5 text-[11px] text-white/70">
                          Fork
                        </span>
                      ) : null}
                      <span className="rounded-full border border-white/10 bg-black/20 px-2 py-0.5 text-[11px] text-white/60">
                        {c.messageCount} messages
                      </span>
                    </div>
                    {preview ? (
                      <p className="mt-1 line-clamp-2 text-sm text-white/70">
                        <span className="text-white/80">{speaker}:</span> {preview}
                      </p>
                    ) : (
                      <p className="mt-1 text-sm text-white/50">No messages yet</p>
                    )}
                  </div>
                  <div className="shrink-0 text-right text-xs text-white/50">
                    <div>Updated</div>
                    <div className="font-mono">{new Date(c.updatedAt).toLocaleString()}</div>
                  </div>
                </div>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}


