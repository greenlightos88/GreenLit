/** What the writer has approved. Every change makes a new version, and every version can come back. */
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { label } from "@domain/writing/memory";
import { api } from "../../../convex/_generated/api";
import { Icon } from "@/components/Icon";
import { attempt, Dialog, say, when } from "../ui";
import { FieldForm, FieldList, KINDS, kindOf, Quote, readable, Tag, useProject, useSome } from "./shared";
import type { FactItem, Kind } from "./shared";

export function Facts({ onOpen, onAdd }: { onOpen: (key: string) => void; onAdd: (kind?: Kind) => void }) {
  const { facts } = useProject();
  const kinds = Object.keys(KINDS).filter((k) => facts.some((f) => f.kind === k));
  return (
    <section id="facts" aria-labelledby="h-facts">
      <div className="head">
        <div><h2 id="h-facts">Story facts</h2><p>What you have approved. Only you can change these.</p></div>
        <button type="button" className="g-button small" onClick={() => onAdd()}><Icon name="plus" />Add a fact</button>
      </div>
      {!kinds.length ? <p className="none">None yet. Approve a suggestion, or add one yourself.</p> : null}
      {kinds.map((kind) => <Group key={kind} kind={kind} facts={facts.filter((f) => f.kind === kind)} onOpen={onOpen} />)}
    </section>
  );
}
function Group({ kind, facts, onOpen }: { kind: string; facts: FactItem[]; onOpen: (key: string) => void }) {
  const { some, more } = useSome(facts, 5);
  return (
    <>
      <h3 className="group">{kindOf(kind).many}{facts.length > 1 ? <small>{facts.length}</small> : null}</h3>
      <ul className="rows">
        {some.map((f) => (
          <li key={f.objectKey}>
            <button type="button" className="what" onClick={() => onOpen(f.objectKey)}>
              {kind === "premise" ? <span>{String(f.fields.text)}</span> : <><strong>{f.name}</strong><small className="clip">{readable(f.fields).map(([, v]) => v).join(" · ")}</small></>}
            </button>
            <Tag fact={f} />
          </li>
        ))}
      </ul>
      {more}
    </>
  );
}

export function FactDialog({ objectKey, onClose }: { objectKey: string; onClose: () => void }) {
  const { project, facts } = useProject();
  const fact = facts.find((f) => f.objectKey === objectKey);
  const versions = useQuery(api.story.getFactVersions, { projectId: project._id, objectKey });
  const revise = useMutation(api.story.reviseFact);
  const retire = useMutation(api.story.retireFact);
  const restore = useMutation(api.story.restoreFact);
  const [editing, setEditing] = useState(false);
  const target = { projectId: project._id, objectKey, expectedVersion: fact?.version ?? 0 };
  const name = fact?.name ?? versions?.[0]?.name ?? "Fact";
  const bringBack = (version: number) => attempt(restore({ projectId: project._id, objectKey, version }).then(() => true));
  return (
    <Dialog title={name} onClose={onClose}>
      {!fact ? <p className="g-note">This fact is retired. Bring back any version below.</p> : editing ? (
        <FieldForm
          kind={fact.kind} initial={{ ...fact.fields, ...(fact.kind === "premise" ? {} : { name: fact.name }) }} action="Save as a new version" onCancel={() => setEditing(false)}
          onSave={async (fields) => { if (!Object.keys(fields).length || (await attempt(revise({ ...target, fields }))) !== undefined) setEditing(false); }}
        />
      ) : (
        <>
          <div className="g-actions" style={{ marginTop: -8 }}><span className="dim">{kindOf(fact.kind).one}, version {fact.version}</span><Tag fact={fact} /></div>
          <FieldList fields={fact.fields} />
          {fact.bases.length ? <div><h3>Where it comes from</h3>{fact.bases.map((b) => <Quote key={b.claimKey} source={b} />)}</div> : <p className="dim">You wrote this yourself.</p>}
          <div className="g-actions">
            <button type="button" className="g-button main" onClick={() => setEditing(true)}>Edit</button>
            <button
              type="button" className="g-button quiet"
              onClick={async () => {
                if (!(await attempt(retire(target).then(() => true)))) return;
                onClose();
                say(`${fact.name} is retired. It stays in your decisions.`, () => void bringBack(fact.version));
              }}
            >Retire</button>
          </div>
        </>
      )}
      {versions && (versions.length > 1 || !fact) ? (
        <div>
          <h3>Versions</h3>
          <ul className="rows">
            {versions.map((v) => (
              <li key={v.version}>
                <span className="what">Version {v.version}{v.retired ? ", retired" : ""}<small className="clip">{readable(v.fields).map(([k, x]) => `${label(k)}: ${x}`).join(" · ") || v.name}</small></span>
                {v.version === fact?.version ? <small>Current</small> : v.retired ? <small>{when(v.createdAt)}</small>
                  : <button type="button" className="g-button small" title={when(v.createdAt)} onClick={async () => { if (await bringBack(v.version)) say(`Version ${v.version} is back.`); }}>Bring back</button>}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </Dialog>
  );
}

const CREATABLE = ["premise", "character", "relationship", "location", "story-beat", "theme", "world-rule"] as const;
type Creatable = (typeof CREATABLE)[number];
export function AddFact({ kind: first, onClose }: { kind?: Kind; onClose: () => void }) {
  const { project } = useProject();
  const author = useMutation(api.story.authorFact);
  const [kind, setKind] = useState<Creatable>(CREATABLE.find((k) => k === first) ?? "character");
  return (
    <Dialog title="Add a fact" onClose={onClose}>
      <label className="g-field"><span>What is it?</span>
        <select value={kind} onChange={(e) => setKind(e.target.value as Creatable)}>{CREATABLE.map((k) => <option key={k} value={k}>{KINDS[k].one}</option>)}</select>
      </label>
      <FieldForm key={kind} kind={kind} initial={{}} action="Add" onCancel={onClose} onSave={async (fields) => { if (await attempt(author({ projectId: project._id, kind, fields }))) onClose(); }} />
    </Dialog>
  );
}
