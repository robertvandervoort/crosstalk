import { prisma } from "@/lib/db";
import {
  getConversationParticipants,
  setConversationParticipants,
} from "@/lib/repos/conversationParticipants";

export const runtime = "nodejs";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: conversationId } = await params;

  const convo = await prisma.conversation.findUnique({ where: { id: conversationId } });
  if (!convo) return new Response("Not found", { status: 404 });

  const data = await getConversationParticipants(conversationId);
  return Response.json(data);
}

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: conversationId } = await params;

  const convo = await prisma.conversation.findUnique({ where: { id: conversationId } });
  if (!convo) return new Response("Not found", { status: 404 });

  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const activeAgentIds = Array.isArray(body.activeAgentIds)
    ? body.activeAgentIds.map(String)
    : [];
  const availableAgentIds = Array.isArray(body.availableAgentIds)
    ? body.availableAgentIds.map(String)
    : [];

  await setConversationParticipants({
    conversationId,
    activeAgentIds,
    availableAgentIds,
  });

  const data = await getConversationParticipants(conversationId);
  return Response.json(data);
}


