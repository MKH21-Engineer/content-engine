import Link from "next/link";
import type { ReactNode } from "react";

export default function AdminLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <header className="bar">
        <div className="wrap bar-inner">
          <Link href="/admin/topics" className="brand">Content engine</Link>
          <nav aria-label="Admin">
            <Link href="/admin/topics">Topics</Link> <Link href="/admin/articles">Articles</Link> <Link href="/admin/publishing">Publishing</Link>{" "}
            <Link href="/blog" target="_blank">View site</Link>
          </nav>
        </div>
      </header>
      <main className="wrap">{children}</main>
    </>
  );
}
