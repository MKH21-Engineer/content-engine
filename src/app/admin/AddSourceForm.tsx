"use client";

import { useActionState } from "react";
import { addSourceAction } from "./actions";

export function AddSourceForm({ topicId }: { topicId: string }) {
  const [state, action, pending] = useActionState(addSourceAction, null);
  return (
    <form action={action} className="stack panel">
      <h2>Add a source</h2>
      <input type="hidden" name="topicId" value={topicId} />
      <label>
        Link to a web page
        <input name="url" type="url" required placeholder="https://" disabled={pending} />
      </label>
      <label className="check">
        <input name="linkOnly" type="checkbox" disabled={pending} />
        Save the link only (don’t read the page)
      </label>
      <div className="row actions">
        <button type="submit" disabled={pending}>{pending ? "Reading the page…" : "Add source"}</button>
        {state && (
          <div role={state.ok ? "status" : "alert"} className={state.ok ? "msg ok" : "msg error"}>
            <p>{state.message}</p>
            {state.notes?.map((n) => <p key={n} className="muted">{n}</p>)}
          </div>
        )}
      </div>
    </form>
  );
}
