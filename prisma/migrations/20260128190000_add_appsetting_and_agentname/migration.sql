-- Add agentName to Endpoint
ALTER TABLE "Endpoint" ADD COLUMN "agentName" TEXT NOT NULL DEFAULT '';

-- Backfill agentName for existing endpoints
UPDATE "Endpoint" SET "agentName" = "name" WHERE "agentName" = '';

-- CreateTable
CREATE TABLE "AppSetting" (
    "key" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AppSetting_pkey" PRIMARY KEY ("key")
);


