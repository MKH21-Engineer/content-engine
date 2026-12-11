import Link from "next/link";
import { notFound } from "next/navigation";
import { ISSUE_LABELS } from "@/lib/articles/analysis";
import { ArticleNotFoundError } from "@/lib/articles/errors";
import { isUsableClaim } from "@/lib/articles/claim-keys";
import { getArticleView } from "@/lib/articles/service";
import { VERIFICATION_LABELS } from "@/lib/labels";
import { idSchema } from "@/lib/validation";
import { saveOutlineAction } from "../../article-actions";
import { GenerateForm } from "../../GenerateForm";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string }> };

const KIND_LABELS = { fact: "Fact", voice: "Framing", experience: "Your turn" } as const;
const STATUS_LABELS: Record<string, string> = {
  draft: "Draft", in_review: "In review", changes_requested: "Changes requested", approved: "Approved", published: "Published", archived: "Archived",
};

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
  const { article, topic, claims, analysis } = view;
  const { error } = await searchParams;
  const outline = article.outline;
  const hasDraft = article.blocks.length > 0;
  const editable = ["draft", "in_review", "changes_requested"].includes(article.status);
  const usableCount = claims.filter(isUsableClaim).length;
  const claimText = (key: string) => claims.find((c) => c.key === key)?.claim;

  return (
    <>
      <p><Link href={topic ? `/admin/topics/${topic.id}` : "/admin/articles"}>← {topic ? "Back to topic" : "All articles"}</Link></p>
      <h1>{article.title}</h1>
      <p className="meta">
        <span className="chip">{STATUS_LABELS[article.status]}</span>{" "}
        {article.factualUncertaintyFlag && <span className="chip verify-disputed">Needs fact-checking</span>}
      </p>

      <h2>1. Outline</h2>
      {!editable && <p className="msg error">This article is {STATUS_LABELS[article.status].toLowerCase()}, so it can’t be regenerated.</p>}
      {error === "outline" && <p role="alert" className="msg error">The outline needs a title and at least one section.</p>}
      {usableCount === 0 && (
        <p className="msg error">This topic has no usable claims yet. Add a source with claims on the topic page first.</p>
      )}

      {!outline ? (
        editable && usableCount > 0 && (
          <div className="panel stack">
            <p>The AI proposes an outline from your {usableCount} saved claim{usableCount === 1 ? "" : "s"}. You can edit it before any drafting.</p>
            <GenerateForm articleId={article.id} kind="outline" label="Write an outline" pendingLabel="Writing the outline…" />
          </div>
        )
      ) : (
        <form action={saveOutlineAction} className="panel stack">
          <input type="hidden" name="articleId" value={article.id} />
          <input type="hidden" name="sectionCount" value={outline.sections.length} />
          <label>Title<input name="title" defaultValue={outline.title} required maxLength={200} disabled={!editable} /></label>
          <label>Angle<input name="angle" defaultValue={outline.angle} maxLength={500} disabled={!editable} /></label>
          {outline.sections.map((s, i) => (
            <fieldset key={i} className="section-edit">
              <legend>Section {i + 1}</legend>
              <input type="hidden" name={`keys_${i}`} value={s.claimKeys.join(",")} />
              <label>Heading<input name={`heading_${i}`} defaultValue={s.heading} maxLength={200} disabled={!editable} /></label>
              <label>Purpose<textarea name={`purpose_${i}`} defaultValue={s.purpose} rows={2} maxLength={500} disabled={!editable} /></label>
              <label>Question for you, the author (optional)<input name={`prompt_${i}`} defaultValue={s.experiencePrompt ?? ""} maxLength={400} disabled={!editable} /></label>
              {s.claimKeys.length > 0 && (
                <ul className="muted small">
                  {s.claimKeys.map((k) => <li key={k}>{claimText(k) ?? "(claim removed)"}</li>)}
                </ul>
              )}
              {editable && <label className="check"><input type="checkbox" name={`remove_${i}`} /> Remove this section</label>}
            </fieldset>
          ))}
          {editable && (
            <div className="row actions">
              <button type="submit">Save outline</button>
            </div>
          )}
        </form>
      )}
      {outline && editable && usableCount > 0 && (
        <div className="stack" style={{ marginTop: ".75rem" }}>
          <GenerateForm articleId={article.id} kind="outline" label="Write a new outline" pendingLabel="Writing the outline…" secondary />
          <p className="muted small">A new outline replaces this one. Save your edits first if you want to keep them.</p>
        </div>
      )}

      {outline && (
        <>
          <h2>2. Draft</h2>
          {editable && (
            <div className="stack">
              <p className="muted">
                Every fact must cite a saved claim. Numbers that aren’t in the cited claims, uncited facts and removed claims are flagged below.
                {hasDraft && " Generating again replaces this draft; the old one stays in the revision history."}
              </p>
              <GenerateForm
                articleId={article.id}
                kind="draft"
                label={hasDraft ? "Write a new draft" : "Write the draft"}
                pendingLabel="Writing the draft…"
                secondary={hasDraft}
              />
            </div>
          )}

          {hasDraft && (
            <>
              <div className="panel summary">
                <p><strong>{analysis.wordCount}</strong> words · <strong className={analysis.flaggedBlocks ? "bad" : "good"}>{analysis.flaggedBlocks}</strong> block{analysis.flaggedBlocks === 1 ? "" : "s"} to fix · <strong>{analysis.openPlaceholders}</strong> “your turn” prompt{analysis.openPlaceholders === 1 ? "" : "s"} · <strong className={analysis.unverifiedSources.length ? "bad" : "good"}>{analysis.unverifiedSources.length}</strong> unverified source{analysis.unverifiedSources.length === 1 ? "" : "s"}</p>
                {analysis.unverifiedSources.length > 0 && topic && (
                  <p className="muted small">
                    Check these on the <Link href={`/admin/topics/${topic.id}`}>topic page</Link> and mark them Verified before approval:{" "}
                    {analysis.unverifiedSources.map((c) => c.sourceTitle).join("; ")}.
                  </p>
                )}
              </div>

              {article.blocks.map((section, si) => (
                <section key={si} className="draft-section">
                  <h3>{section.heading}</h3>
                  {section.blocks.map((b, bi) => {
                    const a = analysis.sections[si].blocks[bi];
                    return (
                      <div key={bi} className={`block block-${b.kind}${a.issues.length ? " flagged" : ""}`}>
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
                        {b.kind === "voice" && <p className="muted small">AI-written framing. Check it doesn’t imply a fact.</p>}
                      </div>
                    );
                  })}
                </section>
              ))}

              <details>
                <summary>Markdown (what will be published)</summary>
                <pre className="md">{article.body}</pre>
              </details>
            </>
          )}
        </>
      )}
    </>
  );
}
