# Content Engine (M0 + M1)

Human + AI content engine for motion design and creative technology. See the PRD for scope and guardrails.

## Stack
Next.js 15 (App Router) + TypeScript, Postgres, Drizzle ORM, pg-boss (queue on the same Postgres).

## Setup
```bash
cp .env.example .env        # then set ADMIN_PASSWORD
docker compose up -d        # local Postgres
npm install
npm run db:migrate          # applies drizzle/ migrations
npm run dev                 # http://localhost:3000/admin (HTTP Basic auth)
npm run worker              # separate process: pg-boss workers
npm test                    # unit tests (set DATABASE_URL to include the DB integration tests)
```

## M1: topic and source intake
- `/admin/topics`: add topics, set status, open a topic to manage its sources.
- Add a source by URL: the page is fetched server-side, title/publisher/date are read, and (with `ANTHROPIC_API_KEY`) claims are extracted.
- **Every extracted claim must carry an exact quote that exists in the fetched page.** Claims whose quote can't be found are discarded, so the model can't invent a source claim. Quotes are capped at 300 characters.
- Fetching is SSRF-hardened: http/https on ports 80/443 only, no credentials in URLs, private/loopback/link-local/metadata addresses blocked (checked on every redirect and again at connect time to defeat DNS rebinding), 2 MB size cap, 12 s timeout.
- Not supported yet: PDFs, JavaScript-rendered pages, login/paywalled pages (save the link only and add claims by hand).
- API: `POST/GET /api/topics`, `PATCH /api/topics/:id`, `POST/GET /api/sources`, `PATCH/DELETE /api/sources/:id`.

After pulling M1, run `npm run db:migrate` (adds `sources.fetched_at` and a unique index on topic + URL).

## M2: outlines and drafts
- On a topic page choose **Start an article**. The article page has two steps: an outline, then a draft. Both are AI proposals saved on the article. Outlines can be edited; every draft is kept in the revision history.
- Needs a real AI model (`AI_PROVIDER=openai-compatible` or `anthropic`). The free "rules" mode can't write.
- Drafts are blocks: **fact** (must cite saved claims), **framing** (no facts, no digits) and **your turn** (a prompt for the author's own experience; the AI never invents experience).
- Checks that run on every draft: uncited facts, citations to claims that were removed, citations to disputed or outdated sources, and any number that doesn't appear in the cited claims. Claims from disputed or outdated sources are never offered to the AI.
- Facts cite claims by a stable 8-character key. Cited claims are saved in `article_sources` (the source trail), and the draft is rendered to markdown with numbered source footnotes.
- The approval gate (`canApprove`) now also reads unverified cited sources and open "your turn" prompts. The review and approval screens come in M3.
- API: `POST/GET /api/articles`, `GET /api/articles/:id`, `POST|PUT /api/articles/:id/outline`, `POST /api/articles/:id/draft`.

After pulling M2, run `npm run db:migrate` (adds `articles.outline` and `articles.blocks`).

## Layout
- `src/lib/db/` schema, client, migrate
- `src/lib/guardrails/` pure approve/publish gating logic and tests
- `src/lib/extract/` URL guard, safe fetch, page parsing, claim verification
- `src/lib/ai/` claim extractor (Anthropic, behind an interface)
- `src/lib/intake/` add-source orchestration
- `src/lib/articles/` claim keys, draft analysis, markdown rendering, prompts, article service
- `src/lib/jobs/` pg-boss setup and queue names
- `src/worker/` background worker entrypoint
- `src/app/` admin shell and `/api/health`
- `drizzle/` generated SQL migrations

## Notes
- Auth is a single-operator Basic Auth stub (middleware). Replace before any public deploy.
- Run `npm run db:generate` after changing `schema.ts`.
