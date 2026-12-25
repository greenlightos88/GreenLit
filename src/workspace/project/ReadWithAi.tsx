/** Optional reading by a model. Says what is sent and to whom, and sends nothing until asked. */
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { attempt, Dialog, plural, when } from "../ui";
import { useProject } from "./shared";

export function ReadWithAi({ documentId, onClose }: { documentId: Id<"writingDocuments">; onClose: () => void }) {
  const { project } = useProject();
  const status = useQuery(api.reader.status, { documentId });
  const consent = useMutation(api.reader.setConsent);
  const request = useMutation(api.reader.request);
  // One key per opening: pressing twice cannot send twice.
  const [requestKey, setRequestKey] = useState(() => crypto.randomUUID());
  const running = status?.runs.filter((r) => r.status === "queued" || r.status === "running") ?? [];
  return (
    <Dialog title="Read with AI" onClose={onClose}>
      {!status ? <p className="dim" role="status">Checking…</p> : (
        <>
          <p>A model reads your scenes and suggests what fixed rules cannot see: what people want, what they hide, how relationships turn. Each suggestion must quote your script, and each one waits for your decision. It cannot change your script or your facts.</p>
          {!status.configured ? <p className="g-note">AI reading is not set up on this server, so nothing can be sent. Everything else works without it.</p> : (
            <>
              <dl className="fields">
                <div><dt>What is sent</dt><dd>{status.next.scenes ? `${plural(status.next.scenes, "scene")} (about ${plural(Math.round(status.next.characters / 5.5), "word")}), with related approved facts and scene summaries` : "Nothing. Every scene has been read."}</dd></div>
                <div><dt>Sent to</dt><dd>Anthropic, model {status.model}. Anthropic keeps requests to this model for 30 days.</dd></div>
                {status.waiting > status.next.scenes ? <div><dt>Left for next time</dt><dd>{plural(status.waiting - status.next.scenes, "scene")}</dd></div> : null}
              </dl>
              {running.length ? <p className="g-note" role="status">Reading {plural(running.reduce((n, r) => n + r.scenes.length, 0), "scene")}… You can close this and keep writing.</p> : (
                <div className="g-actions">
                  {status.allowedAt ? (
                    <button
                      type="button" className="g-button main" disabled={!status.next.scenes}
                      onClick={async () => { await attempt(request({ documentId, requestKey })); setRequestKey(crypto.randomUUID()); }}
                    >Read {plural(status.next.scenes, "scene")}</button>
                  ) : <button type="button" className="g-button main" onClick={() => void attempt(consent({ projectId: project._id, allowed: true }))}>Allow for this project</button>}
                  {status.allowedAt ? <button type="button" className="g-button quiet" onClick={() => void attempt(consent({ projectId: project._id, allowed: false }))}>Stop allowing</button> : <span className="dim">Allowing does not send anything yet.</span>}
                </div>
              )}
            </>
          )}
          {status.runs.length ? (
            <div>
              <h3>Earlier readings</h3>
              <ul className="rows">
                {status.runs.slice(0, 5).map((r) => (
                  <li key={r._id}>
                    <span className="what">{plural(r.scenes.length, "scene")}, revision {r.revision}
                      <small>{r.status === "failed" ? r.error : r.status === "done" ? `${r.model}. ${plural(r.found, "suggestion")}${r.dropped ? `. ${r.dropped} left out because their quotes were not in the script` : ""}` : "Reading…"}</small>
                    </span>
                    <small>{when(r.createdAt)}</small>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </>
      )}
    </Dialog>
  );
}
