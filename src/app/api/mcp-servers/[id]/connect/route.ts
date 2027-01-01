import { connectMcpServer } from "@/lib/repos/mcpServers";

export const runtime = "nodejs";

/** Body: `{ origin }`. Answers `{ server }`, or `{ authorizeUrl }` when the user has to sign in first. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = (await request.json().catch(() => ({}))) as { origin?: unknown };
  try {
    return Response.json(await connectMcpServer(id, String(body.origin ?? "")));
  } catch (err) {
    const message = err instanceof Error ? err.message : "unknown error";
    return new Response(`Could not connect: ${message}`, { status: 502 });
  }
}
