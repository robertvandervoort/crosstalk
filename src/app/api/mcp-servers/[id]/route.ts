import { deleteMcpServer, updateMcpServer } from "@/lib/repos/mcpServers";

export const runtime = "nodejs";

type Context = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, { params }: Context) {
  const { id } = await params;
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  try {
    return Response.json({ server: await updateMcpServer(id, body) });
  } catch (err) {
    return new Response(err instanceof Error ? err.message : "Could not save", { status: 400 });
  }
}

export async function DELETE(_request: Request, { params }: Context) {
  const { id } = await params;
  await deleteMcpServer(id);
  return new Response(null, { status: 204 });
}
