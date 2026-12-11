ALTER TABLE "articles" ADD COLUMN "outline" jsonb;--> statement-breakpoint
ALTER TABLE "articles" ADD COLUMN "blocks" jsonb DEFAULT '[]'::jsonb NOT NULL;