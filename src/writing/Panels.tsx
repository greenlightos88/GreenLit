/** The lists beside the page. Closed until asked for. */
import { Link } from "@tanstack/react-router";
import { useMutation, useQuery } from "convex/react";
import { eighths } from "@domain/writing/lines";
import { nameKey } from "@domain/writing/reading";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { Icon } from "@/components/Icon";
import { attempt, plural, say, when } from "@/workspace/ui";
import { setPreference, usePreference } from "@/workspace/preferences";
import { useReadNow } from "@/workspace/useReadNow";
import type { Preferences } from "@/workspace/preferences";
import type { EditorStatus } from "./editor";

export function Outline({ status, documentId, script, onJump, onMove, onVersion, onClose }: {
  status?: EditorStatus; documentId: Id<"writingDocuments">; script: boolean;
  onJump: (line: number) => void; onMove: (line: number, direction: 1 | -1) => void; onVersion: (number: number) => void; onClose: () => void;
}) {
  const tab = usePreference("outlineTab");
  const tabs: [Preferences["outlineTab"], string][] = script ? [["scenes", "Scenes"], ["people", "People"], ["history", "Versions"]] : [["scenes", "Headings"], ["history", "Versions"]];
  const at = tabs.some(([id]) => id === tab) ? tab : "scenes";
  return (
    <aside className="w-side w-left" aria-label="Outline">
      <div className="w-tabs">
        {tabs.map(([id, label]) => <button key={id} type="button" aria-pressed={at === id} onClick={() => setPreference({ outlineTab: id })}>{label}</button>)}
        <button type="button" className="g-icon" aria-label="Close outline" onClick={onClose}><Icon name="close" /></button>
      </div>
      {at === "history" ? <Versions documentId={documentId} onOpen={onVersion} /> : at === "people" ? <Speakers status={status} onJump={onJump} /> : script ? <SceneList status={status} onJump={onJump} onMove={onMove} /> : (
        <ol className="w-list">
          {status?.headings.map((h) => <li key={h.line} style={{ paddingLeft: (h.level - 1) * 14 }}><button type="button" onClick={() => onJump(h.line)}>{h.text}</button></li>)}
          {status && !status.headings.length ? <li className="w-none">Lines that start with # show up here.</li> : null}
        </ol>
      )}
    </aside>
  );
}

function SceneList({ status, onJump, onMove }: { status?: EditorStatus; onJump: (line: number) => void; onMove: (line: number, direction: 1 | -1) => void }) {
  const outline = status?.survey?.outline ?? [];
  const here = outline.findLast((o) => !o.section && o.line <= (status?.line ?? 0));
  if (status && !outline.length) return <p className="w-none">Scenes appear here as you write them.</p>;
  return (
    <ol className="w-list">
      {outline.map((o) => (
        <li key={o.line} className={o.section ? "section" : ""}>
          <button type="button" aria-current={o === here ? "true" : undefined} onClick={() => onJump(o.line)}>
            {o.section ? null : <b>{o.number}</b>}
            <span>{o.text}{o.synopsis ? <small>{o.synopsis}</small> : null}</span>
            {o.section ? null : <em title="Length in eighths of a page">{eighths(o.rows)}</em>}
          </button>
          {o === here ? (
            <div className="w-move">
              <button type="button" className="g-icon" aria-label="Move scene up" title="Move scene up" onClick={() => onMove(o.line, -1)}><Icon name="down" style={{ rotate: "180deg" }} /></button>
              <button type="button" className="g-icon" aria-label="Move scene down" title="Move scene down" onClick={() => onMove(o.line, 1)}><Icon name="down" /></button>
            </div>
          ) : null}
        </li>
      ))}
    </ol>
  );
}

function Speakers({ status, onJump }: { status?: EditorStatus; onJump: (line: number) => void }) {
  const speakers = status?.survey?.speakers ?? [];
  if (!speakers.length) return <p className="w-none">Everyone who speaks shows up here.</p>;
  return (
    <ol className="w-list">
      {speakers.map((s) => <li key={s.name}><button type="button" onClick={() => onJump(s.firstLine)}><span>{s.name}<small>{plural(s.cues, "speech", "speeches")}, {plural(s.words, "word")}</small></span></button></li>)}
    </ol>
  );
}

const WHY: Record<string, string> = {
  auto: "Saved while writing", named: "Named", "before-restore": "Before going back", restore: "Went back",
  "before-change": "Before a suggested change", change: "Suggested change applied", "change-undone": "Suggested change undone", copy: "Kept copy",
};
function Versions({ documentId, onOpen }: { documentId: Id<"writingDocuments">; onOpen: (number: number) => void }) {
  const list = useQuery(api.writing.listRevisions, { documentId });
  if (!list) return <p className="w-none" role="status">Loading…</p>;
  return (
    <ol className="w-list">
      {list.map((r) => (
        <li key={r.number}>
          <button type="button" aria-current={r.current ? "true" : undefined} onClick={() => onOpen(r.number)}>
            <b>{r.number}</b><span>{r.label ?? WHY[r.reason] ?? "Saved"}<small>{when(r.createdAt)}, {plural(r.words, "word")}</small></span>
          </button>
        </li>
      ))}
    </ol>
  );
}

/** Facts and suggestions about the scene the cursor is in. */
export function SceneNotes({ status, projectId, documentId, onClose }: { status?: EditorStatus; projectId: Id<"projects">; documentId: Id<"writingDocuments">; onClose: () => void }) {
  const w = useQuery(api.story.getWorkspace, { projectId });
  const decide = useMutation(api.story.decideClaims);
  const outline = status?.survey?.outline.filter((o) => !o.section) ?? [];
  // Sooner when a scene was added or removed, since the notes would sit on the wrong one until it is read.
  useReadNow(projectId, w?.main?._id === documentId && w.story !== null && w.story.scenes.length !== outline.length ? 10_000 : 180_000);
  const index = outline.findLastIndex((o) => o.line <= (status?.line ?? 0));
  const scene = w?.main?._id === documentId ? w.story?.scenes[index] : undefined;
  const names = new Set([...(scene?.people ?? []), scene?.place ?? ""].map(nameKey).filter(Boolean));
  const facts = w?.facts.filter((f) => f.bases.some((b) => b.sceneKey === scene?.key) || names.has(nameKey(f.name))
    || (f.kind === "relationship" && [...names].filter((n) => nameKey(f.name).includes(n)).length > 1)) ?? [];
  const claims = w?.claims.filter((c) => c.state === "pending" && c.evidence[0]?.sceneKey === scene?.key) ?? [];
  const act = async (claim: (typeof claims)[number], action: "approve" | "defer" | "reject") => {
    const done = await attempt(decide({ documentId: claim.documentId, items: [{ claimKey: claim.key, signature: claim.signature, action }] }));
    if (done) say(`${claim.title}: ${{ approve: "now a story fact", defer: "saved for later", reject: "dismissed" }[action]}.`);
  };
  return (
    <aside className="w-side w-right" aria-label="This scene">
      <div className="w-tabs"><strong>{scene ? `Scene ${scene.number}` : "This scene"}</strong><button type="button" className="g-icon" aria-label="Close story notes" onClick={onClose}><Icon name="close" /></button></div>
      {!w ? <p className="w-none" role="status">Loading…</p> : !scene ? <p className="w-none">Facts about the scene you are in show up here, once it is saved.</p> : (
        <>
          {facts.length ? <h3>Story facts</h3> : <p className="w-none">No approved facts touch this scene yet.</p>}
          {facts.map((f) => {
            const off = f.check.status === "differs" && !f.check.kept;
            const text = [f.fields.physicalPresentation, f.fields.description, f.fields.currentState, f.fields.statement].find((x) => typeof x === "string" && x) as string | undefined;
            return <p key={f.objectKey} className="w-fact"><strong>{f.name}</strong>{text ? ` ${text}` : ""}{off ? <span className="tag warn"><Icon name="alert" />The script now differs</span> : null}</p>;
          })}
          {claims.length ? <h3>Suggested here</h3> : null}
          {claims.map((c) => (
            <div key={c.key} className="w-claim">
              <p><strong>{c.title}</strong> {String(c.fields.physicalPresentation ?? c.fields.description ?? c.fields.currentState ?? c.fields.statement ?? c.fields.text ?? "")}</p>
              <div className="g-actions">
                <button type="button" className="g-button small" onClick={() => void act(c, "approve")}>Approve</button>
                <button type="button" className="g-button quiet small" onClick={() => void act(c, "defer")}>Later</button>
                <button type="button" className="g-button quiet small" onClick={() => void act(c, "reject")}>Dismiss</button>
              </div>
            </div>
          ))}
          <p style={{ marginTop: 18 }}><Link className="g-link" to="/p/$projectId" params={{ projectId }} hash="review">Everything about the story</Link></p>
        </>
      )}
    </aside>
  );
}
