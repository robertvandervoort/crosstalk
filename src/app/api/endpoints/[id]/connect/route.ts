import { connectEndpoint } from "@/lib/repos/modelContext";

export const runtime = "nodejs";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;

  try {
    const result = await connectEndpoint(id, request.signal);
    return Response.json(result, { status: result.ok ? 200 : 502 });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Connect failed";
    return Response.json(
      { ok: false, providerType: "OPENAI_COMPATIBLE", models: [], message },
      { status: message === "Endpoint not found" ? 404 : 502 },
    );
  }
}

