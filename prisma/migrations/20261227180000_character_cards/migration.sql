-- AlterTable
ALTER TABLE "public"."Agent" ADD COLUMN     "creatorNotes" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "defaultScenarioId" TEXT,
ADD COLUMN     "exampleDialogue" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "greetings" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "groupGreetings" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "nickname" TEXT,
ADD COLUMN     "postHistoryInstructions" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "sourceCard" JSONB,
ADD COLUMN     "sourceFormat" TEXT,
ADD COLUMN     "tags" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- CreateTable
CREATE TABLE "public"."AgentAvatar" (
    "agentId" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "data" BYTEA NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AgentAvatar_pkey" PRIMARY KEY ("agentId")
);

-- CreateTable
CREATE TABLE "public"."Lorebook" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "isGlobal" BOOLEAN NOT NULL DEFAULT false,
    "scanDepth" INTEGER,
    "tokenBudget" INTEGER,
    "recursiveScanning" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Lorebook_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."LorebookEntry" (
    "id" TEXT NOT NULL,
    "lorebookId" TEXT NOT NULL,
    "name" TEXT NOT NULL DEFAULT '',
    "keys" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "secondaryKeys" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "content" TEXT NOT NULL DEFAULT '',
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "constant" BOOLEAN NOT NULL DEFAULT false,
    "selective" BOOLEAN NOT NULL DEFAULT false,
    "useRegex" BOOLEAN NOT NULL DEFAULT false,
    "caseSensitive" BOOLEAN NOT NULL DEFAULT false,
    "insertionOrder" INTEGER NOT NULL DEFAULT 100,
    "priority" INTEGER,
    "position" TEXT NOT NULL DEFAULT 'before_char',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LorebookEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."AgentLorebook" (
    "agentId" TEXT NOT NULL,
    "lorebookId" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "AgentLorebook_pkey" PRIMARY KEY ("agentId","lorebookId")
);

-- CreateIndex
CREATE INDEX "Lorebook_enabled_isGlobal_idx" ON "public"."Lorebook"("enabled", "isGlobal");

-- CreateIndex
CREATE INDEX "LorebookEntry_lorebookId_insertionOrder_idx" ON "public"."LorebookEntry"("lorebookId", "insertionOrder");

-- CreateIndex
CREATE INDEX "AgentLorebook_lorebookId_idx" ON "public"."AgentLorebook"("lorebookId");

-- CreateIndex
CREATE INDEX "Agent_defaultScenarioId_idx" ON "public"."Agent"("defaultScenarioId");

-- AddForeignKey
ALTER TABLE "public"."Agent" ADD CONSTRAINT "Agent_defaultScenarioId_fkey" FOREIGN KEY ("defaultScenarioId") REFERENCES "public"."Scenario"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."AgentAvatar" ADD CONSTRAINT "AgentAvatar_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "public"."Agent"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."LorebookEntry" ADD CONSTRAINT "LorebookEntry_lorebookId_fkey" FOREIGN KEY ("lorebookId") REFERENCES "public"."Lorebook"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."AgentLorebook" ADD CONSTRAINT "AgentLorebook_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "public"."Agent"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."AgentLorebook" ADD CONSTRAINT "AgentLorebook_lorebookId_fkey" FOREIGN KEY ("lorebookId") REFERENCES "public"."Lorebook"("id") ON DELETE CASCADE ON UPDATE CASCADE;

