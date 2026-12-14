import {
  pgTable, pgEnum, uuid, text, timestamp, boolean, integer, jsonb, date, real, primaryKey, uniqueIndex,
} from "drizzle-orm/pg-core";

/** Outline of an article: proposed by the AI, edited by the human. `claimKeys` point at saved source claims. */
export interface OutlineSection {
  heading: string;
  purpose: string;
  claimKeys: string[];
  /** A question prompting the human author to add first-hand experience (never invented by the AI). */
  experiencePrompt?: string;
}
export interface OutlineData {
  title: string;
  angle: string;
  sections: OutlineSection[];
}

/** An AI fact-check verdict on one fact block. `dismissed` means the editor checked it and accepts the block as it is. */
export interface BlockQa {
  verdict: "supported" | "overstated" | "unsupported";
  note: string;
  dismissed?: boolean;
}

/**
 * One paragraph-level unit of a draft. Facts must cite claim keys; voice is AI framing;
 * experience is an open prompt for the author; own is the author's own words (first-hand experience or opinion).
 */
export interface DraftBlockData {
  kind: "fact" | "voice" | "experience" | "own";
  text: string;
  cites: string[];
  qa?: BlockQa;
}
export interface DraftSectionData {
  heading: string;
  blocks: DraftBlockData[];
}

/** A claim a source makes. `quote` is a short excerpt copied from the page (verified server-side when extracted). */
export interface ExtractedClaim {
  claim: string;
  quote?: string;
}

// ---------- Enums ----------
export const pillarEnum = pgEnum("pillar", [
  "motion_design", "motion_graphics_production", "creative_technology", "ai_for_creatives",
  "creative_software_tools", "product_brand_motion", "design_engineering",
  "creative_industry_practice", "case_study",
]);

export const topicStatusEnum = pgEnum("topic_status", [
  "candidate", "qualified", "researching", "in_production", "published", "rejected",
]);

export const sourceTypeEnum = pgEnum("source_type", [
  "official_docs", "release_notes", "paper", "first_party", "reputable_secondary", "community", "other",
]);

export const verificationStatusEnum = pgEnum("verification_status", [
  "unverified", "verified", "disputed", "outdated",
]);

export const articleStatusEnum = pgEnum("article_status", [
  "draft", "in_review", "changes_requested", "approved", "published", "archived",
]);

export const assetTypeEnum = pgEnum("asset_type", ["image", "video", "diagram", "code"]);
export const assetOriginEnum = pgEnum("asset_origin", ["original", "licensed", "ai_generated"]);

export const jobStatusEnum = pgEnum("publishing_job_status", ["pending", "success", "failed", "retrying", "cancelled"]);

// ---------- Tables ----------
export const topics = pgTable("topics", {
  id: uuid("id").primaryKey().defaultRandom(),
  title: text("title").notNull(),
  queryIntent: text("query_intent"),
  pillar: pillarEnum("pillar").notNull(),
  priority: integer("priority").notNull().default(0),
  status: topicStatusEnum("status").notNull().default("candidate"),
  rationale: text("rationale"),
  targetAudience: text("target_audience"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const sources = pgTable("sources", {
  id: uuid("id").primaryKey().defaultRandom(),
  topicId: uuid("topic_id").references(() => topics.id, { onDelete: "set null" }),
  url: text("url").notNull(),
  title: text("title"),
  publisher: text("publisher"),
  publishedDate: date("published_date"),
  sourceType: sourceTypeEnum("source_type").notNull().default("other"),
  extractedClaims: jsonb("extracted_claims").$type<ExtractedClaim[]>().notNull().default([]),
  verificationStatus: verificationStatusEnum("verification_status").notNull().default("unverified"),
  fetchedAt: timestamp("fetched_at", { withTimezone: true }),
  addedAt: timestamp("added_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("sources_topic_url_idx").on(t.topicId, t.url)]);

export const articles = pgTable("articles", {
  id: uuid("id").primaryKey().defaultRandom(),
  topicId: uuid("topic_id").references(() => topics.id, { onDelete: "set null" }),
  title: text("title").notNull(),
  slug: text("slug").notNull().unique(),
  summary: text("summary"),
  body: text("body").notNull().default(""),
  outline: jsonb("outline").$type<OutlineData>(),
  blocks: jsonb("blocks").$type<DraftSectionData[]>().notNull().default([]),
  status: articleStatusEnum("status").notNull().default("draft"),
  author: text("author"),
  seoTitle: text("seo_title"),
  seoDescription: text("seo_description"),
  seoMetadata: jsonb("seo_metadata").$type<Record<string, unknown>>().notNull().default({}),
  // Guardrail flags — publishing/approval is blocked while these are set (see lib/guardrails)
  factualUncertaintyFlag: boolean("factual_uncertainty_flag").notNull().default(false),
  requiresSensitiveReview: boolean("requires_sensitive_review").notNull().default(false),
  sensitiveReviewCompletedAt: timestamp("sensitive_review_completed_at", { withTimezone: true }),
  aiDisclosure: text("ai_disclosure"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  publishedAt: timestamp("published_at", { withTimezone: true }),
});

// Claim -> source trail. Structural enforcement of "no claim without a source".
export const articleSources = pgTable("article_sources", {
  id: uuid("id").primaryKey().defaultRandom(),
  articleId: uuid("article_id").notNull().references(() => articles.id, { onDelete: "cascade" }),
  sourceId: uuid("source_id").notNull().references(() => sources.id, { onDelete: "restrict" }),
  claimText: text("claim_text").notNull(),
});

export const articleRevisions = pgTable("article_revisions", {
  id: uuid("id").primaryKey().defaultRandom(),
  articleId: uuid("article_id").notNull().references(() => articles.id, { onDelete: "cascade" }),
  bodySnapshot: text("body_snapshot").notNull(),
  editor: text("editor").notNull(), // "human:<name>" or "ai:<model>"
  diffSummary: text("diff_summary"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const assets = pgTable("assets", {
  id: uuid("id").primaryKey().defaultRandom(),
  articleId: uuid("article_id").references(() => articles.id, { onDelete: "set null" }),
  type: assetTypeEnum("type").notNull(),
  origin: assetOriginEnum("origin").notNull(),
  storageUrl: text("storage_url").notNull(),
  licenseStatus: text("license_status"),
  altText: text("alt_text"),
  caption: text("caption"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const publishingJobs = pgTable("publishing_jobs", {
  id: uuid("id").primaryKey().defaultRandom(),
  articleId: uuid("article_id").notNull().references(() => articles.id, { onDelete: "cascade" }),
  targetChannel: text("target_channel").notNull().default("site"),
  scheduledTime: timestamp("scheduled_time", { withTimezone: true }).notNull().defaultNow(),
  status: jobStatusEnum("status").notNull().default("pending"),
  attempts: integer("attempts").notNull().default(0),
  errorLog: text("error_log"),
  attemptedAt: timestamp("attempted_at", { withTimezone: true }),
});

export const analyticsSnapshots = pgTable("analytics_snapshots", {
  id: uuid("id").primaryKey().defaultRandom(),
  articleId: uuid("article_id").notNull().references(() => articles.id, { onDelete: "cascade" }),
  rangeStart: date("range_start").notNull(),
  rangeEnd: date("range_end").notNull(),
  impressions: integer("impressions"),
  clicks: integer("clicks"),
  ctr: real("ctr"),
  engagement: jsonb("engagement").$type<Record<string, number>>(),
  conversions: integer("conversions"),
});

// Modeled early, used post-MVP
export const experiments = pgTable("experiments", {
  id: uuid("id").primaryKey().defaultRandom(),
  hypothesis: text("hypothesis").notNull(),
  changeDescription: text("change_description"),
  measurementPeriod: text("measurement_period"),
  result: text("result"),
});

export const experimentArticles = pgTable("experiment_articles", {
  experimentId: uuid("experiment_id").notNull().references(() => experiments.id, { onDelete: "cascade" }),
  articleId: uuid("article_id").notNull().references(() => articles.id, { onDelete: "cascade" }),
}, (t) => [primaryKey({ columns: [t.experimentId, t.articleId] })]);
