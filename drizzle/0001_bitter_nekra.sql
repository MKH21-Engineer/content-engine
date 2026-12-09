ALTER TABLE "sources" ADD COLUMN "fetched_at" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX "sources_topic_url_idx" ON "sources" USING btree ("topic_id","url");