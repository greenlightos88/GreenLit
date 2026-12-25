/** What the current script says: scenes, people, places, beats, and days. Rebuilt from each saved revision. */
import { Icon } from "@/components/Icon";
import { groupBy, plural } from "../ui";
import { useDecide } from "./Review";
import { factNamed, Tag, ToScript, useProject, useSome } from "./shared";
import type { ClaimRow } from "./shared";

const FROM = { synopsis: "Your synopsis", opening: "Opening line", ai: "Summary by AI", none: "" } as const;

export function Scenes() {
  const scenes = useProject().story?.scenes ?? [];
  const { some, more } = useSome(scenes, 8);
  return (
    <section id="scenes" aria-labelledby="h-scenes">
      <div className="head"><div><h2 id="h-scenes">{plural(scenes.length, "scene")}</h2></div></div>
      <ol className="rows scene-list">
        {some.map((s) => (
          <li key={s.key}>
            <span className="no">{s.number}</span>
            <ToScript className="what" sceneKey={s.key}><strong>{s.heading}</strong>{s.summary ? <small className="clip" title={FROM[s.summaryFrom]}>{s.summaryFrom === "ai" ? "AI: " : ""}{s.summary}</small> : null}</ToScript>
            <span className="who">{s.people.slice(0, 3).join(", ")}{s.people.length > 3 ? ` +${s.people.length - 3}` : ""}</span>
          </li>
        ))}
      </ol>
      {more}
    </section>
  );
}

export function People({ onOpen }: { onOpen: (key: string) => void }) {
  const { story, facts, claims } = useProject();
  const people = story?.people ?? [];
  const { some, more } = useSome(people, 8);
  const pairs = useSome(story?.pairs ?? [], 6);
  return (
    <section id="people" aria-labelledby="h-people">
      <div className="head"><div><h2 id="h-people">People</h2></div></div>
      <ul className="rows">
        {some.map((p) => {
          const fact = factNamed(facts, "character", p.name);
          const claim = claims.find((c) => c.key === `character:${p.key}`);
          const text = <><strong>{p.name}</strong><small className="clip">{p.description ? `${p.description}. ` : ""}{plural(p.cues, "speech", "speeches")} in {plural(p.sceneKeys.length, "scene")}</small></>;
          return (
            <li key={p.key}>
              {fact ? <button type="button" className="what" onClick={() => onOpen(fact.objectKey)}>{text}</button> : <ToScript className="what" sceneKey={p.sceneKeys[0]}>{text}</ToScript>}
              <Standing claim={claim} fact={fact} />
            </li>
          );
        })}
      </ul>
      {more}
      {story?.pairs.length ? (
        <>
          <h3 className="group">Together</h3>
          <ul className="rows">
            {pairs.some.map((p) => {
              const fact = factNamed(facts, "relationship", `${p.a} and ${p.b}`);
              const text = <><strong>{p.a} and {p.b}</strong><small>{[p.relation, p.sceneKeys.length ? `Share ${plural(p.sceneKeys.length, "scene")}` : ""].filter(Boolean).join(" · ")}</small></>;
              return (
                <li key={`${p.a}|${p.b}`}>
                  {fact ? <button type="button" className="what" onClick={() => onOpen(fact.objectKey)}>{text}</button> : <ToScript className="what" sceneKey={p.sceneKeys[0]}>{text}</ToScript>}
                  {fact ? <Tag fact={fact} /> : null}
                </li>
              );
            })}
          </ul>
          {pairs.more}
        </>
      ) : null}
    </section>
  );
}

export function Places({ onOpen }: { onOpen: (key: string) => void }) {
  const { story, facts, claims } = useProject();
  const { some, more } = useSome(story?.places ?? [], 8);
  return (
    <section id="places" aria-labelledby="h-places">
      <div className="head"><div><h2 id="h-places">Places</h2></div></div>
      <ul className="rows">
        {some.map((p) => {
          const fact = factNamed(facts, "location", p.name);
          const text = <><strong>{p.name}</strong><small>{plural(p.sceneKeys.length, "scene")}</small></>;
          return (
            <li key={p.key}>
              {fact ? <button type="button" className="what" onClick={() => onOpen(fact.objectKey)}>{text}</button> : <ToScript className="what" sceneKey={p.sceneKeys[0]}>{text}</ToScript>}
              <Standing claim={claims.find((c) => c.key === `location:${p.key}`)} fact={fact} />
            </li>
          );
        })}
      </ul>
      {more}
    </section>
  );
}

function Standing({ claim, fact }: { claim?: ClaimRow; fact?: Parameters<typeof Tag>[0]["fact"] }) {
  const { decide } = useDecide();
  if (fact) return <Tag fact={fact} />;
  if (claim?.state !== "pending") return <span className="tag">{claim?.state === "deferred" ? "Later" : claim?.state === "rejected" ? "Dismissed" : ""}</span>;
  return <button type="button" className="g-button small" onClick={() => void decide([claim], "approve")}>Approve</button>;
}

export function Beats({ onOpen, onAdd }: { onOpen: (key: string) => void; onAdd: () => void }) {
  const { story, claims, facts } = useProject();
  const order = new Map(story?.scenes.map((s) => [s.key, s]));
  const at = (fields: Record<string, unknown>, sceneKey?: string) => order.get((fields.sceneIds as string[] | undefined)?.[0] ?? sceneKey ?? "");
  const approved = facts.filter((f) => f.kind === "story-beat").map((f) => ({ key: f.objectKey, name: f.name, text: String(f.fields.description ?? ""), scene: at(f.fields, f.bases[0]?.sceneKey), act: Number(f.fields.act) || undefined, fact: f, claim: undefined }));
  const suggested = claims.filter((c) => c.type === "story-beat" && (c.state === "pending" || c.state === "deferred"))
    .map((c) => ({ key: c.key, name: c.title, text: String(c.fields.description ?? ""), scene: at(c.fields, c.evidence[0]?.sceneKey), act: Number(c.fields.act) || undefined, fact: undefined, claim: c }));
  const beats = [...approved, ...suggested].sort((a, b) => (a.scene?.order ?? 1e6) - (b.scene?.order ?? 1e6));
  const { some, more } = useSome(beats, 8);
  return (
    <section id="beats" aria-labelledby="h-beats">
      <div className="head">
        <div><h2 id="h-beats">Beats</h2><p>Drawn from your scenes as you write them. Approved beats go into the pitch.</p></div>
        <button type="button" className="g-button small" onClick={onAdd}><Icon name="plus" />Add a beat</button>
      </div>
      <ol className="beats">
        {some.map((b, i) => (
          <li key={b.key} data-done={Boolean(b.fact)}>
            <div>
              {b.act && b.act !== some[i - 1]?.act ? <small>Act {b.act}</small> : null}
              <h3>{b.name}</h3>
              <p>{b.text}</p>
              {b.scene ? <ToScript className="g-link" sceneKey={b.scene.key}><small>Scene {b.scene.number}</small></ToScript> : <small>Not tied to a scene in the script</small>}
            </div>
            {b.fact ? <button type="button" className="g-button quiet small" onClick={() => onOpen(b.fact.objectKey)}>Open</button> : <Standing claim={b.claim} />}
          </li>
        ))}
      </ol>
      {more}
    </section>
  );
}

export function Timeline() {
  const scenes = useProject().story?.scenes ?? [];
  const days = [...groupBy(scenes, (s) => s.day)];
  const { some, more } = useSome(days, 7);
  return (
    <section id="timeline" aria-labelledby="h-timeline">
      <div className="head"><div><h2 id="h-timeline">{plural(days.length, "story day")}</h2><p>Counted from DAY and NIGHT in your headings, so it is an estimate.</p></div></div>
      <ol className="days">
        {some.map(([day, list]) => (
          <li key={day}><strong>Day {day}</strong>
            <ol>{list.map((s) => <li key={s.key}><ToScript sceneKey={s.key} className={/^(NIGHT|EVENING|DUSK|MIDNIGHT)/.test(s.time ?? "") ? "dark" : ""}>{s.number}. {s.place ?? s.heading}{s.time ? `, ${s.time.toLowerCase()}` : ""}</ToScript></li>)}</ol>
          </li>
        ))}
      </ol>
      {more}
    </section>
  );
}
