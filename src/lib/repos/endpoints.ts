import { Prisma, type Endpoint, type EndpointProviderType } from "@prisma/client";

import { prisma } from "@/lib/db";
import { decryptSecret, encryptSecret } from "@/lib/crypto/secrets";

export type EndpointPublic = {
  id: string;
  name: string;
  providerType: EndpointProviderType;
  baseUrl: string | null;
  enabled: boolean;
  sortOrder: number;
  createdAt: Date;
  updatedAt: Date;
  /** Longest context of each model by model id, as far as the server reports it. */
  modelContextTokens: Prisma.JsonValue;
  hasApiKey: boolean;
};

export type EndpointCreateInput = {
  name: string;
  providerType: EndpointProviderType;
  baseUrl?: string | null;
  enabled?: boolean;
  sortOrder?: number;
  apiKey?: string | null;
};

export type EndpointUpdateInput = Partial<EndpointCreateInput>;

function toPublic(endpoint: Endpoint): EndpointPublic {
  const { apiKeyCiphertext, apiKeyNonce, apiKeyTag, ...rest } = endpoint;
  return {
    ...(rest as Omit<EndpointPublic, "hasApiKey">),
    hasApiKey: Boolean(apiKeyCiphertext && apiKeyNonce && apiKeyTag),
  };
}

function getDecryptedApiKey(endpoint: Endpoint): string | null {
  if (!endpoint.apiKeyCiphertext || !endpoint.apiKeyNonce || !endpoint.apiKeyTag)
    return null;
  return decryptSecret({
    ciphertext: endpoint.apiKeyCiphertext,
    nonce: endpoint.apiKeyNonce,
    authTag: endpoint.apiKeyTag,
  });
}

export async function listEndpointsPublic(): Promise<EndpointPublic[]> {
  const endpoints = await prisma.endpoint.findMany({
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
  });
  return endpoints.map(toPublic);
}

export async function getEndpointPublic(
  id: string,
): Promise<EndpointPublic | null> {
  const endpoint = await prisma.endpoint.findUnique({ where: { id } });
  return endpoint ? toPublic(endpoint) : null;
}

export async function createEndpoint(
  input: EndpointCreateInput,
): Promise<EndpointPublic> {
  const apiKey = input.apiKey?.trim() ? input.apiKey.trim() : null;
  const encrypted = apiKey ? encryptSecret(apiKey) : null;

  const endpoint = await prisma.endpoint.create({
    data: {
      name: input.name,
      providerType: input.providerType,
      baseUrl: input.baseUrl ?? null,
      enabled: input.enabled ?? true,
      sortOrder: input.sortOrder ?? 0,
      apiKeyCiphertext: encrypted?.ciphertext,
      apiKeyNonce: encrypted?.nonce,
      apiKeyTag: encrypted?.authTag,
    } as any,
  });

  return toPublic(endpoint);
}

export async function updateEndpoint(
  id: string,
  patch: EndpointUpdateInput,
): Promise<EndpointPublic> {
  const data: Record<string, unknown> = {
    name: patch.name,
    providerType: patch.providerType,
    baseUrl: patch.baseUrl ?? undefined,
    enabled: patch.enabled,
    sortOrder: patch.sortOrder,
  };

  // Another server or another key can mean other models.
  if (patch.providerType !== undefined || patch.baseUrl !== undefined || "apiKey" in patch)
    data.modelContextTokens = Prisma.DbNull;

  if ("apiKey" in patch) {
    const apiKey = patch.apiKey?.trim() ? patch.apiKey.trim() : null;
    if (!apiKey) {
      data.apiKeyCiphertext = null;
      data.apiKeyNonce = null;
      data.apiKeyTag = null;
    } else {
      const encrypted = encryptSecret(apiKey);
      data.apiKeyCiphertext = encrypted.ciphertext;
      data.apiKeyNonce = encrypted.nonce;
      data.apiKeyTag = encrypted.authTag;
    }
  }

  const endpoint = await prisma.endpoint.update({
    where: { id },
    data: data as any,
  });

  return toPublic(endpoint);
}

export async function deleteEndpoint(id: string): Promise<void> {
  await prisma.endpoint.delete({ where: { id } });
}

export async function getEndpointForUse(id: string): Promise<{
  endpoint: Endpoint;
  apiKey: string | null;
}> {
  const endpoint = await prisma.endpoint.findUnique({ where: { id } });
  if (!endpoint) throw new Error("Endpoint not found");

  return { endpoint, apiKey: getDecryptedApiKey(endpoint) };
}


