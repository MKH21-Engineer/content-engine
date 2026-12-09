import Link from "next/link";
import { count, desc, eq } from "drizzle-orm";
import { db } from "@/lib/db/client";
import { sources, topics } from "@/lib/db/schema";
import { PILLAR_LABELS, TOPIC_STATUS_LABELS } from "@/lib/labels";
import { NewTopicForm } from "../NewTopicForm";

export const dynamic = "force-dynamic";

export default async function TopicsPage() {
  const rows = await db
    .select({ topic: topics, sourceCount: count(sources.id) })
    .from(topics)
    .leftJoin(sources, eq(sources.topicId, topics.id))
    .groupBy(topics.id)
    .orderBy(desc(topics.priority), desc(topics.createdAt));

  return (
    <>
      <h1>Topics</h1>
      {rows.length === 0 ? (
        <p className="muted">No topics yet. Add your first topic below.</p>
      ) : (
        <ul className="list">
          {rows.map(({ topic, sourceCount }) => (
            <li key={topic.id}>
              <Link href={`/admin/topics/${topic.id}`} className="item-title">{topic.title}</Link>
              <span className="meta">
                {PILLAR_LABELS[topic.pillar]} · Priority {topic.priority} · {sourceCount} source{sourceCount === 1 ? "" : "s"}
              </span>
              <span className={`chip status-${topic.status}`}>{TOPIC_STATUS_LABELS[topic.status]}</span>
            </li>
          ))}
        </ul>
      )}
      <NewTopicForm />
    </>
  );
}
