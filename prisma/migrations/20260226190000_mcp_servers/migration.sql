-- AlterEnum
ALTER TYPE "MessageRole" ADD VALUE IF NOT EXISTS 'TOOL';

-- CreateEnum
CREATE TYPE "McpTransportType" AS ENUM ('HTTP', 'STDIO');

-- CreateEnum
CREATE TYPE "McpAuthType" AS ENUM ('NONE', 'BEARER', 'HEADER');

-- CreateTable
CREATE TABLE "McpServer" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "transport" "McpTransportType" NOT NULL DEFAULT 'HTTP',
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "baseUrl" TEXT,
    "command" TEXT,
    "argsJson" JSONB,
    "authType" "McpAuthType" NOT NULL DEFAULT 'NONE',
    "headerName" TEXT,
    "authCiphertext" BYTEA,
    "authNonce" BYTEA,
    "authTag" BYTEA,
    "instructions" TEXT,
    "toolsJson" JSONB,
    "toolsUpdatedAt" TIMESTAMP(3),

    CONSTRAINT "McpServer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AgentMcpServer" (
    "id" TEXT NOT NULL,
    "agentId" TEXT NOT NULL,
    "mcpServerId" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AgentMcpServer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AgentMcpTool" (
    "id" TEXT NOT NULL,
    "agentMcpServerId" TEXT NOT NULL,
    "toolName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AgentMcpTool_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "McpServer_enabled_sortOrder_idx" ON "McpServer"("enabled", "sortOrder");

-- CreateIndex
CREATE INDEX "McpServer_transport_idx" ON "McpServer"("transport");

-- CreateIndex
CREATE UNIQUE INDEX "AgentMcpServer_agentId_mcpServerId_key" ON "AgentMcpServer"("agentId", "mcpServerId");

-- CreateIndex
CREATE INDEX "AgentMcpServer_agentId_enabled_sortOrder_idx" ON "AgentMcpServer"("agentId", "enabled", "sortOrder");

-- CreateIndex
CREATE INDEX "AgentMcpServer_mcpServerId_idx" ON "AgentMcpServer"("mcpServerId");

-- CreateIndex
CREATE UNIQUE INDEX "AgentMcpTool_agentMcpServerId_toolName_key" ON "AgentMcpTool"("agentMcpServerId", "toolName");

-- CreateIndex
CREATE INDEX "AgentMcpTool_agentMcpServerId_idx" ON "AgentMcpTool"("agentMcpServerId");

-- AddForeignKey
ALTER TABLE "AgentMcpServer" ADD CONSTRAINT "AgentMcpServer_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "Agent"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgentMcpServer" ADD CONSTRAINT "AgentMcpServer_mcpServerId_fkey" FOREIGN KEY ("mcpServerId") REFERENCES "McpServer"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgentMcpTool" ADD CONSTRAINT "AgentMcpTool_agentMcpServerId_fkey" FOREIGN KEY ("agentMcpServerId") REFERENCES "AgentMcpServer"("id") ON DELETE CASCADE ON UPDATE CASCADE;

