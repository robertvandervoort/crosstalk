-- The longest context of each model, as the endpoint's server reports it.
ALTER TABLE "Endpoint" ADD COLUMN "modelContextTokens" JSONB;
