import type { ReactNode } from "react";
import Link from "next/link";
import { siteName } from "@/lib/site";
import "./site.css";

export default function BlogLayout({ children }: { children: ReactNode }) {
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
        </div>
      </footer>
    </div>
  );
}
