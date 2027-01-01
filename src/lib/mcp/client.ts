import { UnauthorizedError } from "@modelcontextprotocol/sdk/client/auth.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

import { createSignIn, type McpAuth } from "./auth";

export type McpToolInfo = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  /** The server says this tool changes nothing. */
  readOnly: boolean;
};

export type McpConnection = {
  url: string;
  auth: McpAuth;
  saveAuth: (auth: McpAuth) => Promise<void>;
};

const TIMEOUT_MS = 30_000;

/** The server wants the user to sign in. `authorizeUrl` is the page to open, when there is one. */
export class SignInNeeded extends Error {
  constructor(readonly authorizeUrl: string | null) {
    super("Sign-in needed. Open Settings → Tools and press Connect.");
  }
}

function openTransport(connection: McpConnection) {
  const { url, auth, saveAuth } = connection;
  const signIn = auth.key ? null : createSignIn(auth, saveAuth);
  const transport = new StreamableHTTPClientTransport(
    new URL(url),
    signIn
      ? { authProvider: signIn }
      : { requestInit: { headers: { Authorization: `Bearer ${auth.key}` } } },
  );
  return { transport, signIn };
}

async function withClient<T>(
  connection: McpConnection,
  signal: AbortSignal | undefined,
  action: (client: Client) => Promise<T>,
): Promise<T> {
  const { transport, signIn } = openTransport(connection);
  const client = new Client({ name: "crosstalk", version: "0.1.0" });
  try {
    await client.connect(transport, { timeout: TIMEOUT_MS, signal });
    return await action(client);
  } catch (err) {
    if (err instanceof UnauthorizedError) throw new SignInNeeded(signIn?.authorizeUrl ?? null);
    throw err;
  } finally {
    await transport.terminateSession().catch(() => {});
    await client.close().catch(() => {});
  }
}

/** Trades the code from the sign-in page for access. */
export async function finishSignIn(connection: McpConnection, code: string): Promise<void> {
  const { transport } = openTransport(connection);
  await transport.finishAuth(code);
}

export async function describeServer(
  connection: McpConnection,
): Promise<{ instructions: string; tools: McpToolInfo[] }> {
  return withClient(connection, undefined, async (client) => {
    const tools: McpToolInfo[] = [];
    let cursor: string | undefined;
    do {
      const page = await client.listTools({ cursor }, { timeout: TIMEOUT_MS });
      for (const t of page.tools)
        tools.push({
          name: t.name,
          description: t.description ?? "",
          inputSchema: t.inputSchema,
          readOnly: t.annotations?.readOnlyHint === true,
        });
      cursor = page.nextCursor;
    } while (cursor);
    return { instructions: client.getInstructions() ?? "", tools };
  });
}

type ContentPart = { type: string; text?: string; resource?: { text?: string } };

export function readToolResult(result: { content?: unknown; structuredContent?: unknown }): string {
  const parts = Array.isArray(result.content) ? (result.content as ContentPart[]) : [];
  const text = parts
    .map((p) => p.text ?? p.resource?.text ?? `[${p.type}, not shown]`)
    .join("\n\n")
    .trim();
  if (text) return text;
  return result.structuredContent ? JSON.stringify(result.structuredContent) : "(no result)";
}

export async function callServerTool(
  connection: McpConnection,
  name: string,
  args: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<string> {
  return withClient(connection, signal, async (client) => {
    const result = await client.callTool({ name, arguments: args }, undefined, {
      timeout: TIMEOUT_MS,
      signal,
    });
    const text = readToolResult(result as Parameters<typeof readToolResult>[0]);
    if (result.isError) throw new Error(text);
    return text;
  });
}
