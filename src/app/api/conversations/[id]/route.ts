import { prisma } from "@/lib/db";

export const runtime = "nodejs";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;

  const conversation = await prisma.conversation.findUnique({
    where: { id },
    include: {
      scenario: { select: { id: true, scenarioName: true, enabled: true } },
    },
  });
  if (!conversation) return new Response("Not found", { status: 404 });

  return Response.json({ conversation });
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;

  const patch: Record<string, unknown> = {};
  if (body.title !== undefined) patch.title = body.title ? String(body.title) : null;
  if (body.scenarioId !== undefined)
    patch.scenarioId = body.scenarioId ? String(body.scenarioId) : null;

  const conversation = await prisma.conversation.update({
    where: { id },
    data: patch,
    include: {
      scenario: { select: { id: true, scenarioName: true, enabled: true } },
    },
  });

  return Response.json({ conversation });
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  await prisma.conversation.delete({ where: { id } });
  return new Response(null, { status: 204 });
}


