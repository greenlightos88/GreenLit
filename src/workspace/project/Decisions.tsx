/** Every decision, newest first. The list only grows. */
import { useMutation, useQuery } from "convex/react";
import type { Id } from "../../../convex/_generated/dataModel";
import { api } from "../../../convex/_generated/api";
import { attempt, say, when } from "../ui";
import { useProject, useSome } from "./shared";

const WORDS = {
  approve: "Approved", "edit-approve": "Approved with your wording", reject: "Dismissed", defer: "Saved for later", reopen: "Brought back to review",
  author: "Written by you", revise: "Revised", retire: "Retired", restore: "Restored", keep: "Kept, though the script differs",
} as const;

export function Decisions({ onOpen }: { onOpen: (key: string) => void }) {
  const { project, documents } = useProject();
  const history = useQuery(api.story.listHistory, { projectId: project._id });
  const changes = useQuery(api.story.listChanges, { projectId: project._id });
  const decide = useMutation(api.story.decideChange);
  const applied = (changes ?? []).filter((c) => c.status === "applied" || c.status === "undone");
  const rows = [
    ...(history ?? []).map((e) => ({ id: e._id as string, at: e.decidedAt, title: e.title, note: [WORDS[e.action], e.revision ? `from revision ${e.revision}` : "", e.version ? `fact version ${e.version}` : "", e.note].filter(Boolean).join(" · "), open: e.objectKey, change: undefined })),
    ...applied.map((c) => ({ id: c._id as string, at: c.decidedAt ?? c.createdAt, title: "Script changed", note: `${c.reason} · ${c.status === "undone" ? "Undone" : "Applied"}, revision ${c.appliedRevision}`, open: null, change: c })),
  ].sort((a, b) => b.at - a.at);
  const { some, more } = useSome(rows, 8);
  return (
    <section id="decisions" aria-labelledby="h-decisions">
      <div className="head"><div><h2 id="h-decisions">Decisions</h2><p>A record of what you decided and when. Nothing is removed from it.</p></div></div>
      <ul className="rows">
        {some.map((r) => (
          <li key={r.id}>
            {r.open ? <button type="button" className="what" onClick={() => onOpen(r.open!)}><strong>{r.title}</strong><small>{r.note}</small></button> : <span className="what"><strong>{r.title}</strong><small>{r.note}</small></span>}
            <span className="tag">
              {r.change?.status === "applied" ? <Undo onUndo={async (version) => { if (await attempt(decide({ changeId: r.change!._id, action: "undo", baseVersion: version }))) say("The script is back as it was."); }} documentId={r.change.documentId} known={documents.some((d) => d._id === r.change!.documentId)} /> : null}
              {when(r.at)}
            </span>
          </li>
        ))}
      </ul>
      {history && !rows.length ? <p className="none">None yet.</p> : null}
      {more}
    </section>
  );
}
function Undo({ documentId, known, onUndo }: { documentId: Id<"writingDocuments">; known: boolean; onUndo: (version: number) => void }) {
  const head = useQuery(api.writing.getDocument, known ? { documentId } : "skip");
  return head ? <button type="button" className="g-button small" onClick={() => onUndo(head.headVersion)}>Undo</button> : null;
}
