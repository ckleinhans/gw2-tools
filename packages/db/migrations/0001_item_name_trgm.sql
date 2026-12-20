-- Item search uses Postgres trigram matching (substring + similarity)
-- over lower(name); see apps/web search queries. pg_trgm is a standard
-- contrib extension, available in the postgres:17-alpine image.
CREATE EXTENSION IF NOT EXISTS pg_trgm;--> statement-breakpoint
CREATE INDEX "items_name_trgm_idx" ON "items" USING gin (lower("name") gin_trgm_ops);
