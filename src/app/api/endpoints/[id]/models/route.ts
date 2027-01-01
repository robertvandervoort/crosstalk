import { connectEndpoint } from "@/lib/repos/modelContext";

export const runtime = "nodejs";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  try {
    const result = await connectEndpoint(id);
    if (!result.ok) return new Response(result.message, { status: 502 });
    return Response.json({ models: result.models });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to load models";
    const status = message === "Endpoint not found" ? 404 : 502;
    return new Response(message, { status });
  }
}


