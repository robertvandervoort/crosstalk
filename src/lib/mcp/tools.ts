import type { McpServer } from "@prisma/client";

import { mcpConnection, readServerTools } from "@/lib/repos/mcpServers";
import type { Tool } from "@/lib/tools/types";

import { callServerTool } from "./client";

/** Model APIs allow letters, digits, _ and - in tool names, up to 64 characters. */
export function toolNameFor(serverName: string, toolName: string): string {
  const clean = (s: string) => s.replace(/[^a-zA-Z0-9_-]+/g, "_").replace(/^_+|_+$/g, "");
  return `${clean(serverName).toLowerCase() || "server"}_${clean(toolName)}`.slice(0, 64);
}

/** The tools of a server that are switched on, ready for a model to use. */
export function mcpTools(server: McpServer): Tool[] {
  return readServerTools(server)
    .filter((t) => server.enabledTools.includes(t.name))
    .map((t) => ({
      name: toolNameFor(server.name, t.name),
      description: t.description,
      inputSchema: t.inputSchema,
      run: (args, signal) => callServerTool(mcpConnection(server), t.name, args, signal),
    }));
}
