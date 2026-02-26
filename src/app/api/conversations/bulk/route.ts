import { prisma } from "@/lib/db";

export const runtime = "nodejs";

type BulkAction = "archive" | "delete";

function parseIdList(value: unknown, limit: number): string[] {
  if (!Array.isArray(value)) return [];
  const ids = value
    .map((v) => String(v).trim())
    .filter(Boolean);
  return Array.from(new Set(ids)).slice(0, limit);
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const action = String(body.action ?? "").trim() as BulkAction | string;
  const conversationIds = parseIdList(body.conversationIds, 200);

  if (action !== "archive" && action !== "delete") {
    return new Response("Unsupported action", { status: 400 });
  }

  if (conversationIds.length === 0) {
    return Response.json({ ok: true, action, count: 0 });
  }

  if (action === "archive") {
    const result = await prisma.conversation.updateMany({
      where: { id: { in: conversationIds } },
      data: { archived: true },
    });
    return Response.json({ ok: true, action, count: result.count });
  }

  const result = await prisma.conversation.deleteMany({
    where: { id: { in: conversationIds } },
  });
  return Response.json({ ok: true, action, count: result.count });
}

