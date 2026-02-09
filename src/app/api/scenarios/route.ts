import { createScenario, listScenariosPublic } from "@/lib/repos/scenarios";

export const runtime = "nodejs";

export async function GET() {
  const scenarios = await listScenariosPublic();
  return Response.json({ scenarios });
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;

  const scenario = await createScenario({
    scenarioName: typeof body.scenarioName === "string" ? body.scenarioName : "",
    scenarioText: body.scenarioText !== undefined ? String(body.scenarioText ?? "") : null,
    enabled: body.enabled === undefined ? true : Boolean(body.enabled),
    sortOrder: typeof body.sortOrder === "number" ? body.sortOrder : Number(body.sortOrder ?? 0),
  });

  return Response.json({ scenario }, { status: 201 });
}


