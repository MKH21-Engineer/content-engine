import type { ReactNode } from "react";
import Link from "next/link";
import { trackerScriptUrl } from "@/lib/analytics/tracker";
import { siteName } from "@/lib/site";
import "./site.css";

export default function BlogLayout({ children }: { children: ReactNode }) {
  // Reading statistics with Umami, on public pages only (never the admin). Cookieless; honours Do Not Track.
  const umamiId = process.env.UMAMI_WEBSITE_ID?.trim();
  const umamiScript = trackerScriptUrl();
  const umamiDomains = process.env.UMAMI_DOMAINS?.trim();
  return (
    <div className="site">
      <div className="site-progress" aria-hidden="true" />
      <header className="site-head">
        <div className="site-wrap">
          <Link href="/blog" className="site-name">{siteName()}</Link>
        </div>
      </header>
      <main className="site-wrap site-main">{children}</main>
      <footer className="site-foot">
        <div className="site-wrap">
          <p>Every fact in these articles links to the source it came from.</p>
          {umamiId && <p>Reading statistics are collected with Umami, which uses no cookies.</p>}
        </div>
      </footer>
      {umamiId && <script defer src={umamiScript} data-website-id={umamiId} data-do-not-track="true" {...(umamiDomains ? { "data-domains": umamiDomains } : {})} />}
    </div>
  );
}
