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

## M3: review and approval
- On the article page you can edit every block: change its text, type (fact, framing, your own words) and the claims it cites; move, delete or add blocks; rename sections. Answering a "your turn" prompt turns it into **your own words**, which aren't checked against sources.
- Every edit re-runs the checks, is saved as a revision in the history, and clears that block's AI note. Any content edit also resets the "sensitive claims reviewed" confirmation.
- **Run AI fact-check** asks the AI whether each cited fact says more than its sources do (overstated or unsupported). The notes are advisory, but while one is unresolved the article can't be approved: edit the block, or dismiss the note once you've checked it yourself.
- Status flow: draft (or changes requested) → **Submit for review** → in review → **Approve**. Approved articles are locked until you withdraw approval.
- **Approval gate** (`evaluateGate`): no blocks with uncited facts or unsupported numbers, no unresolved AI notes, every cited source marked Verified, no open "your turn" prompts, and sensitive-claims review done when the article is marked sensitive.
- Pages carry a version token, so an edit from a stale tab is refused instead of hitting the wrong block.
- API: `POST /api/articles/:id/qa`, `/submit`, `/approve` (409 with reasons when blocked), `/request-changes`.
- No migration for M3. Publishing comes next (M4).

## M4: publishing
- **Publish** panel on an approved article: author, a note about AI involvement (pre-filled; edit it so it's true), a search description, and **Publish now** or **Schedule**. Published articles appear at `/blog` and `/blog/<slug>` (public, no login) with a sitemap and robots.txt. Set `SITE_NAME`, `SITE_TAGLINE`, `SITE_URL` in `.env`.
- The guardrails run again when you publish and again when a scheduled job fires. If anything changed since approval (a source disputed, a block edited), the job fails with the reasons and nothing goes live. Retry it from the log after fixing it.
- **Scheduled publishing needs the worker running** in a second terminal: `npm run worker`. Publishing now doesn't need it. Jobs that are overdue show a warning with this instruction.
- The **Publishing** page and each article's panel show the log: every attempt, its status, attempts and the reason for a failure, with Cancel and Retry.
- Temporary errors are retried automatically (10 s, then 20 s) before a job is marked failed.
- Unpublish = send the article back for changes: its page disappears at once.
- Public pages render plain text from the stored markdown, so nothing written in an article can inject markup. Links inside article text aren't supported yet.
- API: `POST /api/articles/:id/publish` (`scheduledAt` optional; 409 lists what's in the way), `GET /api/publishing`, `POST /api/publishing/:jobId/cancel|retry`.
- After pulling M4, run `npm run db:migrate` (adds the "cancelled" job status).

## M5: analytics (Umami)
- Public `/blog` pages load the Umami tracker (cookieless, honours Do Not Track) when `UMAMI_WEBSITE_ID` is set. The admin never loads it, and a short note appears in the blog footer.
- **Analytics** page: views, visitors, average visit and single-page visits per published article (last 7 and 30 days), a rollup by content pillar, and open topics listed with the best-performing pillars first. The topic list is a hint for you to weigh, never an automatic choice.
- Honest numbers: only articles published 7+ days ago are compared by pillar, and the page warns when there is too little data to read anything into it. "Avg. visit" runs low because Umami can't time a visit that views one page only.
- **Sync now** pulls the numbers on demand (no worker needed). With `npm run worker` running, they also refresh daily at 03:17 UTC. Re-syncing the same day updates that day's row; each day adds a new snapshot, so history builds up.
- **Free route: your own Umami.** Umami Cloud only lets other apps read stats on its Pro plan, so `docker-compose.umami.yml` runs Umami (and its own Postgres) on your computer at `http://localhost:3001`. Set `UMAMI_APP_SECRET` in `.env`, run `docker compose -f docker-compose.umami.yml up -d`, sign in (`admin` / `umami`, then choose a new password), add your website, and set `UMAMI_API_URL=http://localhost:3001/api`, `UMAMI_USERNAME`, `UMAMI_PASSWORD` and `UMAMI_WEBSITE_ID`. The tracker script then loads from your Umami automatically. For a public blog, your Umami has to be reachable by readers' browsers too.
- **Umami Cloud Pro** works as well: set `UMAMI_API_KEY` (server-only) instead of the login. Cloud allows 50 API calls per 15 seconds; the sync paces itself under that.
- Other settings: `UMAMI_WEBSITE_ID` (also used by the tracker), optional `UMAMI_DOMAINS`, `UMAMI_SCRIPT_URL`.
- The sync stops with a clear message if the key is rejected, the website id is wrong, or Umami ignores the page filter (so wrong numbers are never saved).
- API: `GET /api/analytics`, `POST /api/analytics/sync`.
- After pulling M5, run `npm run db:migrate` (extends the analytics table).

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
