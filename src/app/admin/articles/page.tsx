import Link from "next/link";
import { listArticles } from "@/lib/articles/service";

export const dynamic = "force-dynamic";

const STATUS: Record<string, string> = {
  draft: "Draft", in_review: "In review", changes_requested: "Changes requested", approved: "Approved", published: "Published", archived: "Archived",
};

export default async function ArticlesPage() {
  const rows = await listArticles();
  return (
    <>
      <h1>Articles</h1>
      {rows.length === 0 ? (
        <p className="muted">No articles yet. Open a topic with saved claims and choose “Start an article”.</p>
      ) : (
        <ul className="list">
          {rows.map((a) => (
            <li key={a.id}>
              <Link href={`/admin/articles/${a.id}`} className="item-title">{a.title}</Link>
              <span className="meta">
                {a.blocks.length > 0 ? "Draft written" : a.outline ? "Outline ready" : "Not started"}
                {a.factualUncertaintyFlag ? " · needs fact-checking" : ""}
              </span>
              <span className="chip">{STATUS[a.status]}</span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
