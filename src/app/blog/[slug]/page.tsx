import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getPublishedBySlug } from "@/lib/publishing/service";
import { formatDate, siteName, siteUrl } from "@/lib/site";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const found = await getPublishedBySlug((await params).slug);
  if (!found) return { title: "Not found" };
  const { article } = found;
  const description = article.seoDescription || article.summary || undefined;
  return {
    title: article.seoTitle || article.title,
    description,
    alternates: { canonical: `${siteUrl()}/blog/${article.slug}` },
    openGraph: {
      type: "article",
      title: article.seoTitle || article.title,
      description,
      siteName: siteName(),
      publishedTime: article.publishedAt?.toISOString(),
      authors: article.author ? [article.author] : undefined,
    },
  };
}

export default async function ArticlePage({ params }: Props) {
  const found = await getPublishedBySlug((await params).slug);
  if (!found) notFound();
  const { article, doc } = found;

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Article",
    headline: article.title,
    datePublished: article.publishedAt?.toISOString(),
    description: article.seoDescription || article.summary || undefined,
    author: article.author ? { "@type": "Person", name: article.author } : undefined,
    mainEntityOfPage: `${siteUrl()}/blog/${article.slug}`,
  };

  return (
    <article className="site-article">
      <p><Link href="/blog" className="site-back">All articles</Link></p>
      <h1>{article.title}</h1>
      <p className="site-meta">
        <time dateTime={article.publishedAt?.toISOString()}>{formatDate(article.publishedAt)}</time>
        {article.author && <span>By {article.author}</span>}
      </p>
      {article.aiDisclosure && <p className="site-disclosure">{article.aiDisclosure}</p>}

      {doc.sections.map((section, i) => (
        <section key={i}>
          {section.heading && <h2>{section.heading}</h2>}
          {section.paragraphs.map((p, j) => (
            <p key={j} className="site-para">
              {p.text}
              {p.refs.map((n) => (
                <sup key={n} className="site-ref"><a href={`#source-${n}`} aria-label={`Source ${n}`}>{n}</a></sup>
              ))}
            </p>
          ))}
        </section>
      ))}

      {doc.sources.length > 0 && (
        <section className="site-sources">
          <h2>Sources</h2>
          <ol>
            {doc.sources.map((s) => (
              <li key={s.n} id={`source-${s.n}`} value={s.n}>
                {s.label}
                {s.url && (
                  <>
                    {" "}
                    <a href={s.url} target="_blank" rel="noopener noreferrer">{new URL(s.url).hostname.replace(/^www\./, "")}</a>
                  </>
                )}
              </li>
            ))}
          </ol>
        </section>
      )}
      {/* JSON-LD: "<" is escaped so article text can never close the script tag. */}
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }} />
    </article>
  );
}
