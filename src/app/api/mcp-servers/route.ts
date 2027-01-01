import { createMcpServer, listMcpServers } from "@/lib/repos/mcpServers";

export const runtime = "nodejs";

export async function GET() {
  return Response.json({ servers: await listMcpServers() });
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  try {
    return Response.json({ server: await createMcpServer(body) }, { status: 201 });
  } catch (err) {
    return new Response(err instanceof Error ? err.message : "Could not add the server", { status: 400 });
  }
}
