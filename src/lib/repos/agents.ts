import type { EndpointProviderType, Prisma } from "@prisma/client";

import { prisma } from "@/lib/db";
import { clampContext, clampResponse, readTokens, storedModelContext } from "@/lib/llm/limits";

/** Character card fields that are edited together with the agent. */
export type AgentCharacterFields = {
  nickname: string | null;
  exampleDialogue: string;
  postHistoryInstructions: string;
  greetings: string[];
  groupGreetings: string[];
  creatorNotes: string;
  tags: string[];
  defaultScenarioId: string | null;
};

export type AgentPublic = AgentCharacterFields & {
  id: string;
  endpointId: string;
  name: string;
  characterDescription: string;
  systemPrompt: string;
  selectedModel: string | null;
  /** The agent's own limit. Null means the model's maximum. */
  contextWindowTokens: number | null;
  /** The model's maximum, or null when the server does not say. */
  modelContextTokens: number | null;
  temperature: number | null;
  maxResponseTokens: number | null;
  voice: string | null;
  clock: boolean;
  mcpServerIds: string[];
  enabled: boolean;
  sortOrder: number;
  createdAt: Date;
  updatedAt: Date;
  sourceFormat: string | null;
  /** Changes with the portrait, so it doubles as a cache key. Null when there is none. */
  avatarVersion: number | null;
  lorebookIds: string[];
  endpoint: {
    id: string;
    name: string;
    providerType: EndpointProviderType;
    baseUrl: string | null;
    enabled: boolean;
  };
};

export type AgentCreateInput = Partial<AgentCharacterFields> & {
  lorebookIds?: string[];
  endpointId: string;
  name: string;
  characterDescription?: string | null;
  systemPrompt?: string | null;
  selectedModel?: string | null;
  contextWindowTokens?: number | null;
  temperature?: number | null;
  maxResponseTokens?: number | null;
  voice?: string | null;
  clock?: boolean;
  mcpServerIds?: string[];
  enabled?: boolean;
  sortOrder?: number;
};

export type AgentUpdateInput = Partial<AgentCreateInput>;

// Image bytes and the original card can be large, so neither is loaded here.
const publicQuery = {
  omit: { sourceCard: true },
  include: {
    endpoint: true,
    avatar: { select: { updatedAt: true } },
    lorebooks: { select: { lorebookId: true }, orderBy: { sortOrder: "asc" } },
    mcpServers: { select: { mcpServerId: true } },
  },
} satisfies Prisma.AgentDefaultArgs;

/** Reads character fields from a request body, skipping any that are absent. */
export function readCharacterFields(
  body: Record<string, unknown>,
): Partial<AgentCharacterFields> & { lorebookIds?: string[] } {
  const out: Partial<AgentCharacterFields> & { lorebookIds?: string[] } = {};
  const strings = (v: unknown) =>
    Array.isArray(v) ? v.map((s) => String(s).trim()).filter(Boolean) : [];
  if (body.nickname !== undefined) out.nickname = String(body.nickname ?? "").trim() || null;
  if (body.defaultScenarioId !== undefined)
    out.defaultScenarioId = body.defaultScenarioId ? String(body.defaultScenarioId) : null;
  for (const key of ["exampleDialogue", "postHistoryInstructions", "creatorNotes"] as const)
    if (body[key] !== undefined) out[key] = String(body[key] ?? "");
  for (const key of ["greetings", "groupGreetings", "tags", "lorebookIds"] as const)
    if (body[key] !== undefined) out[key] = strings(body[key]);
  return out;
}

function lorebookLinks(ids: string[]) {
  return Array.from(new Set(ids)).map((lorebookId, sortOrder) => ({ lorebookId, sortOrder }));
}

/** An agent's own limits, kept within what its model can take. */
function ownLimits(agent: {
  contextWindowTokens?: unknown;
  maxResponseTokens?: unknown;
  selectedModel?: string | null;
  endpoint: { modelContextTokens: unknown };
}) {
  const modelMax = storedModelContext(agent.endpoint.modelContextTokens, agent.selectedModel);
  const contextWindowTokens = clampContext(readTokens(agent.contextWindowTokens), modelMax);
  return {
    contextWindowTokens,
    maxResponseTokens: clampResponse(
      readTokens(agent.maxResponseTokens),
      contextWindowTokens ?? modelMax,
    ),
  };
}

function toPublic(agent: Prisma.AgentGetPayload<typeof publicQuery>): AgentPublic {
  return {
    id: agent.id,
    endpointId: agent.endpointId,
    name: agent.name,
    characterDescription: agent.characterDescription,
    systemPrompt: agent.systemPrompt,
    selectedModel: agent.selectedModel,
    modelContextTokens: storedModelContext(agent.endpoint.modelContextTokens, agent.selectedModel),
    temperature: agent.temperature ?? null,
    ...ownLimits(agent),
    voice: agent.voice,
    clock: agent.clock,
    mcpServerIds: agent.mcpServers.map((s) => s.mcpServerId),
    enabled: agent.enabled,
    sortOrder: agent.sortOrder,
    createdAt: agent.createdAt,
    updatedAt: agent.updatedAt,
    nickname: agent.nickname,
    exampleDialogue: agent.exampleDialogue,
    postHistoryInstructions: agent.postHistoryInstructions,
    greetings: agent.greetings,
    groupGreetings: agent.groupGreetings,
    creatorNotes: agent.creatorNotes,
    tags: agent.tags,
    defaultScenarioId: agent.defaultScenarioId,
    sourceFormat: agent.sourceFormat,
    avatarVersion: agent.avatar?.updatedAt.getTime() ?? null,
    lorebookIds: agent.lorebooks.map((l) => l.lorebookId),
    endpoint: {
      id: agent.endpoint.id,
      name: agent.endpoint.name,
      providerType: agent.endpoint.providerType,
      baseUrl: agent.endpoint.baseUrl,
      enabled: agent.endpoint.enabled,
    },
  };
}

export async function listAgentsPublic(): Promise<AgentPublic[]> {
  const agents = await prisma.agent.findMany({
    ...publicQuery,
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
  });
  return agents.map(toPublic);
}

export async function getAgentPublic(id: string): Promise<AgentPublic | null> {
  const agent = await prisma.agent.findUnique({
    where: { id },
    ...publicQuery,
  });
  return agent ? toPublic(agent) : null;
}

export async function createAgent(input: AgentCreateInput): Promise<AgentPublic> {
  const endpoint = await prisma.endpoint.findUnique({
    where: { id: input.endpointId },
  });
  if (!endpoint) throw new Error("Endpoint not found");

  const name = input.name.trim();
  if (!name) throw new Error("Agent name is required");

  const agent = await prisma.agent.create({
    data: {
      endpointId: input.endpointId,
      name,
      characterDescription: input.characterDescription?.trim() ?? "",
      systemPrompt: input.systemPrompt ?? "",
      selectedModel: input.selectedModel ?? null,
      ...ownLimits({ ...input, endpoint }),
      temperature: input.temperature ?? null,
      voice: input.voice ?? null,
      clock: input.clock ?? false,
      mcpServers: { create: (input.mcpServerIds ?? []).map((mcpServerId) => ({ mcpServerId })) },
      enabled: input.enabled ?? true,
      sortOrder: input.sortOrder ?? 0,
      nickname: input.nickname ?? null,
      exampleDialogue: input.exampleDialogue ?? "",
      postHistoryInstructions: input.postHistoryInstructions ?? "",
      greetings: input.greetings ?? [],
      groupGreetings: input.groupGreetings ?? [],
      creatorNotes: input.creatorNotes ?? "",
      tags: input.tags ?? [],
      defaultScenarioId: input.defaultScenarioId ?? null,
      lorebooks: { create: lorebookLinks(input.lorebookIds ?? []) },
    },
    ...publicQuery,
  });

  return toPublic(agent);
}

export async function updateAgent(
  id: string,
  patch: AgentUpdateInput,
): Promise<AgentPublic> {
  const data: Record<string, unknown> = {};

  if (patch.endpointId !== undefined) data.endpointId = patch.endpointId;
  if (patch.name !== undefined) data.name = String(patch.name).trim();
  if (patch.characterDescription !== undefined)
    data.characterDescription = String(patch.characterDescription ?? "");
  if (patch.systemPrompt !== undefined) data.systemPrompt = String(patch.systemPrompt ?? "");
  if (patch.selectedModel !== undefined)
    data.selectedModel = patch.selectedModel ? String(patch.selectedModel) : null;
  if (patch.temperature !== undefined)
    data.temperature = patch.temperature === null ? null : Number(patch.temperature);
  if (patch.contextWindowTokens !== undefined || patch.maxResponseTokens !== undefined) {
    const current = await prisma.agent.findUniqueOrThrow({ where: { id }, include: { endpoint: true } });
    const limits = ownLimits({ ...current, ...patch, endpoint: current.endpoint });
    if (patch.contextWindowTokens !== undefined) data.contextWindowTokens = limits.contextWindowTokens;
    if (patch.maxResponseTokens !== undefined) data.maxResponseTokens = limits.maxResponseTokens;
  }
  if (patch.voice !== undefined) data.voice = patch.voice;
  if (patch.clock !== undefined) data.clock = patch.clock;
  if (patch.mcpServerIds !== undefined)
    data.mcpServers = {
      deleteMany: {},
      create: Array.from(new Set(patch.mcpServerIds)).map((mcpServerId) => ({ mcpServerId })),
    };
  if (patch.enabled !== undefined) data.enabled = Boolean(patch.enabled);
  if (patch.sortOrder !== undefined) data.sortOrder = Number(patch.sortOrder);

  const { lorebookIds, ...character } = readCharacterFields(patch);
  Object.assign(data, character);
  if (lorebookIds) data.lorebooks = { deleteMany: {}, create: lorebookLinks(lorebookIds) };

  const agent = await prisma.agent.update({
    where: { id },
    data,
    ...publicQuery,
  });

  return toPublic(agent);
}

export async function deleteAgent(id: string): Promise<void> {
  await prisma.agent.delete({ where: { id } });
}


