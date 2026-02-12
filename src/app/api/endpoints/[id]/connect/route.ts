import { getEndpointForUse } from "@/lib/repos/endpoints";
import { connectToEngine } from "@/lib/providers/connect";

export const runtime = "nodejs";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;

  try {
    const { endpoint, apiKey } = await getEndpointForUse(id);
    const result = await connectToEngine({
      providerType: endpoint.providerType,
      baseUrl: endpoint.baseUrl ?? null,
      apiKey,
      signal: request.signal,
    });
    return Response.json(result, { status: result.ok ? 200 : 502 });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Connect failed";
    return Response.json(
      { ok: false, providerType: "OPENAI_COMPATIBLE", models: [], message },
      { status: message === "Endpoint not found" ? 404 : 502 },
    );
  }
}

