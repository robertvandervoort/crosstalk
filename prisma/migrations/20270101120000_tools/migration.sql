-- The unmerged "MCP" branch already made tables with these names. Where it has been used, set them
-- aside here; the end of this file copies their contents into the new ones.
DO $$
BEGIN
  IF to_regclass('"AgentMcpTool"') IS NOT NULL THEN
    ALTER TABLE "McpServer" RENAME TO "OldMcpServer";
    ALTER TABLE "AgentMcpServer" RENAME TO "OldAgentMcpServer";
    ALTER TABLE "AgentMcpTool" RENAME TO "OldAgentMcpTool";
    ALTER INDEX "McpServer_pkey" RENAME TO "OldMcpServer_pkey";
    ALTER INDEX "AgentMcpServer_pkey" RENAME TO "OldAgentMcpServer_pkey";
    ALTER INDEX "AgentMcpServer_mcpServerId_idx" RENAME TO "OldAgentMcpServer_mcpServerId_idx";
  END IF;
END $$;

-- Tools an agent used while writing a reply.
ALTER TABLE "Message" ADD COLUMN "toolCalls" JSONB;

-- Built-in time and date tools.
ALTER TABLE "Agent" ADD COLUMN "clock" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "McpServer" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "instructions" TEXT NOT NULL DEFAULT '',
    "tools" JSONB NOT NULL DEFAULT '[]',
    "enabledTools" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "connectedAt" TIMESTAMP(3),
    "authCiphertext" BYTEA,
    "authNonce" BYTEA,
    "authTag" BYTEA,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "McpServer_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "AgentMcpServer" (
    "agentId" TEXT NOT NULL,
    "mcpServerId" TEXT NOT NULL,

    CONSTRAINT "AgentMcpServer_pkey" PRIMARY KEY ("agentId","mcpServerId")
);

CREATE INDEX "AgentMcpServer_mcpServerId_idx" ON "AgentMcpServer"("mcpServerId");

ALTER TABLE "AgentMcpServer" ADD CONSTRAINT "AgentMcpServer_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "Agent"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AgentMcpServer" ADD CONSTRAINT "AgentMcpServer_mcpServerId_fkey" FOREIGN KEY ("mcpServerId") REFERENCES "McpServer"("id") ON DELETE CASCADE ON UPDATE CASCADE;

DO $$
BEGIN
  IF to_regclass('"OldAgentMcpTool"') IS NOT NULL THEN
    -- Servers run as a local program are not supported. A secret sent in a header of its own
    -- cannot be used either, so it stays behind in the old table.
    INSERT INTO "McpServer" ("id", "name", "url", "enabled", "instructions", "tools", "enabledTools",
      "connectedAt", "authCiphertext", "authNonce", "authTag", "createdAt", "updatedAt")
    SELECT s."id", s."name", s."baseUrl", s."enabled", COALESCE(s."instructions", ''),
      COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'name', t->>'name',
          'description', COALESCE(t->>'description', ''),
          'inputSchema', COALESCE(NULLIF(t->'inputSchema', 'null'::jsonb), '{"type": "object"}'::jsonb),
          'readOnly', false))
        FROM jsonb_array_elements(CASE jsonb_typeof(s."toolsJson") WHEN 'array' THEN s."toolsJson" ELSE '[]' END) t
        WHERE t->>'name' <> ''
      ), '[]'),
      -- Tools used to be chosen per agent and are now chosen per server.
      ARRAY(
        SELECT DISTINCT t."toolName" FROM "OldAgentMcpTool" t
        JOIN "OldAgentMcpServer" l ON l."id" = t."agentMcpServerId"
        WHERE l."mcpServerId" = s."id" AND l."enabled"
      ),
      s."toolsUpdatedAt",
      CASE WHEN s."authType"::text = 'BEARER' THEN s."authCiphertext" END,
      CASE WHEN s."authType"::text = 'BEARER' THEN s."authNonce" END,
      CASE WHEN s."authType"::text = 'BEARER' THEN s."authTag" END,
      s."createdAt", s."updatedAt"
    FROM "OldMcpServer" s
    WHERE s."transport"::text = 'HTTP' AND s."baseUrl" IS NOT NULL;

    INSERT INTO "AgentMcpServer" ("agentId", "mcpServerId")
    SELECT l."agentId", l."mcpServerId" FROM "OldAgentMcpServer" l
    JOIN "McpServer" s ON s."id" = l."mcpServerId"
    WHERE l."enabled";

    -- That branch saved tool results as messages with a role that no longer exists.
    UPDATE "Message" SET "role" = 'SYSTEM' WHERE "role"::text = 'TOOL';
  END IF;
END $$;
