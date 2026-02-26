import { prisma } from "@/lib/db";
import {
  getConversationParticipants,
  setConversationParticipants,
} from "@/lib/repos/conversationParticipants";

export const runtime = "nodejs";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: conversationId } = await params;

  const convo = await prisma.conversation.findUnique({ where: { id: conversationId } });
  if (!convo) return new Response("Not found", { status: 404 });

  const url = new URL(request.url);
  const availableOffset = url.searchParams.get("availableOffset") ?? "0";
  const availableLimit = url.searchParams.get("availableLimit") ?? "5";

  const data = await getConversationParticipants(conversationId, {
    includeAvailable: true,
    available: {
      offset: Number(availableOffset),
      limit: Number(availableLimit),
    },
  });
  return Response.json(data);
}

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: conversationId } = await params;

  const convo = await prisma.conversation.findUnique({ where: { id: conversationId } });
  if (!convo) return new Response("Not found", { status: 404 });

  const url = new URL(request.url);
  const availableOffset = url.searchParams.get("availableOffset") ?? "0";
  const availableLimit = url.searchParams.get("availableLimit") ?? "5";

  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const activeAgentIds = Array.isArray(body.activeAgentIds)
    ? body.activeAgentIds.map(String)
    : [];

  await setConversationParticipants({
    conversationId,
    activeAgentIds,
  });

  const data = await getConversationParticipants(conversationId, {
    includeAvailable: true,
    available: {
      offset: Number(availableOffset),
      limit: Number(availableLimit),
    },
  });
  return Response.json(data);
}


