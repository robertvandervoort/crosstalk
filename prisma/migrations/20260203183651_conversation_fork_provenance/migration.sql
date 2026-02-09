-- AlterTable
ALTER TABLE "public"."Conversation" ADD COLUMN     "forkedFromConversationId" TEXT,
ADD COLUMN     "forkedFromMessageId" TEXT;

-- CreateIndex
CREATE INDEX "Conversation_forkedFromConversationId_idx" ON "public"."Conversation"("forkedFromConversationId");

-- CreateIndex
CREATE INDEX "Conversation_forkedFromMessageId_idx" ON "public"."Conversation"("forkedFromMessageId");

-- AddForeignKey
ALTER TABLE "public"."Conversation" ADD CONSTRAINT "Conversation_forkedFromConversationId_fkey" FOREIGN KEY ("forkedFromConversationId") REFERENCES "public"."Conversation"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."Conversation" ADD CONSTRAINT "Conversation_forkedFromMessageId_fkey" FOREIGN KEY ("forkedFromMessageId") REFERENCES "public"."Message"("id") ON DELETE SET NULL ON UPDATE CASCADE;
