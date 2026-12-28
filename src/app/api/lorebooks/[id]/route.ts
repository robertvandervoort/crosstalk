import { deleteLorebook, updateLorebook } from "@/lib/repos/lorebooks";

export const runtime = "nodejs";

type Context = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, { params }: Context) {
  const { id } = await params;
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  return Response.json({ lorebook: await updateLorebook(id, body) });
}

export async function DELETE(_request: Request, { params }: Context) {
  const { id } = await params;
  await deleteLorebook(id);
  return new Response(null, { status: 204 });
}
