-- CreateEnum
CREATE TYPE "ConversationSummaryTrigger" AS ENUM ('MANUAL', 'AUTO');

-- CreateTable
CREATE TABLE "ConversationSummary" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "upToMessageId" TEXT NOT NULL,
    "trigger" "ConversationSummaryTrigger" NOT NULL,
    "content" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "systemEndpointId" TEXT,
    "systemModel" TEXT,

    CONSTRAINT "ConversationSummary_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ConversationSummary_conversationId_upToMessageId_key" ON "ConversationSummary"("conversationId", "upToMessageId");

-- CreateIndex
CREATE INDEX "ConversationSummary_conversationId_createdAt_idx" ON "ConversationSummary"("conversationId", "createdAt");

-- CreateIndex
CREATE INDEX "ConversationSummary_upToMessageId_idx" ON "ConversationSummary"("upToMessageId");

-- AddForeignKey
ALTER TABLE "ConversationSummary" ADD CONSTRAINT "ConversationSummary_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConversationSummary" ADD CONSTRAINT "ConversationSummary_upToMessageId_fkey" FOREIGN KEY ("upToMessageId") REFERENCES "Message"("id") ON DELETE CASCADE ON UPDATE CASCADE;

