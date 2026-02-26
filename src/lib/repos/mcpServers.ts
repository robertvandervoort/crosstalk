import type { McpAuthType, McpServer, McpTransportType } from "@prisma/client";

import { prisma } from "@/lib/db";
import { decryptSecret, encryptSecret } from "@/lib/crypto/secrets";

export type McpToolDefinition = {
  name: string;
  description?: string;
  inputSchema?: unknown;
};

export type McpServerPublic = {
  id: string;
  name: string;
  transport: McpTransportType;
  baseUrl: string | null;
  enabled: boolean;
  sortOrder: number;
  createdAt: Date;
  updatedAt: Date;

  authType: McpAuthType;
  headerName: string | null;
  hasAuthSecret: boolean;

  instructions: string | null;
  tools: McpToolDefinition[];
  toolsUpdatedAt: Date | null;
};

export type McpServerCreateInput = {
  name: string;
  transport?: McpTransportType;
  baseUrl?: string | null;
  command?: string | null;
  args?: string[] | null;
  enabled?: boolean;
  sortOrder?: number;

  authType?: McpAuthType;
  headerName?: string | null;
  authSecret?: string | null;

  // Optional: cached discovery (set on create/connect)
  instructions?: string | null;
  tools?: McpToolDefinition[] | null;
  toolsUpdatedAt?: Date | null;
};

export type McpServerUpdateInput = Partial<McpServerCreateInput>;

function toPublic(row: McpServer): McpServerPublic {
  const hasAuthSecret = Boolean(row.authCiphertext && row.authNonce && row.authTag);
  const tools = Array.isArray(row.toolsJson) ? (row.toolsJson as any[]) : [];
  const normalizedTools: McpToolDefinition[] = tools
    .map((t) => ({
      name: typeof t?.name === "string" ? t.name : "",
      description: typeof t?.description === "string" ? t.description : undefined,
      inputSchema: t?.inputSchema ?? undefined,
    }))
    .filter((t) => t.name.trim());

  return {
    id: row.id,
    name: row.name,
    transport: row.transport,
    baseUrl: row.baseUrl ?? null,
    enabled: row.enabled,
    sortOrder: row.sortOrder,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,

    authType: row.authType,
    headerName: row.headerName ?? null,
    hasAuthSecret,

    instructions: row.instructions ?? null,
    tools: normalizedTools,
    toolsUpdatedAt: row.toolsUpdatedAt ?? null,
  };
}

function getDecryptedAuthSecret(row: McpServer): string | null {
  if (!row.authCiphertext || !row.authNonce || !row.authTag) return null;
  return decryptSecret({
    ciphertext: row.authCiphertext,
    nonce: row.authNonce,
    authTag: row.authTag,
  });
}

export async function listMcpServersPublic(): Promise<McpServerPublic[]> {
  const rows = await prisma.mcpServer.findMany({
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
  });
  return rows.map(toPublic);
}

export async function getMcpServerPublic(id: string): Promise<McpServerPublic | null> {
  const row = await prisma.mcpServer.findUnique({ where: { id } });
  return row ? toPublic(row) : null;
}

export async function createMcpServer(input: McpServerCreateInput): Promise<McpServerPublic> {
  const name = String(input.name ?? "").trim();
  if (!name) throw new Error("Server name is required");

  const transport = input.transport ?? ("HTTP" as McpTransportType);
  const baseUrl = input.baseUrl ? String(input.baseUrl).trim() : "";
  const command = input.command ? String(input.command).trim() : "";
  const args = Array.isArray(input.args) ? input.args.map((a) => String(a)) : null;

  const authType = (input.authType ?? "NONE") as McpAuthType;
  const headerName = input.headerName ? String(input.headerName).trim() : "";
  const authSecret = input.authSecret?.trim() ? input.authSecret.trim() : null;
  const encrypted = authSecret ? encryptSecret(authSecret) : null;

  const row = await prisma.mcpServer.create({
    data: {
      name,
      transport,
      baseUrl: baseUrl || null,
      command: command || null,
      argsJson: args ? (args as any) : null,
      enabled: input.enabled ?? true,
      sortOrder: input.sortOrder ?? 0,
      authType,
      headerName: headerName || null,
      authCiphertext: encrypted?.ciphertext,
      authNonce: encrypted?.nonce,
      authTag: encrypted?.authTag,
      instructions: input.instructions?.trim() ? String(input.instructions).trim() : null,
      toolsJson: Array.isArray(input.tools) ? (input.tools as any) : null,
      toolsUpdatedAt: input.toolsUpdatedAt ?? null,
    } as any,
  });

  return toPublic(row);
}

export async function updateMcpServer(id: string, patch: McpServerUpdateInput): Promise<McpServerPublic> {
  const data: Record<string, unknown> = {};

  if (patch.name !== undefined) data.name = String(patch.name ?? "").trim();
  if (patch.transport !== undefined) data.transport = patch.transport;
  if (patch.baseUrl !== undefined) data.baseUrl = patch.baseUrl ? String(patch.baseUrl).trim() : null;
  if (patch.command !== undefined) data.command = patch.command ? String(patch.command).trim() : null;
  if (patch.args !== undefined) {
    const args = Array.isArray(patch.args) ? patch.args.map((a) => String(a)) : null;
    data.argsJson = args ? (args as any) : null;
  }
  if (patch.enabled !== undefined) data.enabled = Boolean(patch.enabled);
  if (patch.sortOrder !== undefined) data.sortOrder = Number(patch.sortOrder);

  if (patch.authType !== undefined) data.authType = patch.authType;
  if (patch.headerName !== undefined)
    data.headerName = patch.headerName ? String(patch.headerName).trim() : null;

  if ("authSecret" in patch) {
    const authSecret = patch.authSecret?.trim() ? patch.authSecret.trim() : null;
    if (!authSecret) {
      data.authCiphertext = null;
      data.authNonce = null;
      data.authTag = null;
    } else {
      const encrypted = encryptSecret(authSecret);
      data.authCiphertext = encrypted.ciphertext;
      data.authNonce = encrypted.nonce;
      data.authTag = encrypted.authTag;
    }
  }

  const row = await prisma.mcpServer.update({ where: { id }, data: data as any });
  return toPublic(row);
}

export async function deleteMcpServer(id: string): Promise<void> {
  await prisma.mcpServer.delete({ where: { id } });
}

export async function getMcpServerForUse(id: string): Promise<{
  server: McpServer;
  authSecret: string | null;
}> {
  const server = await prisma.mcpServer.findUnique({ where: { id } });
  if (!server) throw new Error("MCP server not found");
  return { server, authSecret: getDecryptedAuthSecret(server) };
}

