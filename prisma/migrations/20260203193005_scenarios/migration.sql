-- AlterTable
ALTER TABLE "public"."Conversation" ADD COLUMN     "scenarioId" TEXT;

-- CreateTable
CREATE TABLE "public"."Scenario" (
    "id" TEXT NOT NULL,
    "scenarioName" TEXT NOT NULL,
    "scenarioText" TEXT NOT NULL DEFAULT '',
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Scenario_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Scenario_enabled_sortOrder_idx" ON "public"."Scenario"("enabled", "sortOrder");

-- CreateIndex
CREATE INDEX "Conversation_scenarioId_idx" ON "public"."Conversation"("scenarioId");

-- AddForeignKey
ALTER TABLE "public"."Conversation" ADD CONSTRAINT "Conversation_scenarioId_fkey" FOREIGN KEY ("scenarioId") REFERENCES "public"."Scenario"("id") ON DELETE SET NULL ON UPDATE CASCADE;
