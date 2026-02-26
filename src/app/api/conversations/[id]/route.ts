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
  if (body.title !== undefined) {
    const raw = body.title === null ? "" : String(body.title);
    const trimmed = raw.trim();
    const collapsed = trimmed.replace(/\s+/g, " ").trim();
    patch.title = collapsed ? collapsed.slice(0, 200) : null;
  }
  if (body.scenarioId !== undefined)
    patch.scenarioId = body.scenarioId ? String(body.scenarioId) : null;
  if (body.archived !== undefined) {
    if (typeof body.archived === "boolean") {
      patch.archived = body.archived;
    } else if (typeof body.archived === "number") {
      patch.archived = body.archived !== 0;
    } else if (typeof body.archived === "string") {
      const v = body.archived.trim().toLowerCase();
      if (v === "true" || v === "1" || v === "yes") patch.archived = true;
      if (v === "false" || v === "0" || v === "no") patch.archived = false;
    }
  }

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


