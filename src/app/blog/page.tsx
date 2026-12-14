import type { Metadata } from "next";
import Link from "next/link";
import { listPublished } from "@/lib/publishing/service";
import { formatDate, siteName, siteTagline, siteUrl } from "@/lib/site";

export const dynamic = "force-dynamic";

export function generateMetadata(): Metadata {
  return {
    title: siteName(),
    description: siteTagline() || undefined,
    alternates: { canonical: `${siteUrl()}/blog` },
  };
}

export default async function BlogIndex() {
  const posts = await listPublished();
  return (
    <>
      <section className="site-hero">
        <h1>{siteName()}</h1>
        {siteTagline() && <p className="site-tagline">{siteTagline()}</p>}
        {/* An easing curve, drawn once on load: the one moment of motion on the site. */}
        <svg className="site-curve" viewBox="0 0 640 120" role="img" aria-label="An ease-in-out curve">
          <line className="site-handle" x1="12" y1="104" x2="150" y2="104" />
          <line className="site-handle" x1="490" y1="16" x2="628" y2="16" />
          <path className="site-path" pathLength="1" d="M12 104 C 220 104, 420 16, 628 16" />
          <rect className="site-key" x="6" y="98" width="12" height="12" transform="rotate(45 12 104)" />
          <rect className="site-key" x="622" y="10" width="12" height="12" transform="rotate(45 628 16)" />
        </svg>
      </section>

      {posts.length === 0 ? (
        <p className="site-empty">Nothing is published yet. The first article will appear here.</p>
      ) : (
        <ul className="site-list">
          {posts.map((p) => (
            <li key={p.slug}>
              <h2><Link href={`/blog/${p.slug}`}>{p.title}</Link></h2>
              {p.summary && <p className="site-summary">{p.summary}</p>}
              <p className="site-meta">
                <time dateTime={p.publishedAt?.toISOString()}>{formatDate(p.publishedAt)}</time>
                {p.author && <span>By {p.author}</span>}
              </p>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
