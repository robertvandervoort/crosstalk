import { prisma } from "@/lib/db";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const includeArchivedRaw = (url.searchParams.get("includeArchived") ?? "").trim();
  const includeArchived =
    includeArchivedRaw === "1" ||
    includeArchivedRaw.toLowerCase() === "true" ||
    includeArchivedRaw.toLowerCase() === "yes";

  const conversations = await prisma.conversation.findMany({
    where: includeArchived ? {} : { archived: false },
    orderBy: { updatedAt: "desc" },
    take: 50,
    select: {
      id: true,
      title: true,
      archived: true,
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
      conversations
        .flatMap((c) => c.messages)
        .map((m) => m.agentId)
        .filter(Boolean) as string[],
    ),
  );
  const agents =
    agentIds.length > 0
      ? await prisma.agent.findMany({ where: { id: { in: agentIds } }, select: { id: true, name: true } })
      : [];
  const agentNameById = Object.fromEntries(
    agents.map((a) => [a.id, String(a.name || "").trim() || "AI"]),
  ) as Record<string, string>;

  const withPreview = conversations.map((c) => {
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

  return Response.json({ conversations: withPreview });
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const titleRaw = body.title === null || body.title === undefined ? "" : String(body.title);
  const titleTrimmed = titleRaw.trim();
  const titleCollapsed = titleTrimmed.replace(/\s+/g, " ").trim();
  const title = titleCollapsed ? titleCollapsed.slice(0, 200) : null;

  const conversation = await prisma.conversation.create({
    data: {
      title,
    },
  });

  return Response.json({ conversation }, { status: 201 });
}


