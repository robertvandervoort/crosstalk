import { deleteScenario, getScenarioPublic, updateScenario } from "@/lib/repos/scenarios";

export const runtime = "nodejs";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const scenario = await getScenarioPublic(id);
  if (!scenario) return new Response("Not found", { status: 404 });
  return Response.json({ scenario });
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;

  const patch: Record<string, unknown> = {};
  if (body.scenarioName !== undefined) patch.scenarioName = String(body.scenarioName ?? "");
  if (body.scenarioText !== undefined) patch.scenarioText = String(body.scenarioText ?? "");
  if (body.enabled !== undefined) patch.enabled = Boolean(body.enabled);
  if (body.sortOrder !== undefined) patch.sortOrder = Number(body.sortOrder);

  const scenario = await updateScenario(id, patch as any);
  return Response.json({ scenario });
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  await deleteScenario(id);
  return new Response(null, { status: 204 });
}


