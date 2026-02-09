-- AlterTable
ALTER TABLE "public"."Agent" ADD COLUMN     "maxResponseTokens" INTEGER,
ADD COLUMN     "temperature" DOUBLE PRECISION;
