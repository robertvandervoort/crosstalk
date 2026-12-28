import { createLorebookEntry } from "@/lib/repos/lorebooks";

export const runtime = "nodejs";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  return Response.json({ entry: await createLorebookEntry(id, body) }, { status: 201 });
}
