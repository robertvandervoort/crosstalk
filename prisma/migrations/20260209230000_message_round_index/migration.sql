-- AlterTable
ALTER TABLE "Message" ADD COLUMN "roundIndex" INTEGER;

-- CreateIndex
CREATE INDEX "Message_conversationId_roundIndex_idx" ON "Message"("conversationId", "roundIndex");

