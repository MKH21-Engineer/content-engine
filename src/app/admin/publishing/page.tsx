import { listJobs } from "@/lib/publishing/service";
import { JobList } from "../JobList";

export const dynamic = "force-dynamic";

export default async function PublishingPage({ searchParams }: { searchParams: Promise<{ notice?: string; done?: string }> }) {
  const { notice, done } = await searchParams;
  const rows = await listJobs({ limit: 50 });
  return (
    <>
      <h1>Publishing</h1>
      <p className="muted">Every publish and scheduled publish, newest first. Scheduled jobs run only while <code>npm run worker</code> is running.</p>
      {notice && <p role="alert" className="banner error">{notice}</p>}
      {done && <p role="status" className="banner ok">{done}</p>}
      {rows.length === 0 ? <p className="muted">Nothing has been published or scheduled yet. Approve an article, then publish it from its page.</p> : <JobList rows={rows} returnTo="/admin/publishing" showArticle />}
    </>
  );
}
