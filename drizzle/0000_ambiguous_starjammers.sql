CREATE TYPE "public"."article_status" AS ENUM('draft', 'in_review', 'changes_requested', 'approved', 'published', 'archived');--> statement-breakpoint
CREATE TYPE "public"."asset_origin" AS ENUM('original', 'licensed', 'ai_generated');--> statement-breakpoint
CREATE TYPE "public"."asset_type" AS ENUM('image', 'video', 'diagram', 'code');--> statement-breakpoint
CREATE TYPE "public"."publishing_job_status" AS ENUM('pending', 'success', 'failed', 'retrying');--> statement-breakpoint
CREATE TYPE "public"."pillar" AS ENUM('motion_design', 'motion_graphics_production', 'creative_technology', 'ai_for_creatives', 'creative_software_tools', 'product_brand_motion', 'design_engineering', 'creative_industry_practice', 'case_study');--> statement-breakpoint
CREATE TYPE "public"."source_type" AS ENUM('official_docs', 'release_notes', 'paper', 'first_party', 'reputable_secondary', 'community', 'other');--> statement-breakpoint
CREATE TYPE "public"."topic_status" AS ENUM('candidate', 'qualified', 'researching', 'in_production', 'published', 'rejected');--> statement-breakpoint
CREATE TYPE "public"."verification_status" AS ENUM('unverified', 'verified', 'disputed', 'outdated');--> statement-breakpoint
CREATE TABLE "analytics_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"article_id" uuid NOT NULL,
	"range_start" date NOT NULL,
	"range_end" date NOT NULL,
	"impressions" integer,
	"clicks" integer,
	"ctr" real,
	"engagement" jsonb,
	"conversions" integer
);
--> statement-breakpoint
CREATE TABLE "article_revisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"article_id" uuid NOT NULL,
	"body_snapshot" text NOT NULL,
	"editor" text NOT NULL,
	"diff_summary" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "article_sources" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"article_id" uuid NOT NULL,
	"source_id" uuid NOT NULL,
	"claim_text" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "articles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"topic_id" uuid,
	"title" text NOT NULL,
	"slug" text NOT NULL,
	"summary" text,
	"body" text DEFAULT '' NOT NULL,
	"status" "article_status" DEFAULT 'draft' NOT NULL,
	"author" text,
	"seo_title" text,
	"seo_description" text,
	"seo_metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"factual_uncertainty_flag" boolean DEFAULT false NOT NULL,
	"requires_sensitive_review" boolean DEFAULT false NOT NULL,
	"sensitive_review_completed_at" timestamp with time zone,
	"ai_disclosure" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"published_at" timestamp with time zone,
	CONSTRAINT "articles_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "assets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"article_id" uuid,
	"type" "asset_type" NOT NULL,
	"origin" "asset_origin" NOT NULL,
	"storage_url" text NOT NULL,
	"license_status" text,
	"alt_text" text,
	"caption" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "experiment_articles" (
	"experiment_id" uuid NOT NULL,
	"article_id" uuid NOT NULL,
	CONSTRAINT "experiment_articles_experiment_id_article_id_pk" PRIMARY KEY("experiment_id","article_id")
);
--> statement-breakpoint
CREATE TABLE "experiments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"hypothesis" text NOT NULL,
	"change_description" text,
	"measurement_period" text,
	"result" text
);
--> statement-breakpoint
CREATE TABLE "publishing_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"article_id" uuid NOT NULL,
	"target_channel" text DEFAULT 'site' NOT NULL,
	"scheduled_time" timestamp with time zone DEFAULT now() NOT NULL,
	"status" "publishing_job_status" DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"error_log" text,
	"attempted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "sources" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"topic_id" uuid,
	"url" text NOT NULL,
	"title" text,
	"publisher" text,
	"published_date" date,
	"source_type" "source_type" DEFAULT 'other' NOT NULL,
	"extracted_claims" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"verification_status" "verification_status" DEFAULT 'unverified' NOT NULL,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "topics" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text NOT NULL,
	"query_intent" text,
	"pillar" "pillar" NOT NULL,
	"priority" integer DEFAULT 0 NOT NULL,
	"status" "topic_status" DEFAULT 'candidate' NOT NULL,
	"rationale" text,
	"target_audience" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "analytics_snapshots" ADD CONSTRAINT "analytics_snapshots_article_id_articles_id_fk" FOREIGN KEY ("article_id") REFERENCES "public"."articles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "article_revisions" ADD CONSTRAINT "article_revisions_article_id_articles_id_fk" FOREIGN KEY ("article_id") REFERENCES "public"."articles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "article_sources" ADD CONSTRAINT "article_sources_article_id_articles_id_fk" FOREIGN KEY ("article_id") REFERENCES "public"."articles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "article_sources" ADD CONSTRAINT "article_sources_source_id_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."sources"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "articles" ADD CONSTRAINT "articles_topic_id_topics_id_fk" FOREIGN KEY ("topic_id") REFERENCES "public"."topics"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assets" ADD CONSTRAINT "assets_article_id_articles_id_fk" FOREIGN KEY ("article_id") REFERENCES "public"."articles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "experiment_articles" ADD CONSTRAINT "experiment_articles_experiment_id_experiments_id_fk" FOREIGN KEY ("experiment_id") REFERENCES "public"."experiments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "experiment_articles" ADD CONSTRAINT "experiment_articles_article_id_articles_id_fk" FOREIGN KEY ("article_id") REFERENCES "public"."articles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "publishing_jobs" ADD CONSTRAINT "publishing_jobs_article_id_articles_id_fk" FOREIGN KEY ("article_id") REFERENCES "public"."articles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sources" ADD CONSTRAINT "sources_topic_id_topics_id_fk" FOREIGN KEY ("topic_id") REFERENCES "public"."topics"("id") ON DELETE set null ON UPDATE no action;