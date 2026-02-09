-- CreateTable
CREATE TABLE "Agent" (
    "id" TEXT NOT NULL,
    "endpointId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "characterDescription" TEXT NOT NULL DEFAULT '',
    "systemPrompt" TEXT NOT NULL DEFAULT '',
    "selectedModel" TEXT,
    "contextWindowTokens" INTEGER,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Agent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Agent_enabled_sortOrder_idx" ON "Agent"("enabled", "sortOrder");

-- CreateIndex
CREATE INDEX "Agent_endpointId_idx" ON "Agent"("endpointId");

-- AddForeignKey
ALTER TABLE "Agent" ADD CONSTRAINT "Agent_endpointId_fkey" FOREIGN KEY ("endpointId") REFERENCES "Endpoint"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Backfill: create one default Agent per existing Endpoint.
-- We intentionally set Agent.id = Endpoint.id so existing endpoint-based references
-- can be migrated by renaming columns.
INSERT INTO "Agent" (
  "id",
  "endpointId",
  "name",
  "characterDescription",
  "systemPrompt",
  "selectedModel",
  "contextWindowTokens",
  "enabled",
  "sortOrder",
  "createdAt",
  "updatedAt"
)
SELECT
  "id",
  "id" AS "endpointId",
  CASE WHEN COALESCE("agentName", '') <> '' THEN "agentName" ELSE "name" END AS "name",
  COALESCE("characterDescription", '') AS "characterDescription",
  COALESCE("systemPrompt", '') AS "systemPrompt",
  "selectedModel",
  "contextWindowTokens",
  COALESCE("enabled", true) AS "enabled",
  COALESCE("sortOrder", 0) AS "sortOrder",
  COALESCE("createdAt", CURRENT_TIMESTAMP) AS "createdAt",
  COALESCE("updatedAt", CURRENT_TIMESTAMP) AS "updatedAt"
FROM "Endpoint";

-- ConversationParticipant: change endpointId -> agentId and update constraints.
ALTER TABLE "ConversationParticipant" DROP CONSTRAINT "ConversationParticipant_endpointId_fkey";
DROP INDEX "ConversationParticipant_conversationId_endpointId_key";
DROP INDEX "ConversationParticipant_conversationId_active_sortOrder_idx";

ALTER TABLE "ConversationParticipant" RENAME COLUMN "endpointId" TO "agentId";

CREATE UNIQUE INDEX "ConversationParticipant_conversationId_agentId_key"
ON "ConversationParticipant"("conversationId", "agentId");

CREATE INDEX "ConversationParticipant_conversationId_active_sortOrder_idx"
ON "ConversationParticipant"("conversationId", "active", "sortOrder");

ALTER TABLE "ConversationParticipant" ADD CONSTRAINT "ConversationParticipant_agentId_fkey"
FOREIGN KEY ("agentId") REFERENCES "Agent"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Message: add agentId and backfill from existing endpointId (assistant messages).
ALTER TABLE "Message" ADD COLUMN "agentId" TEXT;
UPDATE "Message"
SET "agentId" = "endpointId"
WHERE "role" = 'ASSISTANT' AND "endpointId" IS NOT NULL;

CREATE INDEX "Message_agentId_createdAt_idx" ON "Message"("agentId", "createdAt");
ALTER TABLE "Message" ADD CONSTRAINT "Message_agentId_fkey"
FOREIGN KEY ("agentId") REFERENCES "Agent"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Endpoint: remove persona + model fields (now live on Agent).
ALTER TABLE "Endpoint" DROP COLUMN "agentName";
ALTER TABLE "Endpoint" DROP COLUMN "characterDescription";
ALTER TABLE "Endpoint" DROP COLUMN "systemPrompt";
ALTER TABLE "Endpoint" DROP COLUMN "selectedModel";
ALTER TABLE "Endpoint" DROP COLUMN "contextWindowTokens";


