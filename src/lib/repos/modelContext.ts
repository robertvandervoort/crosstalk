import type { Endpoint } from "@prisma/client";

import { prisma } from "@/lib/db";
import { effectiveLimits, storedModelContext, type TokenLimits } from "@/lib/llm/limits";
import { connectToEngine, type ConnectResult } from "@/lib/providers/connect";

import { getEndpointForUse } from "./endpoints";

const LOOKUP_TIMEOUT_MS = 5000;

/** Asks an endpoint for its models and stores how much context each of them takes. */
export async function connectEndpoint(id: string, signal?: AbortSignal): Promise<ConnectResult> {
  const { endpoint, apiKey } = await getEndpointForUse(id);
  const result = await connectToEngine({
    providerType: endpoint.providerType,
    baseUrl: endpoint.baseUrl,
    apiKey,
    signal,
  });
  if (result.ok) {
    // A model is stored without a number too, so that the server is not asked about it again.
    const modelContextTokens = Object.fromEntries(
      result.models.map((m) => [m.id, m.loadedContextTokens ?? m.maxContextTokens ?? null]),
    );
    await prisma.endpoint.updateMany({ where: { id }, data: { modelContextTokens } });
  }
  return result;
}

/** A model's longest context. The server is asked when that has not been done for this model yet. */
export async function getModelContext(
  endpoint: Pick<Endpoint, "id" | "modelContextTokens">,
  model: string | null,
): Promise<number | null> {
  if (!model) return null;
  const stored = endpoint.modelContextTokens;
  if (stored && typeof stored === "object" && model in stored) return storedModelContext(stored, model);
  try {
    const result = await connectEndpoint(endpoint.id, AbortSignal.timeout(LOOKUP_TIMEOUT_MS));
    const found = result.models.find((m) => m.id === model);
    return found?.loadedContextTokens ?? found?.maxContextTokens ?? null;
  } catch {
    return null;
  }
}

/** The limits an agent's next reply is written with. */
export async function getAgentLimits(
  agent: TokenLimits & {
    selectedModel: string | null;
    endpoint: Pick<Endpoint, "id" | "modelContextTokens">;
  },
): Promise<TokenLimits> {
  return effectiveLimits(agent, await getModelContext(agent.endpoint, agent.selectedModel));
}

/** Context of the model that writes summaries and titles. */
export async function getSystemContext(settings: {
  endpointId: string | null;
  selectedModel: string | null;
  loadedContextTokens: number | null;
  maxContextTokens: number | null;
}): Promise<number | null> {
  const known = settings.loadedContextTokens ?? settings.maxContextTokens;
  if (known || !settings.endpointId) return known;
  const endpoint = await prisma.endpoint.findUnique({ where: { id: settings.endpointId } });
  return endpoint && getModelContext(endpoint, settings.selectedModel);
}
