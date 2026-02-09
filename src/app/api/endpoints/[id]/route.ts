import { deleteEndpoint, getEndpointPublic, updateEndpoint } from "@/lib/repos/endpoints";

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
  if (body.enabled !== undefined) patch.enabled = Boolean(body.enabled);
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


