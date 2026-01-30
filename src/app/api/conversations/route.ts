import { prisma } from "@/lib/db";

export const runtime = "nodejs";

export async function GET() {
  const conversations = await prisma.conversation.findMany({
    orderBy: { updatedAt: "desc" },
    take: 50,
  });
  return Response.json({ conversations });
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const title = body.title ? String(body.title) : null;

  const conversation = await prisma.conversation.create({
    data: {
      title,
    },
  });

  // Initialize per-conversation participants from enabled agents (default order).
  const agents = await prisma.agent.findMany({
    where: { enabled: true, endpoint: { enabled: true } },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
  });
  if (agents.length) {
    await prisma.conversationParticipant.createMany({
      data: agents.map((a, idx) => ({
        conversationId: conversation.id,
        agentId: a.id,
        active: true,
        sortOrder: idx,
      })),
      skipDuplicates: true,
    });
  }

  return Response.json({ conversation }, { status: 201 });
}


