"use client";

import { useActionState } from "react";
import { createTopicAction } from "./actions";
import { PILLAR_LABELS } from "@/lib/labels";

export function NewTopicForm() {
  const [state, action, pending] = useActionState(createTopicAction, null);
  return (
    <form action={action} className="stack panel">
      <h2>Add a topic</h2>
      <label>
        Working title
        <input name="title" required minLength={3} maxLength={200} placeholder="e.g. Easing curves that survive handoff to engineering" />
      </label>
      <div className="row">
        <label>
          Content pillar
          <select name="pillar" defaultValue="motion_design">
            {Object.entries(PILLAR_LABELS).map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </select>
        </label>
        <label>
          Priority (0–100)
          <input name="priority" type="number" min={0} max={100} defaultValue={0} />
        </label>
      </div>
      <label>
        Question the article answers
        <input name="queryIntent" maxLength={300} placeholder="What does the reader want to know?" />
      </label>
      <label>
        Intended reader
        <input name="targetAudience" maxLength={300} placeholder="e.g. UI designers moving into motion" />
      </label>
      <label>
        Why this topic, and what you can add from experience
        <textarea name="rationale" rows={3} maxLength={2000} />
      </label>
      <div className="row actions">
        <button type="submit" disabled={pending}>{pending ? "Adding…" : "Add topic"}</button>
        {state && !state.ok && <p role="alert" className="msg error">{state.message}</p>}
      </div>
    </form>
  );
}
