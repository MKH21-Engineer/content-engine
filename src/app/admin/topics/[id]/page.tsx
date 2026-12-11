import Link from "next/link";
import { notFound } from "next/navigation";
import { desc, eq } from "drizzle-orm";
import { db } from "@/lib/db/client";
import { articles, sources, topics } from "@/lib/db/schema";
import { idSchema } from "@/lib/validation";
import { PILLAR_LABELS, SOURCE_TYPE_LABELS, TOPIC_STATUS_LABELS, VERIFICATION_LABELS } from "@/lib/labels";
import {
  addClaimAction, deleteSourceAction, removeClaimAction, updateSourceAction, updateTopicStatusAction,
} from "../../actions";
import { AddSourceForm } from "../../AddSourceForm";
import { createArticleAction } from "../../article-actions";
import { claimsFromSources, isUsableClaim } from "@/lib/articles/claim-keys";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string }> };

export default async function TopicPage({ params, searchParams }: Props) {
  const id = idSchema.safeParse((await params).id);
  if (!id.success) notFound();
  const [topic] = await db.select().from(topics).where(eq(topics.id, id.data)).limit(1);
  if (!topic) notFound();
  const list = await db.select().from(sources).where(eq(sources.topicId, topic.id)).orderBy(desc(sources.addedAt));
  const topicArticles = await db.select().from(articles).where(eq(articles.topicId, topic.id)).orderBy(desc(articles.updatedAt));
  const usableClaims = claimsFromSources(list).filter(isUsableClaim).length;
  const { error } = await searchParams;

  return (
    <>
      <p><Link href="/admin/topics">← All topics</Link></p>
      <h1>{topic.title}</h1>
      <p className="meta">{PILLAR_LABELS[topic.pillar]} · Priority {topic.priority}</p>

      <form action={updateTopicStatusAction} className="row inline">
        <input type="hidden" name="topicId" value={topic.id} />
        <label>
          Status
          <select name="status" defaultValue={topic.status}>
            {Object.entries(TOPIC_STATUS_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </label>
        <button type="submit" className="secondary">Save status</button>
      </form>

      {(topic.queryIntent || topic.targetAudience || topic.rationale) && (
        <dl className="facts">
          {topic.queryIntent && (<><dt>Question the article answers</dt><dd>{topic.queryIntent}</dd></>)}
          {topic.targetAudience && (<><dt>Intended reader</dt><dd>{topic.targetAudience}</dd></>)}
          {topic.rationale && (<><dt>Why this topic</dt><dd>{topic.rationale}</dd></>)}
        </dl>
      )}

      <h2>Articles</h2>
      {topicArticles.length > 0 && (
        <ul className="list">
          {topicArticles.map((a) => (
            <li key={a.id}>
              <Link href={`/admin/articles/${a.id}`} className="item-title">{a.title}</Link>
              <span className="meta">{a.blocks.length > 0 ? "Draft written" : a.outline ? "Outline ready" : "Not started"}</span>
              <span className="chip">{a.status.replace("_", " ")}</span>
            </li>
          ))}
        </ul>
      )}
      <form action={createArticleAction} className="row actions">
        <input type="hidden" name="topicId" value={topic.id} />
        <button type="submit" disabled={usableClaims === 0}>Start an article</button>
        <span className="muted small">
          {usableClaims === 0 ? "Add a source with claims first." : `${usableClaims} usable claim${usableClaims === 1 ? "" : "s"} available.`}
        </span>
      </form>

      <h2>Sources</h2>
      {error === "cited" && <p role="alert" className="msg error">That source is cited by an article, so it can’t be deleted.</p>}
      {list.length === 0 ? (
        <p className="muted">No sources yet. Add a link below and the page’s claims will be pulled out for you to check.</p>
      ) : (
        <ul className="sources">
          {list.map((s) => (
            <li key={s.id} className="panel stack">
              <div>
                <a href={s.url} target="_blank" rel="noopener noreferrer" className="item-title">{s.title || s.url}</a>
                <p className="meta">
                  {[s.publisher, s.publishedDate, SOURCE_TYPE_LABELS[s.sourceType]].filter(Boolean).join(" · ")}
                  {" "}<span className={`chip verify-${s.verificationStatus}`}>{VERIFICATION_LABELS[s.verificationStatus]}</span>
                </p>
              </div>

              {s.extractedClaims.length === 0 ? (
                <p className="muted">No claims recorded for this source.</p>
              ) : (
                <ul className="claims">
                  {s.extractedClaims.map((c, i) => (
                    <li key={i}>
                      <p>{c.claim}</p>
                      {c.quote && c.quote !== c.claim && <blockquote>{c.quote}</blockquote>}
                      <form action={removeClaimAction}>
                        <input type="hidden" name="sourceId" value={s.id} />
                        <input type="hidden" name="topicId" value={topic.id} />
                        <input type="hidden" name="index" value={i} />
                        <button type="submit" className="link">Remove claim</button>
                      </form>
                    </li>
                  ))}
                </ul>
              )}

              <details>
                <summary>Add a claim by hand</summary>
                <form action={addClaimAction} className="stack">
                  <input type="hidden" name="sourceId" value={s.id} />
                  <input type="hidden" name="topicId" value={topic.id} />
                  <label>Claim<input name="claim" required maxLength={600} /></label>
                  <label>Exact quote from the page (optional)<input name="quote" maxLength={300} /></label>
                  <button type="submit" className="secondary">Add claim</button>
                </form>
              </details>

              <details>
                <summary>Edit details and verification</summary>
                <form action={updateSourceAction} className="stack">
                  <input type="hidden" name="sourceId" value={s.id} />
                  <input type="hidden" name="topicId" value={topic.id} />
                  <label>Title<input name="title" defaultValue={s.title ?? ""} maxLength={300} /></label>
                  <div className="row">
                    <label>Publisher<input name="publisher" defaultValue={s.publisher ?? ""} maxLength={200} /></label>
                    <label>Published<input name="publishedDate" type="date" defaultValue={s.publishedDate ?? ""} /></label>
                  </div>
                  <div className="row">
                    <label>Source type
                      <select name="sourceType" defaultValue={s.sourceType}>
                        {Object.entries(SOURCE_TYPE_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                      </select>
                    </label>
                    <label>Verification
                      <select name="verificationStatus" defaultValue={s.verificationStatus}>
                        {Object.entries(VERIFICATION_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                      </select>
                    </label>
                  </div>
                  <button type="submit">Save changes</button>
                </form>
              </details>

              <form action={deleteSourceAction}>
                <input type="hidden" name="sourceId" value={s.id} />
                <input type="hidden" name="topicId" value={topic.id} />
                <button type="submit" className="link danger">Delete source</button>
              </form>
            </li>
          ))}
        </ul>
      )}

      <AddSourceForm topicId={topic.id} />
    </>
  );
}
