import type {
  Agent,
  AgentMcpServer,
  AgentMcpTool,
  Endpoint,
  EndpointProviderType,
} from "@prisma/client";

import { prisma } from "@/lib/db";

export type AgentPublic = {
  id: string;
  endpointId: string;
  name: string;
  characterDescription: string;
  systemPrompt: string;
  selectedModel: string | null;
  contextWindowTokens: number | null;
  temperature: number | null;
  maxResponseTokens: number | null;
  enabled: boolean;
  sortOrder: number;
  createdAt: Date;
  updatedAt: Date;
  mcpServers: Array<{
    id: string;
    mcpServerId: string;
    enabled: boolean;
    sortOrder: number;
    toolNames: string[];
  }>;
  endpoint: {
    id: string;
    name: string;
    providerType: EndpointProviderType;
    baseUrl: string | null;
    enabled: boolean;
  };
};

export type AgentCreateInput = {
  endpointId: string;
  name: string;
  characterDescription?: string | null;
  systemPrompt?: string | null;
  selectedModel?: string | null;
  contextWindowTokens?: number | null;
  temperature?: number | null;
  maxResponseTokens?: number | null;
  enabled?: boolean;
  sortOrder?: number;
};

export type AgentUpdateInput = Partial<AgentCreateInput>;

function toPublic(
  agent: Agent & { endpoint: Endpoint; mcpServers: Array<AgentMcpServer & { tools: AgentMcpTool[] }> },
): AgentPublic {
  return {
    id: agent.id,
    endpointId: agent.endpointId,
    name: agent.name,
    characterDescription: agent.characterDescription,
    systemPrompt: agent.systemPrompt,
    selectedModel: agent.selectedModel,
    contextWindowTokens: agent.contextWindowTokens,
    temperature: (agent as any).temperature ?? null,
    maxResponseTokens: (agent as any).maxResponseTokens ?? null,
    enabled: agent.enabled,
    sortOrder: agent.sortOrder,
    createdAt: agent.createdAt,
    updatedAt: agent.updatedAt,
    mcpServers: (agent.mcpServers ?? [])
      .slice()
      .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || String(a.id).localeCompare(String(b.id)))
      .map((s) => ({
        id: String(s.id),
        mcpServerId: String(s.mcpServerId),
        enabled: Boolean(s.enabled),
        sortOrder: Number(s.sortOrder ?? 0),
        toolNames: (s.tools ?? [])
          .map((t) => String(t.toolName ?? "").trim())
          .filter(Boolean)
          .sort((a, b) => a.localeCompare(b)),
      })),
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
    include: { endpoint: true, mcpServers: { include: { tools: true } } },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
  });
  return agents.map(toPublic);
}

export async function getAgentPublic(id: string): Promise<AgentPublic | null> {
  const agent = await prisma.agent.findUnique({
    where: { id },
    include: { endpoint: true, mcpServers: { include: { tools: true } } },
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
      contextWindowTokens: input.contextWindowTokens ?? null,
      temperature: input.temperature ?? null,
      maxResponseTokens: input.maxResponseTokens ?? null,
      enabled: input.enabled ?? true,
      sortOrder: input.sortOrder ?? 0,
    },
    include: { endpoint: true, mcpServers: { include: { tools: true } } },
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
  if (patch.contextWindowTokens !== undefined)
    data.contextWindowTokens =
      patch.contextWindowTokens === null ? null : Number(patch.contextWindowTokens);
  if (patch.temperature !== undefined)
    data.temperature = patch.temperature === null ? null : Number(patch.temperature);
  if (patch.maxResponseTokens !== undefined)
    data.maxResponseTokens =
      patch.maxResponseTokens === null ? null : Number(patch.maxResponseTokens);
  if (patch.enabled !== undefined) data.enabled = Boolean(patch.enabled);
  if (patch.sortOrder !== undefined) data.sortOrder = Number(patch.sortOrder);

  const agent = await prisma.agent.update({
    where: { id },
    data,
    include: { endpoint: true, mcpServers: { include: { tools: true } } },
  });

  return toPublic(agent);
}

export async function deleteAgent(id: string): Promise<void> {
  await prisma.agent.delete({ where: { id } });
}


