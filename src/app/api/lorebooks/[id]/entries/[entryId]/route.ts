import { deleteLorebookEntry, updateLorebookEntry } from "@/lib/repos/lorebooks";

export const runtime = "nodejs";

type Context = { params: Promise<{ id: string; entryId: string }> };

export async function PATCH(request: Request, { params }: Context) {
  const { id, entryId } = await params;
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  return Response.json({ entry: await updateLorebookEntry(id, entryId, body) });
}

export async function DELETE(_request: Request, { params }: Context) {
  const { id, entryId } = await params;
  await deleteLorebookEntry(id, entryId);
  return new Response(null, { status: 204 });
}
