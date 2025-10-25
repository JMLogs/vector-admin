-- Embeddings migration v1
-- Create enum for read path
DO $$ BEGIN
  CREATE TYPE "EmbeddingReadPath" AS ENUM ('LEGACY','DUAL','NEW');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

-- Add columns with defaults
ALTER TABLE "organization_workspaces"
  ADD COLUMN IF NOT EXISTS "embeddingModel" TEXT NOT NULL DEFAULT 'text-embedding-ada-002',
  ADD COLUMN IF NOT EXISTS "embeddingDimension" INTEGER NOT NULL DEFAULT 1536,
  ADD COLUMN IF NOT EXISTS "embeddingReadPath" "EmbeddingReadPath" NOT NULL DEFAULT 'DUAL',
  ADD COLUMN IF NOT EXISTS "backfillProgress" INTEGER NOT NULL DEFAULT 0;

-- Indexes
CREATE INDEX IF NOT EXISTS "organization_workspaces_embedding_model_dim_idx"
  ON "organization_workspaces" ("embeddingModel", "embeddingDimension");
CREATE INDEX IF NOT EXISTS "organization_workspaces_embedding_read_path_idx"
  ON "organization_workspaces" ("embeddingReadPath");
