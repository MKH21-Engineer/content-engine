import Link from "next/link";
import { desc } from "drizzle-orm";
import { db } from "@/lib/db/client";
import { topics } from "@/lib/db/schema";
import { loadPerformance, lastSyncedAt } from "@/lib/analytics/sync";
import { avgVisitSeconds, bounceRate, confidenceNote, formatDuration, rollupByPillar, suggestTopics, MIN_AGE_DAYS } from "@/lib/analytics/insights";
import { umamiConfigFromEnv } from "@/lib/analytics/umami";
import { PILLAR_LABELS } from "@/lib/labels";
import { formatDate, formatUtc } from "@/lib/site";
import { SyncForm } from "../SyncForm";

export const dynamic = "force-dynamic";

const n = (v: number) => v.toLocaleString("en-GB");

export default async function AnalyticsPage() {
  let configured = true;
  try {
    umamiConfigFromEnv();
  } catch {
    configured = false;
  }
  const [perf, synced, allTopics] = await Promise.all([loadPerformance(), lastSyncedAt(), db.select().from(topics).orderBy(desc(topics.priority))]);
  const rows = [...perf].sort((a, b) => (b.d30?.pageviews ?? -1) - (a.d30?.pageviews ?? -1));
  const rollups = rollupByPillar(perf);
  const note = confidenceNote(rollups);
  const suggestions = rollups.length > 0 ? suggestTopics(allTopics, rollups) : [];

  return (
    <>
      <h1>Analytics</h1>
      <p className="muted">How published articles are being read, from Umami. Counts come from the public blog only.</p>

      <section className="panel stack">
        {!configured ? (
          <>
            <strong>Analytics isn’t set up yet.</strong>
            <p className="small" style={{ margin: 0 }}>
              Umami Cloud only lets other apps read your numbers on its paid plan. The free route is to run your own Umami next to this app:
            </p>
            <ol className="small">
              <li>Add <code>UMAMI_APP_SECRET=</code> followed by about 64 random characters to <code>.env</code>.</li>
              <li>Run <code>docker compose -f docker-compose.umami.yml up -d</code>, wait a minute, and open <code>http://localhost:3001</code>. Sign in as <code>admin</code> / <code>umami</code> and choose a new password when asked.</li>
              <li>Add your website (domain <code>localhost</code> is fine for now) and copy its <strong>Website ID</strong> from the website’s settings.</li>
              <li>
                Add <code>UMAMI_API_URL=http://localhost:3001/api</code>, <code>UMAMI_USERNAME=admin</code>, <code>UMAMI_PASSWORD=</code> (your new password) and <code>UMAMI_WEBSITE_ID=</code> to <code>.env</code>, then restart the dev server.
              </li>
            </ol>
            <p className="muted small" style={{ margin: 0 }}>On Umami Cloud’s Pro plan you can use <code>UMAMI_API_KEY</code> instead.</p>
          </>
        ) : (
          <>
            <p style={{ margin: 0 }}>
              Connected to Umami. {synced ? <>Last synced <strong>{formatUtc(synced)}</strong>.</> : "Not synced yet."}
            </p>
            <SyncForm />
            <p className="muted small">It also refreshes daily at 03:17 UTC while <code>npm run worker</code> is running.</p>
          </>
        )}
      </section>

      <h2>Articles</h2>
      {rows.length === 0 ? (
        <p className="muted">No article is published yet. Numbers appear here once one is live and has been read.</p>
      ) : (
        <div className="table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th scope="col">Article</th>
                <th scope="col" className="num">Views, 7 days</th>
                <th scope="col" className="num">Views, 30 days</th>
                <th scope="col" className="num">Visitors, 30 days</th>
                <th scope="col" className="num">Avg. visit</th>
                <th scope="col" className="num">Single-page visits</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.articleId}>
                  <th scope="row">
                    <Link href={`/admin/articles/${r.articleId}`}>{r.title}</Link>
                    <div className="muted small">
                      {r.pillar ? PILLAR_LABELS[r.pillar] ?? r.pillar : "No topic"}{r.publishedAt ? `, published ${formatDate(r.publishedAt)}` : ""}
                    </div>
                  </th>
                  {r.d30 ? (
                    <>
                      <td className="num">{r.d7 ? n(r.d7.pageviews) : "–"}</td>
                      <td className="num">{n(r.d30.pageviews)}</td>
                      <td className="num">{n(r.d30.visitors)}</td>
                      <td className="num">{formatDuration(avgVisitSeconds(r.d30))}</td>
                      <td className="num">{bounceRate(r.d30) === null ? "–" : `${Math.round((bounceRate(r.d30) ?? 0) * 100)}%`}</td>
                    </>
                  ) : (
                    <td colSpan={5} className="muted">Not synced yet</td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="muted small">
        “Avg. visit” runs low: Umami can’t time a visit that only looks at one page. Single-page visits are normal for articles people read and leave.
      </p>

      <h2>By topic area</h2>
      {rollups.length === 0 ? (
        <p className="muted">{note}</p>
      ) : (
        <>
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th scope="col">Content pillar</th>
                  <th scope="col" className="num">Articles</th>
                  <th scope="col" className="num">Views, 30 days</th>
                  <th scope="col" className="num">Average per article</th>
                </tr>
              </thead>
              <tbody>
                {rollups.map((r) => (
                  <tr key={r.pillar}>
                    <th scope="row">{r.label}</th>
                    <td className="num">{r.articles}</td>
                    <td className="num">{n(r.pageviews)}</td>
                    <td className="num">{r.avgViews}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="muted small">Only articles published at least {MIN_AGE_DAYS} days ago are counted, so new ones aren’t judged before anyone has read them.</p>
          {note && <p className="msg error">{note}</p>}
        </>
      )}

      {suggestions.length > 0 && (
        <>
          <h2>Open topics, best-performing areas first</h2>
          <p className="muted">A hint, not a decision. Weigh it against what you want to write and what readers need.</p>
          <ul className="list">
            {suggestions.map((s) => (
              <li key={s.topic.id}>
                <Link href={`/admin/topics/${s.topic.id}`} className="item-title">{s.topic.title}</Link>
                <span className="meta">{s.reason}</span>
                <span className="chip">{s.topic.status}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
