import { getEndpointForUse } from "@/lib/repos/endpoints";
import { createAdapterForEndpoint } from "@/lib/providers";

export const runtime = "nodejs";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  try {
    const { endpoint, apiKey } = await getEndpointForUse(id);
    const adapter = createAdapterForEndpoint({ endpoint, apiKey });
    const models = await adapter.listModels();
    return Response.json({ models });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to load models";
    const status = message === "Endpoint not found" ? 404 : 502;
    return new Response(message, { status });
  }
}


