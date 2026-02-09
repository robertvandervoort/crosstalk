import type { Scenario } from "@prisma/client";

import { prisma } from "@/lib/db";

export type ScenarioPublic = {
  id: string;
  scenarioName: string;
  scenarioText: string;
  enabled: boolean;
  sortOrder: number;
  createdAt: Date;
  updatedAt: Date;
};

export type ScenarioCreateInput = {
  scenarioName: string;
  scenarioText?: string | null;
  enabled?: boolean;
  sortOrder?: number;
};

export type ScenarioUpdateInput = Partial<ScenarioCreateInput>;

function toPublic(s: Scenario): ScenarioPublic {
  return {
    id: s.id,
    scenarioName: s.scenarioName,
    scenarioText: s.scenarioText,
    enabled: s.enabled,
    sortOrder: s.sortOrder,
    createdAt: s.createdAt,
    updatedAt: s.updatedAt,
  };
}

export async function listScenariosPublic(): Promise<ScenarioPublic[]> {
  const scenarios = await prisma.scenario.findMany({
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
  });
  return scenarios.map(toPublic);
}

export async function getScenarioPublic(id: string): Promise<ScenarioPublic | null> {
  const scenario = await prisma.scenario.findUnique({ where: { id } });
  return scenario ? toPublic(scenario) : null;
}

export async function createScenario(input: ScenarioCreateInput): Promise<ScenarioPublic> {
  const scenarioName = String(input.scenarioName || "").trim();
  if (!scenarioName) throw new Error("Scenario name is required");

  const scenario = await prisma.scenario.create({
    data: {
      scenarioName,
      scenarioText: input.scenarioText?.trim() ?? "",
      enabled: input.enabled ?? true,
      sortOrder: input.sortOrder ?? 0,
    },
  });

  return toPublic(scenario);
}

export async function updateScenario(
  id: string,
  patch: ScenarioUpdateInput,
): Promise<ScenarioPublic> {
  const data: Record<string, unknown> = {};

  if (patch.scenarioName !== undefined) data.scenarioName = String(patch.scenarioName || "").trim();
  if (patch.scenarioText !== undefined) data.scenarioText = String(patch.scenarioText ?? "");
  if (patch.enabled !== undefined) data.enabled = Boolean(patch.enabled);
  if (patch.sortOrder !== undefined) data.sortOrder = Number(patch.sortOrder);

  const scenario = await prisma.scenario.update({ where: { id }, data });
  return toPublic(scenario);
}

export async function deleteScenario(id: string): Promise<void> {
  await prisma.scenario.delete({ where: { id } });
}


