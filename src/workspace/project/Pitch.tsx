/** The pitch document: built from approved facts, frozen when made, and printable. */
import { useMutation, useQuery } from "convex/react";
import { useRef, useState } from "react";
import type { ContentBlock } from "@domain/compiler/types";
import { api } from "../../../convex/_generated/api";
import { Icon } from "@/components/Icon";
import { printPage } from "@/writing/exports";
import { attempt, say, when } from "../ui";
import { useProject } from "./shared";
import type { Kind } from "./shared";

export function Pitch({ onAdd }: { onAdd: (kind?: Kind) => void }) {
  const { project, readiness, facts, main } = useProject();
  const result = useQuery(api.compilerPersistence.getLatestCompilation, { projectId: project._id });
  const snapshot = useMutation(api.snapshot.createCanonSnapshot);
  const compile = useMutation(api.compilerPersistence.compileSnapshot);
  const [busy, setBusy] = useState(false);
  const page = useRef<HTMLElement>(null);
  const missing = readiness.filter((r) => !r.done);
  const make = async () => {
    setBusy(true);
    const made = await attempt(snapshot({ projectId: project._id, label: `Pitch${main ? `, script revision ${main.revision}` : ""}` })
      .then(({ snapshotId }) => compile({ snapshotId, profileKey: "pitch-document" })));
    setBusy(false);
    if (made) say("The pitch document is ready.");
  };
  const newer = result && facts.filter((f) => f.updatedAt > result.document.createdAt).length;
  const adds: Partial<Record<string, Kind>> = { premise: "premise", themes: "theme" };
  return (
    <section id="pitch" aria-labelledby="h-pitch">
      <div className="head">
        <div><h2 id="h-pitch">Pitch</h2><p>{missing.length ? "Built from approved facts only. What is missing is left out and said so." : "Ready. Built from your approved facts only."}</p></div>
        <div className="g-actions">
          <button type="button" className="g-button main" disabled={busy || !facts.length} onClick={() => void make()}>{busy ? "Making…" : result ? "Make it again" : "Make the pitch"}</button>
          {result ? <button type="button" className="g-button" onClick={() => printPage(`${project.title}, pitch`, page.current!.innerHTML, "markdown")}>Print or PDF</button> : null}
        </div>
      </div>
      <ul className="ready">
        {readiness.map((r) => (
          <li key={r.id}>
            <strong>{r.done ? <Icon name="check" /> : null}{r.label}</strong>
            {r.done ? <small>{r.id === "conflicts" ? "Yes" : r.count}</small> : <small>{r.hint}</small>}
            {!r.done && adds[r.id] ? <button type="button" className="g-link" onClick={() => onAdd(adds[r.id])}><small>Write it here</small></button> : null}
          </li>
        ))}
      </ul>
      {result ? (
        <>
          <p className="g-note">
            Made {when(result.document.createdAt)}{result.snapshot?.label ? `. ${result.snapshot.label}` : ""}.
            {newer ? <strong>{newer} {newer === 1 ? "fact has" : "facts have"} changed since.</strong> : null}
          </p>
          <article className="pitch-doc" ref={page} aria-label="Pitch document">
            <h2>{project.title}</h2>
            {(result.sections as unknown as { _id: string; title: string; generatedProse: ContentBlock[] }[]).filter((s) => s.generatedProse.length).map((s) => (
              <div key={s._id}>
                <h3>{s.title}</h3>
                {s.generatedProse.map((b, i) => <p key={i}>{b.label ? <b>{b.label}: </b> : null}{b.text}{b.inference ? <em> (assembled, not quoted)</em> : null}</p>)}
              </div>
            ))}
          </article>
          {result.warnings.length ? (
            <details className="fold"><summary><Icon name="arrow" />What is missing <small>{result.warnings.length}</small></summary>
              <ul className="rows">{result.warnings.map((w) => <li key={w._id as string}><span className="what">{String(w.issue)}</span></li>)}</ul>
            </details>
          ) : null}
        </>
      ) : null}
    </section>
  );
}
