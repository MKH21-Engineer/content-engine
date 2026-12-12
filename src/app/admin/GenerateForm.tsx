"use client";

import { useActionState } from "react";
import { generateDraftAction, generateOutlineAction, generateQaAction } from "./article-actions";

export function GenerateForm({
  articleId, kind, label, pendingLabel, secondary,
}: {
  articleId: string;
  kind: "outline" | "draft" | "qa";
  label: string;
  pendingLabel: string;
  secondary?: boolean;
}) {
  const [state, action, pending] = useActionState(kind === "outline" ? generateOutlineAction : kind === "qa" ? generateQaAction : generateDraftAction, null);
  return (
    <form action={action} className="row actions">
      <input type="hidden" name="articleId" value={articleId} />
      <button type="submit" disabled={pending} className={secondary ? "secondary" : undefined}>
        {pending ? pendingLabel : label}
      </button>
      {state && (
        <div role={state.ok ? "status" : "alert"} className={state.ok ? "msg ok" : "msg error"}>
          <p>{state.message}</p>
          {state.notes?.map((n) => <p key={n} className="muted">{n}</p>)}
        </div>
      )}
    </form>
  );
}
