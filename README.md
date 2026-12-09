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

## Layout
- `src/lib/db/` schema, client, migrate
- `src/lib/guardrails/` pure approve/publish gating logic and tests
- `src/lib/extract/` URL guard, safe fetch, page parsing, claim verification
- `src/lib/ai/` claim extractor (Anthropic, behind an interface)
- `src/lib/intake/` add-source orchestration
- `src/lib/jobs/` pg-boss setup and queue names
- `src/worker/` background worker entrypoint
- `src/app/` admin shell and `/api/health`
- `drizzle/` generated SQL migrations

## Notes
- Auth is a single-operator Basic Auth stub (middleware). Replace before any public deploy.
- Run `npm run db:generate` after changing `schema.ts`.
