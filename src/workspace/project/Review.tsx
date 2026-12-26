/** Everything waiting for a decision. Nothing here is a fact until the writer says so. */
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import type { KeyboardEvent } from "react";
import { label } from "@domain/writing/memory";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { Icon } from "@/components/Icon";
import { attempt, Dialog, groupBy, plural, say } from "../ui";
import { ReadWithAi } from "./ReadWithAi";
import { FieldForm, FieldList, KINDS, kindOf, needsYou, Quote, ToScript, useProject, useSome } from "./shared";
import type { ClaimRow, FactItem, Kind } from "./shared";

const sure = (c: ClaimRow) => (c.reader === "rules" && c.confidence >= 0.9 ? "In your words" : c.confidence >= 0.8 ? "Likely" : "Possible");

export function useDecide() {
  const { project } = useProject();
  const decide = useMutation(api.story.decideClaims);
  const reopen = useMutation(api.story.reopenClaim);
  const undo = (keys: string[]) => async () => {
    for (const claimKey of keys) if (await attempt(reopen({ projectId: project._id, claimKey }).then(() => true)) === undefined) return;
  };
  return {
    reopen: (claim: ClaimRow) => attempt(reopen({ projectId: project._id, claimKey: claim.decidedKey ?? claim.key })),
    async decide(claims: ClaimRow[], action: "approve" | "reject" | "defer", edits?: Record<string, string | number>) {
      // Each document is decided in one step, and a hundred at most.
      const byDocument = groupBy(claims.slice(0, 100), (c) => c.documentId);
      for (const [documentId, group] of byDocument) {
        const done = await attempt(decide({ documentId, items: group.map((c) => ({ claimKey: c.key, signature: c.signature, action, ...(edits ? { edits } : {}) })) }));
        if (!done) return false;
      }
      const what = claims.length === 1 ? claims[0]!.title : plural(claims.length, "suggestion");
      say({ approve: `${what}: now a story fact.`, reject: `${what}: dismissed.`, defer: `${what}: saved for later.` }[action], () => void undo(claims.map((c) => c.key))());
      return true;
    },
  };
}

function Claim({ claim }: { claim: ClaimRow }) {
  const { decide } = useDecide();
  const [editing, setEditing] = useState(false);
  const kind = kindOf(claim.type);
  const act = (action: "approve" | "reject" | "defer") => void decide([claim], action);
  const keys = (e: KeyboardEvent<HTMLElement>) => {
    if (e.target !== e.currentTarget || e.metaKey || e.ctrlKey || e.altKey) return;
    const run = { a: () => act("approve"), l: () => act("defer"), d: () => act("reject"), e: () => setEditing(true) }[e.key];
    const step = { j: "nextElementSibling", k: "previousElementSibling" } as const;
    const to = e.key in step ? (e.currentTarget[step[e.key as "j" | "k"]] as HTMLElement | null) : null;
    if (!run && !to) return;
    e.preventDefault();
    if (run) {
      // The next card takes focus, so a list can be worked through without the mouse.
      if (e.key !== "e") ((e.currentTarget.nextElementSibling ?? e.currentTarget.previousElementSibling) as HTMLElement | null)?.focus();
      run();
    } else to?.focus();
  };
  return (
    // A card takes keys (A, L, E, D, J, K) as a faster way to use the buttons inside it.
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/no-noninteractive-tabindex
    <article className="claim" tabIndex={0} aria-label={`${kind.one}: ${claim.title}`} onKeyDown={keys}>
      <header><Icon name={kind.icon} />{claim.detailOf ? `Adds to ${claim.detailOf.name}` : kind.one}<small>{sure(claim)}</small></header>
      <h3>{claim.title}</h3>
      {editing ? (
        <FieldForm kind={claim.type} initial={claim.fields} action="Approve this wording" onCancel={() => setEditing(false)} onSave={(edits) => decide([claim], "approve", edits)} />
      ) : (
        <>
          <FieldList fields={claim.fields} />
          <p className="dim">{claim.explanation} {claim.uncertainty.join(" ")}</p>
          {claim.evidence.slice(0, 1).map((e) => <Quote key={e.quote} repeated={e.quote.startsWith("[[")} source={{ ...e, documentId: claim.documentId, revision: claim.revision, reader: claim.reader }} />)}
          <div className="g-actions">
            <button type="button" className="g-button main" onClick={() => act("approve")}><Icon name="check" />Approve</button>
            <button type="button" className="g-button" onClick={() => act("defer")}><Icon name="clock" />Decide later</button>
            <button type="button" className="g-button" onClick={() => setEditing(true)}><Icon name="pencil" />Edit</button>
            <button type="button" className="g-button quiet" onClick={() => act("reject")}>Dismiss</button>
          </div>
        </>
      )}
    </article>
  );
}

/** The script moved away from an approved fact. The fact stays as it is until the writer chooses. */
function Disagreement({ fact }: { fact: FactItem }) {
  const { project, documents } = useProject();
  const target = { projectId: project._id, objectKey: fact.objectKey, expectedVersion: fact.version };
  const adopt = useMutation(api.story.adoptScript);
  const keep = useMutation(api.story.keepFact);
  const retire = useMutation(api.story.retireFact);
  const restore = useMutation(api.story.restoreFact);
  const [changing, setChanging] = useState(false);
  const { check } = fact;
  const back = () => void attempt(restore({ projectId: project._id, objectKey: fact.objectKey, version: fact.version }));
  const now = check.claim?.evidence[0];
  const basis = fact.bases[0];
  const revision = documents.find((d) => d._id === basis?.documentId)?.revision ?? 0;
  const run = async (action: Promise<unknown>, text: string, undo?: () => void) => { if (await attempt(action.then(() => true))) say(text, undo); };
  return (
    <article className="claim differs">
      <header><Icon name="alert" />{check.status === "differs" ? "The script now says something else" : "The script no longer says this"}<small>{kindOf(fact.kind).one}</small></header>
      <h3>{fact.name}</h3>
      {check.differences.map((d) => (
        <div className="versus" key={d.field}>
          <div><h4>Your fact · {label(d.field)}</h4>{d.fact || <span className="dim">Nothing</span>}</div>
          <div><h4>The script now</h4>{d.script || <span className="dim">Nothing</span>}</div>
        </div>
      ))}
      {now && check.claim && basis ? <Quote source={{ ...now, documentId: basis.documentId, revision, reader: "rules" }} />
        : basis ? <Quote source={basis} /> : null}
      <div className="g-actions">
        {check.status === "differs" ? <button type="button" className="g-button main" onClick={() => void run(adopt({ ...target, signature: check.signature }), `${fact.name} now matches the script.`, back)}>Use the script’s version</button> : null}
        <button type="button" className={check.status === "differs" ? "g-button" : "g-button main"} onClick={() => void run(keep({ ...target, signature: check.signature }), `${fact.name} stays as it was.`)}>Keep my fact</button>
        {check.status === "differs" && now ? <button type="button" className="g-button" onClick={() => setChanging(true)}>Change the script…</button> : null}
        {check.status === "absent" ? <button type="button" className="g-button" onClick={() => void run(retire(target), `${fact.name} is retired. It stays in your decisions.`, back)}>Retire the fact</button> : null}
      </div>
      {changing && now && basis ? <ChangeScript fact={fact} documentId={basis.documentId as Id<"writingDocuments">} sceneKey={now.sceneKey} passage={now.quote} onClose={() => setChanging(false)} /> : null}
    </article>
  );
}

/** Writes a suggested edit. It is saved for review and does not touch the script. */
function ChangeScript({ fact, documentId, sceneKey, passage, onClose }: { fact: FactItem; documentId: Id<"writingDocuments">; sceneKey: string; passage: string; onClose: () => void }) {
  const propose = useMutation(api.story.proposeChange);
  const starting = fact.check.differences.reduce((text, d) => (d.script && d.fact ? text.replace(d.script, d.fact) : text), passage);
  const [after, setAfter] = useState(starting);
  return (
    <Dialog title="Change the script" onClose={onClose}>
      <p className="dim">Write the passage as it should read. You see the change once more before anything in the script moves.</p>
      <div className="versus"><div style={{ gridColumn: "1 / -1" }}><h4>Now</h4>{passage}</div></div>
      <label className="g-field"><span>Change to</span><textarea value={after} onChange={(e) => setAfter(e.target.value)} rows={3} /></label>
      <div className="g-actions">
        <button
          type="button" className="g-button main" disabled={after === passage}
          onClick={async () => { if (await attempt(propose({ documentId, sceneKey, before: passage, after, reason: `Match the fact “${fact.name}”`, objectKey: fact.objectKey }))) onClose(); }}
        >Preview the change</button>
        <button type="button" className="g-button quiet" onClick={onClose}>Cancel</button>
      </div>
    </Dialog>
  );
}

function Changes() {
  const { project, main } = useProject();
  const changes = useQuery(api.story.listChanges, { projectId: project._id });
  const head = useQuery(api.writing.getDocument, main ? { documentId: main._id } : "skip");
  const decide = useMutation(api.story.decideChange);
  const open = changes?.filter((c) => c.status === "open") ?? [];
  if (!open.length || !head) return null;
  const act = async (changeId: Id<"scriptChanges">, action: "apply" | "dismiss" | "undo", baseVersion: number) => {
    const done = await attempt(decide({ changeId, action, baseVersion }));
    if (!done) return;
    if (action === "apply") say("The script was changed.", () => void act(changeId, "undo", done.version));
    else say(action === "undo" ? "The script is back as it was." : "Dismissed. The script was not touched.");
  };
  return open.map((c) => (
    <article className="claim" key={c._id}>
      <header><Icon name="script" />A change to your script<small>Not applied yet</small></header>
      <p>{c.reason}</p>
      <div className="diff">
        {c.before.split("\n").map((l, i) => <del key={`b${i}`}>{l}</del>)}{c.after.split("\n").map((l, i) => <ins key={`a${i}`}>{l}</ins>)}
      </div>
      <div className="g-actions">
        <button type="button" className="g-button main" onClick={() => void act(c._id, "apply", head.headVersion)}>Apply to the script</button>
        <button type="button" className="g-button quiet" onClick={() => void act(c._id, "dismiss", head.headVersion)}>Dismiss</button>
        <ToScript className="g-button quiet" sceneKey={c.sceneKey} documentId={c.documentId} quote={c.before.split("\n")[0]}>Show in the script</ToScript>
      </div>
    </article>
  ));
}

export function Review() {
  const { claims, facts, main, documents } = useProject();
  const { decide, reopen } = useDecide();
  const [type, setType] = useState<Kind | null>(null);
  const [reading, setReading] = useState(false);
  const pending = claims.filter((c) => c.state === "pending").sort((a, b) => Object.keys(KINDS).indexOf(a.type) - Object.keys(KINDS).indexOf(b.type));
  const disagree = facts.filter(needsYou);
  const types = [...new Set(pending.map((c) => c.type))];
  const chosen = type && types.includes(type) ? type : null;
  const list = chosen ? pending.filter((c) => c.type === chosen) : pending;
  const { some, more } = useSome(list, 4);
  const later = claims.filter((c) => c.state === "deferred");
  const dismissed = claims.filter((c) => c.state === "rejected");
  const count = pending.length + disagree.length;
  const readers = [...new Set(claims.map((c) => c.reader))].filter((r) => r !== "rules").sort();
  return (
    <section id="review" aria-labelledby="h-review">
      <div className="head">
        <div>
          <h2 id="h-review">{count ? `${count} to review` : "Nothing to review"}</h2>
          <p>{main ? `Read from revision ${main.revision} of ${main.title}, by ${["fixed rules", ...readers].join(" and ")}. Nothing is a fact until you approve it.` : "Suggestions appear here as you write."}</p>
        </div>
        {main ? <button type="button" className="g-button small" onClick={() => setReading(true)}><Icon name="assistant" />Read with AI</button> : null}
      </div>
      {documents.filter((d) => d.readingError).map((d) => <p key={d._id} className="g-note bad">{d.title} could not be read: {d.readingError}. Your writing is saved.</p>)}
      <div className="cards">
        <Changes />
        {disagree.map((f) => <Disagreement key={f.objectKey} fact={f} />)}
      </div>
      {types.length > 1 ? (
        <div className="chips" style={{ marginTop: disagree.length ? 24 : 0 }}>
          <button type="button" aria-pressed={!chosen} onClick={() => setType(null)}>All<b>{pending.length}</b></button>
          {types.map((t) => <button key={t} type="button" aria-pressed={chosen === t} onClick={() => setType(t)}>{KINDS[t].many}<b>{pending.filter((c) => c.type === t).length}</b></button>)}
        </div>
      ) : disagree.length ? <div style={{ height: 18 }} /> : null}
      {chosen && list.length > 1 ? (
        <p className="g-note">
          <button type="button" className="g-button small" onClick={() => void decide(list, "approve")}>Approve all {Math.min(100, list.length)}</button>
          <span className="dim">{list.slice(0, 8).map((c) => c.title).join(", ")}{list.length > 8 ? ", and more" : ""}</span>
        </p>
      ) : null}
      <div className="cards">{some.map((c) => <Claim key={c.key} claim={c} />)}</div>
      {more}
      {([["Saved for later", later], ["Dismissed", dismissed]] as const).map(([title, rows]) => rows.length ? (
        <details className="fold" key={title}>
          <summary><Icon name="arrow" />{title} <small>{rows.length}</small></summary>
          <ul className="rows">
            {rows.map((c) => (
              <li key={c.key}>
                <span className="what"><strong>{c.title}</strong><small>{KINDS[c.type].one}</small></span>
                <button type="button" className="g-button small" onClick={() => void reopen(c)}>Bring back</button>
              </li>
            ))}
          </ul>
        </details>
      ) : null)}
      {reading && main ? <ReadWithAi documentId={main._id} onClose={() => setReading(false)} /> : null}
    </section>
  );
}
