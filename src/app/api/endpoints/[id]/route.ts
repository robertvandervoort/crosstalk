import { deleteEndpoint, getEndpointPublic, updateEndpoint } from "@/lib/repos/endpoints";
import { getSystemEndpointSettings } from "@/lib/repos/appSettings";

export const runtime = "nodejs";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const endpoint = await getEndpointPublic(id);
  if (!endpoint) return new Response("Not found", { status: 404 });
  return Response.json({ endpoint });
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;

  // Only include properties that are explicitly present in the request body.
  // This is important for `apiKey`: sending `apiKey: undefined` would be treated
  // as "clear the key" by our repo layer.
  const patch: Record<string, unknown> = {};

  if (body.name !== undefined) patch.name = String(body.name);
  if (body.providerType !== undefined) patch.providerType = body.providerType as any;
  if (body.baseUrl !== undefined)
    patch.baseUrl = body.baseUrl ? String(body.baseUrl) : null;
  if (body.enabled !== undefined) {
    const nextEnabled = Boolean(body.enabled);
    if (!nextEnabled) {
      const system = await getSystemEndpointSettings();
      if (system.endpointId === id) {
        return Response.json(
          {
            error:
              "Cannot disable the System Endpoint. Select a different System Endpoint first.",
          },
          { status: 400 },
        );
      }
    }
    patch.enabled = nextEnabled;
  }
  if (body.sortOrder !== undefined) patch.sortOrder = Number(body.sortOrder);
  if (body.apiKey !== undefined) patch.apiKey = body.apiKey ? String(body.apiKey) : null;

  const endpoint = await updateEndpoint(id, patch as any);

  return Response.json({ endpoint });
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  await deleteEndpoint(id);
  return new Response(null, { status: 204 });
}


