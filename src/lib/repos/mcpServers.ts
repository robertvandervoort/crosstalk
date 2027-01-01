import crypto from "node:crypto";

import type { McpServer, Prisma } from "@prisma/client";

import { decryptSecret, encryptSecret } from "@/lib/crypto/secrets";
import { prisma } from "@/lib/db";
import { MCP_CALLBACK_PATH, type McpAuth } from "@/lib/mcp/auth";
import {
  describeServer,
  finishSignIn,
  SignInNeeded,
  type McpConnection,
  type McpToolInfo,
} from "@/lib/mcp/client";

export type McpServerPublic = {
  id: string;
  name: string;
  url: string;
  enabled: boolean;
  instructions: string;
  tools: McpToolInfo[];
  enabledTools: string[];
  connectedAt: Date | null;
  access: "none" | "key" | "signed-in";
};

export function readServerTools(server: McpServer): McpToolInfo[] {
  return Array.isArray(server.tools) ? (server.tools as unknown as McpToolInfo[]) : [];
}

function readAuth(server: McpServer): McpAuth {
  if (!server.authCiphertext || !server.authNonce || !server.authTag) return {};
  const secret = decryptSecret({
    ciphertext: server.authCiphertext,
    nonce: server.authNonce,
    authTag: server.authTag,
  });
  try {
    const auth = JSON.parse(secret) as unknown;
    if (auth && typeof auth === "object") return auth as McpAuth;
  } catch {
    // Not JSON: a bare access key, carried over from the old "MCP" branch.
  }
  return { key: secret };
}

function authColumns(auth: McpAuth) {
  const secret = encryptSecret(JSON.stringify(auth));
  return {
    authCiphertext: Buffer.from(secret.ciphertext),
    authNonce: Buffer.from(secret.nonce),
    authTag: Buffer.from(secret.authTag),
  };
}

function toPublic(server: McpServer): McpServerPublic {
  const auth = readAuth(server);
  return {
    id: server.id,
    name: server.name,
    url: server.url,
    enabled: server.enabled,
    instructions: server.instructions,
    tools: readServerTools(server),
    enabledTools: server.enabledTools,
    connectedAt: server.connectedAt,
    access: auth.key ? "key" : auth.tokens ? "signed-in" : "none",
  };
}

export function mcpConnection(server: McpServer): McpConnection {
  return {
    url: server.url,
    auth: readAuth(server),
    saveAuth: async (auth) => {
      await prisma.mcpServer.update({ where: { id: server.id }, data: authColumns(auth) });
    },
  };
}

function readUrl(value: unknown): string {
  let url: URL;
  try {
    url = new URL(String(value ?? "").trim());
  } catch {
    throw new Error("Enter the full address, such as http://localhost:3000/mcp");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:")
    throw new Error("The address has to start with http:// or https://");
  return url.toString();
}

export async function listMcpServers(): Promise<McpServerPublic[]> {
  return (await prisma.mcpServer.findMany({ orderBy: { createdAt: "asc" } })).map(toPublic);
}

export async function createMcpServer(body: Record<string, unknown>): Promise<McpServerPublic> {
  const name = String(body.name ?? "").trim();
  if (!name) throw new Error("Enter a name");
  const key = String(body.key ?? "").trim();
  return toPublic(
    await prisma.mcpServer.create({
      data: { name, url: readUrl(body.url), ...(key ? authColumns({ key }) : {}) },
    }),
  );
}

export async function updateMcpServer(
  id: string,
  body: Record<string, unknown>,
): Promise<McpServerPublic> {
  const data: Record<string, unknown> = {};
  if (body.name !== undefined) {
    data.name = String(body.name ?? "").trim();
    if (!data.name) throw new Error("Enter a name");
  }
  if (body.enabled !== undefined) data.enabled = Boolean(body.enabled);
  if (Array.isArray(body.enabledTools)) data.enabledTools = body.enabledTools.map(String);
  return toPublic(await prisma.mcpServer.update({ where: { id }, data }));
}

export async function deleteMcpServer(id: string): Promise<void> {
  await prisma.mcpServer.delete({ where: { id } });
}

/** Reads the server's tools. New tools start switched on only if the server says they just read. */
async function refreshTools(server: McpServer): Promise<McpServerPublic> {
  const { instructions, tools } = await describeServer(mcpConnection(server));
  const known = new Set(readServerTools(server).map((t) => t.name));
  const enabledTools = tools
    .filter((t) => (known.has(t.name) ? server.enabledTools.includes(t.name) : t.readOnly))
    .map((t) => t.name);
  return toPublic(
    await prisma.mcpServer.update({
      where: { id: server.id },
      data: { instructions, tools: tools as unknown as Prisma.InputJsonValue, enabledTools, connectedAt: new Date() },
    }),
  );
}

/**
 * Connects to a server. When it wants a sign-in, returns the page to open instead.
 * `origin` is the address the user has Crosstalk open at, which the sign-in page returns to.
 */
export async function connectMcpServer(
  id: string,
  origin: string,
): Promise<{ server: McpServerPublic } | { authorizeUrl: string }> {
  const server = await prisma.mcpServer.findUniqueOrThrow({ where: { id } });
  const connection = mcpConnection(server);
  if (!connection.auth.key) {
    const redirectUrl = new URL(MCP_CALLBACK_PATH, origin).toString();
    // A registration is tied to its return address.
    if (connection.auth.redirectUrl !== redirectUrl) delete connection.auth.client;
    connection.auth.redirectUrl = redirectUrl;
    connection.auth.state = `${id}.${crypto.randomBytes(24).toString("base64url")}`;
    await connection.saveAuth(connection.auth);
  }
  try {
    return { server: await refreshTools(await prisma.mcpServer.findUniqueOrThrow({ where: { id } })) };
  } catch (err) {
    if (err instanceof SignInNeeded && err.authorizeUrl) return { authorizeUrl: err.authorizeUrl };
    throw err;
  }
}

/** Handles the return from a sign-in page. Gives back the address Crosstalk is open at. */
export async function completeMcpSignIn(params: {
  state: string;
  code: string | null;
  error: string | null;
}): Promise<{ origin: string; error: string | null }> {
  const server = await prisma.mcpServer.findUnique({ where: { id: params.state.split(".")[0] } });
  const connection = server ? mcpConnection(server) : null;
  const expected = connection?.auth.state;
  if (!server || !connection || !expected || expected !== params.state || !connection.auth.redirectUrl)
    throw new Error("This sign-in is no longer valid. Press Connect again in Settings → Tools.");
  const origin = new URL(connection.auth.redirectUrl).origin;

  delete connection.auth.state;
  await connection.saveAuth(connection.auth);
  if (!params.code) return { origin, error: params.error || "The sign-in was cancelled." };
  try {
    await finishSignIn(connection, params.code);
    await refreshTools(await prisma.mcpServer.findUniqueOrThrow({ where: { id: server.id } }));
    return { origin, error: null };
  } catch (err) {
    return { origin, error: err instanceof Error ? err.message : "The sign-in failed." };
  }
}
