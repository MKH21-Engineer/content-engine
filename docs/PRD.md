# Product Requirements Document
## Automated Content & Blogging Engine — Motion Design + Creative Technology

**Version:** 0.1 (Draft, derived from Context Package v1.0)
**Author:** Drafted by Claude, for Muhammad's review
**Status:** For review — architecture and scope decisions below need sign-off before build starts

---

## 1. Summary

A human + AI content engineering system that publishes practitioner-led articles in the motion design / creative technology niche. The system automates the repeatable parts of content production (research aggregation, drafting, QA flagging, scheduling, analytics rollup) while keeping a human in control of positioning, factual sign-off, originality, and final publish.

**Non-goal for v1:** full editorial autonomy. The AI never publishes unsupervised.

---

## 2. Problem & Goals

**Problem:** Producing consistently useful, credible, non-generic content in this niche is slow when done manually, and low-quality when fully automated (SEO-farm risk). Existing AI blogging tools optimize for volume, not credibility.

**Goals**
- Move a qualified topic from idea → human-reviewed draft with minimal repetitive manual work.
- Every factual claim in a published article is traceable to a source.
- One research package can be repurposed into multiple content formats.
- Publishing failures are observable and recoverable, not silent.
- Analytics feed back into topic selection.

**Explicit non-goals for v1** (deferred per context doc §17): autonomous topic selection, multi-agent orchestration, advanced social automation, fully unattended publishing.

---

## 3. Users

| Role | Who | Needs from the system |
|---|---|---|
| Editor/Creator (Muhammad) | Sole operator initially | Fast topic intake, low-friction review UI, confidence that nothing publishes unchecked |
| Reader | Motion designers, UI/product designers, frontend devs, creative technologists, agencies/founders, students | Specific, practitioner-grounded articles — not generic AI summaries |

---

## 4. Scope — MVP (v1)

In scope:
1. Topic entry & lightweight discovery (manual entry + optional trend/source suggestions)
2. Research notes + source storage (URLs, extracted claims, verification status)
3. AI-assisted outline generation
4. AI-assisted draft generation from outline + research
5. Human review workflow with explicit approval states
6. Article publishing (to one channel — e.g., a Next.js site or a connected CMS)
7. Basic analytics ingestion (pageviews, and one search-console-style source if available)

Out of scope for v1 (explicitly deferred):
- Autonomous/unsupervised topic selection
- Multi-channel auto-repurposing (social, newsletter, video) — architecture should *allow* it later, but v1 won't build it
- Multi-agent pipelines
- Sophisticated topic-scoring algorithms
- Fully autonomous publish (no human click)

---

## 5. Editorial & Automation Guardrails (hard constraints, not preferences)

These come directly from the context doc and should be enforced structurally, not just by prompt instruction:

- **No auto-publish** while an article has an unresolved `factual_uncertainty` flag.
- **No fabricated sources, quotes, benchmarks, or claimed outcomes** — the system should make it structurally awkward to publish a claim with no linked `Source` record.
- Every `Article` must carry a **source trail** (claims → sources) and a **revision history**.
- Articles touching controversial, legal, financial, or safety-sensitive claims must route through a **mandatory human-approval gate** (not just the default review step).
- AI involvement should not be obscured where disclosure is appropriate.
- The system should never mass-generate low-value pages purely for SEO surface area — there is no "bulk generate" primitive in v1.

---

## 6. Content Pipeline (target end-state; v1 implements the bolded steps)

1. **Topic discovery** (manual v1; source-assisted later)
2. **Topic qualification & prioritization** *(v1: simple fields — relevance, evidence availability, effort — not a scoring algorithm)*
3. **Research & source collection**
4. **Research synthesis**
5. **Outline generation**
6. **AI-assisted drafting**
7. **Technical/factual QA** *(v1: AI flags; human resolves)*
8. **Human editorial review**
9. SEO & information architecture *(v1: AI suggests title/meta; human approves)*
10. Visual asset planning *(v1: manual asset upload + alt text; AI suggestion optional)*
11. CMS formatting
12. **Human approval**
13. **Publishing**
14. Multi-channel repurposing *(post-MVP)*
15. **Analytics collection** *(basic)*
16. Performance analysis *(post-MVP: manual read of analytics is fine for v1)*
17. Feedback into topic selection *(post-MVP)*

---

## 7. Data Model (initial schema intent)

```
Topic
  id, title, query_intent, pillar, priority, status, rationale, target_audience, created_at

Source
  id, url, title, publisher, published_date, source_type,
  extracted_claims (text[] or child table), verification_status, added_at

Article
  id, topic_id, title, slug, summary, body (markdown/rich text),
  status (enum: draft | in_review | changes_requested | approved | published | archived),
  author, seo_title, seo_description, seo_metadata (jsonb),
  factual_uncertainty_flag (bool), requires_sensitive_review (bool),
  created_at, updated_at, published_at

ArticleSource   (join table: article_id, source_id, claim_text)
ArticleRevision (id, article_id, body_snapshot, editor, created_at, diff_summary)

Asset
  id, article_id, type (image|video|diagram|code), storage_url,
  license_status, alt_text, caption, source (ai-generated|licensed|original)

PublishingJob
  id, article_id, target_channel, scheduled_time, status (pending|success|failed|retrying),
  error_log, attempted_at

AnalyticsSnapshot
  id, article_id, date_range_start, date_range_end,
  impressions, clicks, ctr, engagement_metric, conversions

Experiment   (post-MVP but modeled early)
  id, hypothesis, change_description, affected_article_ids,
  measurement_period, result
```

Notes:
- `ArticleSource` is the structural enforcement of "no claim without a source" — the review UI can block approval if `Article.body` references a claim with no linked `Source`.
- `factual_uncertainty_flag` and `requires_sensitive_review` are booleans the QA step sets; publishing is blocked while either is true, per the guardrails in §5.

---

## 8. Proposed MVP Architecture

```
┌─────────────────────────────┐
│  Admin Dashboard (Next.js)  │  Topic intake, research notes, review UI,
│  React + TypeScript         │  approval workflow, publish trigger
└───────────────┬─────────────┘
                │ Server Actions / API routes
┌───────────────▼─────────────┐
│  Application Layer (Next.js │  Business logic: state transitions,
│  server routes / Node)      │  guardrail enforcement, orchestration
└───────────────┬─────────────┘
        ┌────────┼─────────────────┐
        ▼        ▼                 ▼
   ┌────────┐ ┌────────────┐ ┌──────────────┐
   │Postgres│ │ LLM API     │ │ Object storage│
   │(schema │ │ (structured │ │ / CDN (assets)│
   │ above) │ │  outputs)   │ └──────────────┘
   └────────┘ └────────────┘
        ▲
        │
   ┌────┴─────────────┐
   │ Scheduler/worker  │  Background jobs: publishing jobs,
   │ (cron or queue)   │  analytics pulls, retries
   └───────────────────┘
```

**Decisions to make explicitly before build (flagging per §14 of the context doc — these are architecture-affecting and shouldn't be silently assumed):**

1. **CMS target for v1** — three real options with different effort/cost:
   - *Custom Next.js publishing* (render `Article.body` directly) — least integration work, most control, but you own the front-end presentation layer.
   - *Headless CMS* (e.g., Sanity/Contentful) — faster editorial tooling, but adds a second system of record to keep in sync with the `Article` schema above.
   - *WordPress REST API* — useful if you already have SEO/plugin infrastructure on WordPress, but the content model in §7 would need to map onto WP's post/meta model.
   → Recommendation for v1: **custom Next.js publishing**, since you already control a Next.js/TypeScript stack (per your freelance work) and it avoids a second content system. Worth confirming this matches your intent though.

2. **Scheduler mechanism** — cron (simpler, fine for single-operator v1) vs. a queue (BullMQ/pg-boss) (better for retries/observability, worth it once `PublishingJob` retries matter). Recommendation: start with a lightweight queue (e.g., pg-boss on the existing Postgres, no new infra) rather than bare cron, since §16 lists retries/failure recovery as an explicit success criterion.

3. **LLM provider/model** and how "structured outputs" are enforced (JSON schema via tool use vs. prompted JSON) — affects the outline/draft generation and QA-flagging code paths.

4. **Auth** for the admin dashboard — single-user for v1 is simplest (no multi-tenant auth needed yet), but confirm.

---

## 9. Repository Structure (proposed)

```
content-engine/
├── apps/
│   └── web/                      # Next.js app (admin dashboard + public site, or split later)
│       ├── app/
│       │   ├── (admin)/
│       │   │   ├── topics/
│       │   │   ├── sources/
│       │   │   ├── articles/
│       │   │   │   ├── [id]/edit/
│       │   │   │   └── [id]/review/
│       │   │   └── analytics/
│       │   ├── (public)/         # published site, if publishing here
│       │   │   └── blog/[slug]/
│       │   └── api/
│       │       ├── topics/
│       │       ├── sources/
│       │       ├── articles/
│       │       │   ├── outline/route.ts     # AI outline generation
│       │       │   ├── draft/route.ts       # AI draft generation
│       │       │   └── qa/route.ts          # AI QA flagging
│       │       ├── publish/route.ts
│       │       └── analytics/route.ts
│       ├── lib/
│       │   ├── db/               # Postgres client + queries
│       │   ├── ai/                # LLM client, prompt templates, schema validators
│       │   ├── guardrails/        # source-trail enforcement, publish gating logic
│       │   └── jobs/              # scheduler/queue workers
│       └── components/
├── packages/
│   └── schema/                   # shared TS types + DB schema (e.g., Drizzle/Prisma)
├── infra/
│   └── migrations/
└── tests/
    ├── unit/
    ├── integration/
    └── guardrails/                # tests specifically for "no publish without source" etc.
```

---

## 10. API Contracts (initial, MVP-scoped)

```
POST   /api/topics                 create topic
GET    /api/topics                 list/filter topics
PATCH  /api/topics/:id              update status/priority

POST   /api/sources                add source (url, extracted claims)
GET    /api/sources?topicId=

POST   /api/articles                create article (from topic)
GET    /api/articles/:id
PATCH  /api/articles/:id            update body/status/metadata

POST   /api/articles/:id/outline    → LLM call, returns structured outline (does not save automatically)
POST   /api/articles/:id/draft      → LLM call, returns draft body (does not overwrite without confirm)
POST   /api/articles/:id/qa         → LLM call, returns list of {claim, issue, severity}; sets flags

POST   /api/articles/:id/approve    human-only; requires factual_uncertainty_flag=false
POST   /api/articles/:id/publish    creates PublishingJob; blocked if not approved

GET    /api/analytics/:articleId    pull latest AnalyticsSnapshot rows
POST   /api/analytics/sync          trigger ingestion job (worker-invoked)
```

All AI-generation endpoints (`outline`, `draft`, `qa`) return **proposals**, never write directly to the published `Article.body` — this is the structural version of "AI drafts, human decides" from §6 of the context doc.

---

## 11. Test Strategy

| Layer | Focus |
|---|---|
| Unit | Guardrail functions (e.g., "article with unresolved claim cannot transition to approved"), schema validators for LLM structured output |
| Integration | Full topic → outline → draft → QA → approve → publish state machine, including failure/retry of `PublishingJob` |
| Guardrail-specific tests | No article reaches `published` status with `factual_uncertainty_flag=true`; no article's claims lack a linked `Source`; sensitive-topic articles cannot skip the mandatory approval gate |
| Contract tests | LLM structured-output responses validate against the expected JSON schema (outline shape, QA-flag shape) — catches silent schema drift from the model |
| E2E (light, v1) | One full happy-path run: create topic → generate outline → generate draft → approve → publish → see it live |

---

## 12. Milestones

1. **M0 — Schema & repo scaffold**: DB schema live, Next.js app skeleton, auth stub.
2. **M1 — Topic & source intake**: CRUD for Topic/Source, basic dashboard views.
3. **M2 — AI outline + draft**: LLM integration, structured-output validation, draft stored as proposal.
4. **M3 — QA + review workflow**: QA flagging, review UI, approval gating logic (guardrails enforced + tested).
5. **M4 — Publishing**: PublishingJob + worker, one channel live (custom Next.js pages).
6. **M5 — Analytics (basic)**: ingest one metrics source, display on article/topic view.
7. **M6 — Hardening**: retries, error logging, rate limits on LLM calls, backup/restore check.

---

## 13. Open Questions for You

These are the places where the context doc says the LLM should ask rather than assume:

1. Confirm the CMS/publishing target — custom Next.js pages, headless CMS, or WordPress? (Recommendation above: custom Next.js.)
2. Single-operator auth is fine for v1 — confirmed, or do you want multi-user review from day one?
3. Which LLM/model and API do you want as the default for outline/draft/QA generation?
4. Do you have (or want to integrate now) an existing analytics source (e.g., Plausible, GA4, Search Console), or should v1 ship with a stub/mock so the pipeline shape is provable before wiring a real one?
5. Is there an existing repo (e.g., your portfolio site) this should live alongside, or is this a fresh repository?

---

*This PRD implements Task 1 from the context package ("First LLM Task"): convert context into a PRD and propose MVP architecture, schema, repo structure, milestones, API contracts, and test strategy — without building the full application yet.*
