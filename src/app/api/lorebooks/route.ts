import { parseLorebook } from "@/lib/characters/cards";
import { createLorebook, listLorebooks } from "@/lib/repos/lorebooks";

export const runtime = "nodejs";

export async function GET() {
  return Response.json({ lorebooks: await listLorebooks() });
}

/** Creates an empty lorebook from `{ name }`, or imports one from `{ name, source }`. */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const name = String(body.name ?? "").trim();
  if (!name) return new Response("Lorebook name is required", { status: 400 });

  if (body.source === undefined) {
    return Response.json({ lorebook: await createLorebook({ name }) }, { status: 201 });
  }
  const book = parseLorebook(body.source, name);
  if (!book) return new Response("No lorebook entries were found in this file.", { status: 400 });
  return Response.json({ lorebook: await createLorebook(book) }, { status: 201 });
}
