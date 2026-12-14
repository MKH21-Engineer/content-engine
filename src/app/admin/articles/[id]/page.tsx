import Link from "next/link";
import { notFound } from "next/navigation";
import { ISSUE_LABELS, type BlockAnalysis } from "@/lib/articles/analysis";
import { isUsableClaim, type TopicClaim } from "@/lib/articles/claim-keys";
import { ArticleNotFoundError } from "@/lib/articles/errors";
import { evaluateGate } from "@/lib/articles/review";
import { EDITABLE_STATUSES, getArticleView } from "@/lib/articles/service";
import type { DraftBlockData } from "@/lib/db/schema";
import { VERIFICATION_LABELS } from "@/lib/labels";
import { DEFAULT_AI_DISCLOSURE, evaluatePublishGate, listJobs } from "@/lib/publishing/service";
import { formatUtc, siteUrl } from "@/lib/site";
import { idSchema } from "@/lib/validation";
import { saveOutlineAction } from "../../article-actions";
import { GenerateForm } from "../../GenerateForm";
import { JobList } from "../../JobList";
import { publishAction } from "../../publish-actions";
import {
  addBlockAction, approveAction, deleteBlockAction, dismissNoteAction, moveBlockAction, renameSectionAction,
  requestChangesAction, saveBlockAction, setSensitiveAction, setSourceVerificationAction, submitReviewAction,
} from "../../review-actions";

export const dynamic = "force-dynamic";

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string; notice?: string; done?: string }>;
};

const KIND_LABELS = { fact: "Fact", voice: "Framing", experience: "Your turn", own: "Your words" } as const;
const STATUS_LABELS: Record<string, string> = {
  draft: "Draft", in_review: "In review", changes_requested: "Changes requested", approved: "Approved", published: "Published", archived: "Archived",
};

/** Hidden fields every review form needs: which article, which version of it the page showed, and which block. */
function Where({ id, v, si, bi }: { id: string; v: string; si?: number; bi?: number }) {
  return (
    <>
      <input type="hidden" name="articleId" value={id} />
      <input type="hidden" name="v" value={v} />
      {si !== undefined && <input type="hidden" name="si" value={si} />}
      {bi !== undefined && <input type="hidden" name="bi" value={bi} />}
    </>
  );
}

function CitePicker({ claims, selected }: { claims: TopicClaim[]; selected: Set<string> }) {
  const pickable = claims.filter((c) => isUsableClaim(c) || selected.has(c.key));
  if (pickable.length === 0) return <p className="muted small">No saved claims to cite yet.</p>;
  return (
    <fieldset className="cite-picker">
      <legend>Claims this cites (only used for the Fact type)</legend>
      {pickable.map((c) => (
        <label key={c.key} className="check">
          <input type="checkbox" name="cite" value={c.key} defaultChecked={selected.has(c.key)} />
          <span>
            {c.claim} <span className="muted small">· {c.sourceTitle}</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

function KindSelect({ value }: { value: string }) {
  return (
    <label>
      Type
      <select name="kind" defaultValue={value}>
        <option value="fact">Fact (cites claims)</option>
        <option value="own">Your own words</option>
        <option value="voice">Framing</option>
      </select>
    </label>
  );
}

function Block(props: {
  id: string; v: string; si: number; bi: number; b: DraftBlockData; a: BlockAnalysis; claims: TopicClaim[]; canEdit: boolean;
}) {
  const { id, v, si, bi, b, a, claims, canEdit } = props;
  const w = <Where id={id} v={v} si={si} bi={bi} />;
  return (
    <div id={`s${si}b${bi}`} className={`block block-${b.kind}${a.issues.length || (b.qa && b.qa.verdict !== "supported" && !b.qa.dismissed) ? " flagged" : ""}`}>
      <span className={`chip kind-${b.kind}`}>{KIND_LABELS[b.kind]}</span>
      <p>{b.text}</p>

      {a.claims.length > 0 && (
        <ul className="cites">
          {a.claims.map((c) => (
            <li key={c.key}>
              <span className="muted">Cites:</span> {c.claim}{" "}
              <a href={c.url} target="_blank" rel="noopener noreferrer">{c.sourceTitle}</a>{" "}
              <span className={`chip verify-${c.verification}`}>{VERIFICATION_LABELS[c.verification]}</span>
            </li>
          ))}
        </ul>
      )}
      {a.issues.map((issue) => (
        <p key={issue} className="issue" role="note">
          {ISSUE_LABELS[issue]}{issue === "unsupported_number" ? `: ${a.unsupportedNumbers.join(", ")}.` : ""}
        </p>
      ))}

      {b.kind === "fact" && b.qa && (
        b.qa.verdict === "supported" ? (
          <p className="muted small">AI fact-check: looks supported by its sources.</p>
        ) : (
          <div className="qa">
            <p className={b.qa.dismissed ? "muted small" : "issue"}>
              AI fact-check: {b.qa.verdict === "overstated" ? "says more than its sources do" : "isn't supported by its sources"}.{" "}
              {b.qa.note}
              {b.qa.dismissed && " You dismissed this note."}
            </p>
            {!b.qa.dismissed && canEdit && (
              <form action={dismissNoteAction}>
                {w}
                <button type="submit" className="link">I’ve checked this and it’s fine</button>
              </form>
            )}
          </div>
        )
      )}
      {b.kind === "voice" && <p className="muted small">AI-written framing. Check it doesn’t imply a fact.</p>}
      {b.kind === "own" && <p className="muted small">Written by you. Not checked against sources.</p>}

      {canEdit && (
        <>
          <details>
            <summary>{b.kind === "experience" ? "Write your own text" : "Edit"}</summary>
            <form action={saveBlockAction} className="stack">
              {w}
              {b.kind === "experience" ? (
                <label>
                  Your words (these replace the prompt)
                  <textarea name="text" rows={4} required maxLength={1500} placeholder="Your own example, lesson or opinion" />
                </label>
              ) : (
                <>
                  <label>Text<textarea name="text" defaultValue={b.text} rows={4} required maxLength={1500} /></label>
                  <KindSelect value={b.kind} />
                  <CitePicker claims={claims} selected={new Set(b.cites)} />
                </>
              )}
              <button type="submit">{b.kind === "experience" ? "Save my words" : "Save changes"}</button>
            </form>
          </details>
          <div className="row-actions">
            <form action={moveBlockAction}>{w}<input type="hidden" name="dir" value="up" /><button type="submit" className="link">Move up</button></form>
            <form action={moveBlockAction}>{w}<input type="hidden" name="dir" value="down" /><button type="submit" className="link">Move down</button></form>
            <form action={deleteBlockAction}>{w}<button type="submit" className="link danger">Delete</button></form>
          </div>
        </>
      )}
    </div>
  );
}

export default async function ArticlePage({ params, searchParams }: Props) {
  const id = idSchema.safeParse((await params).id);
  if (!id.success) notFound();
  let view;
  try {
    view = await getArticleView(id.data);
  } catch (err) {
    if (err instanceof ArticleNotFoundError) notFound();
    throw err;
  }
  const { article, topic, claims, analysis, history, version } = view;
  const { error, notice, done } = await searchParams;
  const outline = article.outline;
  const hasDraft = article.blocks.length > 0;
  const canEdit = EDITABLE_STATUSES.has(article.status);
  const usableCount = claims.filter(isUsableClaim).length;
  const claimText = (key: string) => claims.find((c) => c.key === key)?.claim;
  const gate = evaluateGate(article, analysis);
  const jobs = await listJobs({ articleId: article.id, limit: 8 });
  const publishGate = article.status === "approved" ? await evaluatePublishGate(article) : null;
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const blockers = gate.ok ? [] : gate.reasons.filter((r) => !r.startsWith("Cannot approve from status"));
  const needsFactCheck = analysis.flaggedBlocks > 0 || analysis.qaConcerns > 0;

  // Warn before a regeneration throws away the editor's work: human edits since the last AI draft.
  const sinceDraft = [];
  for (const h of history) {
    if (h.editor.startsWith("ai:") && /^Generated draft/.test(h.diffSummary ?? "")) break;
    sinceDraft.push(h);
  }
  const hasHumanWork = article.blocks.some((s) => s.blocks.some((b) => b.kind === "own")) || sinceDraft.some((h) => h.editor === "human" && /^(Edited|Added|Deleted|Moved|Renamed)/.test(h.diffSummary ?? ""));

  return (
    <>
      <p><Link href={topic ? `/admin/topics/${topic.id}` : "/admin/articles"}>← {topic ? "Back to topic" : "All articles"}</Link></p>
      <h1>{article.title}</h1>
      <p className="meta">
        <span className="chip">{STATUS_LABELS[article.status]}</span>{" "}
        {hasDraft && needsFactCheck && <span className="chip verify-disputed">Needs fact-checking</span>}
      </p>
      {notice && <p role="alert" className="banner error">{notice}</p>}
      {done && <p role="status" className="banner ok">{done}</p>}

      <h2>1. Outline</h2>
      {!canEdit && <p className="msg error">This article is {STATUS_LABELS[article.status].toLowerCase()}. Send it back for changes to edit it.</p>}
      {error === "outline" && <p role="alert" className="msg error">The outline needs a title and at least one section.</p>}
      {usableCount === 0 && <p className="msg error">This topic has no usable claims yet. Add a source with claims on the topic page first.</p>}

      {!outline ? (
        canEdit && usableCount > 0 && (
          <div className="panel stack">
            <p>The AI proposes an outline from your {usableCount} saved claim{usableCount === 1 ? "" : "s"}. You can edit it before any drafting.</p>
            <GenerateForm articleId={article.id} kind="outline" label="Write an outline" pendingLabel="Writing the outline…" />
          </div>
        )
      ) : (
        <form action={saveOutlineAction} className="panel stack">
          <input type="hidden" name="articleId" value={article.id} />
          <input type="hidden" name="sectionCount" value={outline.sections.length} />
          <label>Title<input name="title" defaultValue={outline.title} required maxLength={200} disabled={!canEdit} /></label>
          <label>Angle<input name="angle" defaultValue={outline.angle} maxLength={500} disabled={!canEdit} /></label>
          {outline.sections.map((s, i) => (
            <fieldset key={i} className="section-edit">
              <legend>Section {i + 1}</legend>
              <input type="hidden" name={`keys_${i}`} value={s.claimKeys.join(",")} />
              <label>Heading<input name={`heading_${i}`} defaultValue={s.heading} maxLength={200} disabled={!canEdit} /></label>
              <label>Purpose<textarea name={`purpose_${i}`} defaultValue={s.purpose} rows={2} maxLength={500} disabled={!canEdit} /></label>
              <label>Question for you, the author (optional)<input name={`prompt_${i}`} defaultValue={s.experiencePrompt ?? ""} maxLength={400} disabled={!canEdit} /></label>
              {s.claimKeys.length > 0 && <ul className="muted small">{s.claimKeys.map((k) => <li key={k}>{claimText(k) ?? "(claim removed)"}</li>)}</ul>}
              {canEdit && <label className="check"><input type="checkbox" name={`remove_${i}`} /> Remove this section</label>}
            </fieldset>
          ))}
          {canEdit && <div className="row actions"><button type="submit">Save outline</button></div>}
        </form>
      )}
      {outline && canEdit && usableCount > 0 && (
        <div className="stack" style={{ marginTop: ".75rem" }}>
          <GenerateForm articleId={article.id} kind="outline" label="Write a new outline" pendingLabel="Writing the outline…" secondary />
          <p className="muted small">A new outline replaces this one. Save your edits first if you want to keep them.</p>
        </div>
      )}

      {outline && (
        <>
          <h2>2. Draft</h2>
          {canEdit && (
            <div className="stack">
              <p className="muted">
                Every fact must cite a saved claim. Numbers that aren’t in the cited claims, uncited facts and removed claims are flagged below.
              </p>
              {hasDraft && hasHumanWork && (
                <p className="msg error">Writing a new draft replaces your edits and your own words. The earlier version stays in the history below, but you can’t restore it from here yet.</p>
              )}
              <GenerateForm articleId={article.id} kind="draft" label={hasDraft ? "Write a new draft" : "Write the draft"} pendingLabel="Writing the draft…" secondary={hasDraft} />
            </div>
          )}
        </>
      )}

      {hasDraft && (
        <>
          <section id="review" className="panel stack">
            <h3 style={{ margin: 0 }}>Review checklist</h3>
            <ul className="checklist">
              <li className={analysis.flaggedBlocks === 0 ? "done" : "todo"}>
                Every fact cites a saved claim and passes the number check: <strong>{analysis.flaggedBlocks}</strong> block{analysis.flaggedBlocks === 1 ? "" : "s"} to fix
              </li>
              <li className={analysis.qaConcerns === 0 ? "done" : "todo"}>
                AI fact-check notes resolved: <strong>{analysis.qaConcerns}</strong> open
              </li>
              <li className={analysis.unverifiedSources.length === 0 ? "done" : "todo"}>
                Cited sources checked and marked Verified: <strong>{analysis.unverifiedSources.length}</strong> still unverified
              </li>
              <li className={analysis.openPlaceholders === 0 ? "done" : "todo"}>
                “Your turn” prompts answered or deleted: <strong>{analysis.openPlaceholders}</strong> open
              </li>
              <li className={!article.requiresSensitiveReview || article.sensitiveReviewCompletedAt ? "done" : "todo"}>
                Sensitive claims (legal, financial, health or safety) reviewed, if any
              </li>
            </ul>

            {canEdit && (
              <>
                <GenerateForm articleId={article.id} kind="qa" label="Run AI fact-check" pendingLabel="Checking the facts…" secondary />
                <p className="muted small">Asks the AI whether each fact says more than its sources do. It can miss things, so keep reading the sources yourself.</p>
              </>
            )}

            {analysis.unverifiedSources.length > 0 && (
              <div className="stack">
                <strong>Sources to check</strong>
                {analysis.unverifiedSources.map((c) => (
                  <form key={c.sourceId} action={setSourceVerificationAction} className="row actions">
                    <Where id={article.id} v={version} />
                    <input type="hidden" name="sourceId" value={c.sourceId} />
                    <a href={c.url} target="_blank" rel="noopener noreferrer">{c.sourceTitle}</a>
                    <select name="status" defaultValue="verified" aria-label={`Verification for ${c.sourceTitle}`}>
                      <option value="verified">Verified (I checked the page)</option>
                      <option value="disputed">Disputed</option>
                      <option value="outdated">Outdated</option>
                    </select>
                    <button type="submit" className="secondary">Save</button>
                  </form>
                ))}
              </div>
            )}

            {canEdit && (
              <form action={setSensitiveAction} className="stack">
                <Where id={article.id} v={version} />
                <label className="check"><input type="checkbox" name="requires" defaultChecked={article.requiresSensitiveReview} /> This article makes legal, financial, health or safety claims</label>
                {article.requiresSensitiveReview && (
                  <label className="check"><input type="checkbox" name="reviewed" defaultChecked={article.sensitiveReviewCompletedAt !== null} /> I have reviewed those claims myself (any edit resets this)</label>
                )}
                <div><button type="submit" className="secondary">Save</button></div>
              </form>
            )}

            {article.status !== "approved" && article.status !== "published" && article.status !== "archived" && blockers.length > 0 && (
              <div>
                <strong>Still in the way of approval:</strong>
                <ul className="small">{blockers.map((r) => <li key={r}>{r}</li>)}</ul>
              </div>
            )}

            <div className="row actions">
              {(article.status === "draft" || article.status === "changes_requested") && (
                <form action={submitReviewAction}><Where id={article.id} v={version} /><button type="submit">Submit for review</button></form>
              )}
              {article.status === "in_review" && (
                <>
                  <form action={approveAction}><Where id={article.id} v={version} /><button type="submit" disabled={!gate.ok}>Approve</button></form>
                  <form action={requestChangesAction}><Where id={article.id} v={version} /><button type="submit" className="secondary">Send back for changes</button></form>
                </>
              )}
              {article.status === "approved" && (
                <>
                  <span className="msg ok">Approved. Publishing comes in the next milestone.</span>
                  <form action={requestChangesAction}><Where id={article.id} v={version} /><button type="submit" className="secondary">Withdraw approval</button></form>
                </>
              )}
            </div>
            {article.status === "in_review" && !gate.ok && <p className="muted small">Approve unlocks when everything above is done.</p>}
          </section>

          {(article.status === "approved" || article.status === "published" || jobs.length > 0) && (
            <section id="publish" className="panel stack">
              <h3 style={{ margin: 0 }}>Publish</h3>
              {article.status === "published" && (
                <>
                  <p className="msg ok">
                    Live on the site: <Link href={`/blog/${article.slug}`} target="_blank">{siteUrl()}/blog/{article.slug}</Link>
                    {article.publishedAt ? `, since ${formatUtc(article.publishedAt)}` : ""}.
                  </p>
                  <form action={requestChangesAction}><Where id={article.id} v={version} /><button type="submit" className="secondary">Unpublish and send back for changes</button></form>
                </>
              )}
              {article.status === "approved" && publishGate && !publishGate.ok && (
                <div>
                  <strong>It can't be published right now:</strong>
                  <ul className="small">{publishGate.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
                  <p className="muted small">Something changed since approval. Send it back for changes, fix it, and approve again.</p>
                </div>
              )}
              {article.status === "approved" && publishGate?.ok && (
                <form action={publishAction} className="stack">
                  <Where id={article.id} v={version} />
                  <label>Author name (shown under the title)<input name="author" defaultValue={article.author ?? process.env.SITE_AUTHOR ?? ""} maxLength={120} /></label>
                  <label>
                    Note about AI involvement (shown under the title)
                    <textarea name="aiDisclosure" rows={2} maxLength={500} defaultValue={article.aiDisclosure ?? DEFAULT_AI_DISCLOSURE} />
                  </label>
                  <p className="muted small">Leave it empty and readers won’t be told AI helped. Edit it so it’s true for this article.</p>
                  <label>Search description (optional, up to 300 characters)<input name="seoDescription" defaultValue={article.seoDescription ?? ""} maxLength={300} placeholder="Defaults to the first paragraph" /></label>
                  <label>Schedule for (optional)<input name="scheduledAt" type="datetime-local" /></label>
                  <p className="muted small">Times use this computer’s time zone ({timeZone}). Scheduled jobs run only while <code>npm run worker</code> is running.</p>
                  <div className="row actions">
                    <button type="submit" name="mode" value="now">Publish now</button>
                    <button type="submit" name="mode" value="schedule" className="secondary">Schedule for the time above</button>
                  </div>
                </form>
              )}
              {article.status !== "approved" && article.status !== "published" && <p className="muted">Approve the article to publish it.</p>}
              {jobs.length > 0 && (
                <div className="stack">
                  <strong>Publishing log</strong>
                  <JobList rows={jobs} returnTo={`/admin/articles/${article.id}`} />
                </div>
              )}
            </section>
          )}

          <div className="panel summary">
            <p>
              <strong>{analysis.wordCount}</strong> words · <strong className={analysis.flaggedBlocks ? "bad" : "good"}>{analysis.flaggedBlocks}</strong> block{analysis.flaggedBlocks === 1 ? "" : "s"} to fix ·{" "}
              <strong>{analysis.openPlaceholders}</strong> “your turn” prompt{analysis.openPlaceholders === 1 ? "" : "s"}
            </p>
          </div>

          {article.blocks.map((section, si) => (
            <section key={si} id={`sec${si}`} className="draft-section">
              <h3>{section.heading}</h3>
              {canEdit && (
                <details>
                  <summary>Rename section</summary>
                  <form action={renameSectionAction} className="row actions">
                    <Where id={article.id} v={version} si={si} />
                    <input name="heading" defaultValue={section.heading} required maxLength={200} aria-label="Section heading" />
                    <button type="submit" className="secondary">Save</button>
                  </form>
                </details>
              )}
              {section.blocks.map((b, bi) => (
                <Block key={bi} id={article.id} v={version} si={si} bi={bi} b={b} a={analysis.sections[si].blocks[bi]} claims={claims} canEdit={canEdit} />
              ))}
              {canEdit && (
                <details>
                  <summary>Add a block to this section</summary>
                  <form action={addBlockAction} className="stack">
                    <Where id={article.id} v={version} si={si} />
                    <label>Text<textarea name="text" rows={3} required maxLength={1500} /></label>
                    <KindSelect value="own" />
                    <CitePicker claims={claims} selected={new Set()} />
                    <button type="submit">Add block</button>
                  </form>
                </details>
              )}
            </section>
          ))}

          <details>
            <summary>Markdown (what will be published)</summary>
            <pre className="md">{article.body}</pre>
          </details>
          <details>
            <summary>History</summary>
            <ul className="history small">
              {history.map((h) => (
                <li key={h.id}>
                  <span className="muted">{h.createdAt.toISOString().slice(0, 16).replace("T", " ")} UTC</span> · {h.editor.startsWith("ai:") ? `AI (${h.editor.slice(3)})` : "You"} · {h.diffSummary}
                </li>
              ))}
            </ul>
          </details>
        </>
      )}
    </>
  );
}
