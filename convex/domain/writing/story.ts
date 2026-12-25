/**
 * Everything the current script says, put together from its scene readings.
 * This is a view of one saved revision. It is never approved truth.
 */
import type { CandidateOrigin, CandidateType } from "../interpret/types";
import { displayName, nameKey } from "./reading";
import type { SceneReading, Span } from "./reading";
import type { KeyedPart } from "./scenes";
import { hashText } from "./text";

export interface Evidence extends Span { sceneKey: string }

/** One thing the script says that the creator may make a story fact. */
export interface Claim {
  /** The same for the same subject in every revision, for example `character:marrow`. */
  key: string;
  /** Other keys the same subject may have been decided under, for example before its full name was given. */
  aliases?: string[];
  type: CandidateType;
  title: string;
  /** Changes when what is said changes. */
  signature: string;
  fields: Record<string, string | number | string[]>;
  explanation: string;
  evidence: Evidence[];
  origin: CandidateOrigin;
  confidence: number;
  uncertainty: string[];
  /** Who found it: fixed rules, or a named model. */
  reader: string;
  /** Set when the claim adds one detail to a fact instead of standing alone. */
  detailOf?: { type: CandidateType; name: string };
}

export interface StoryScene {
  key: string;
  order: number;
  number: string;
  heading: string;
  place?: string;
  time?: string;
  /** Story day, counted from the headings. An estimate. */
  day: number;
  act?: number;
  people: string[];
  summary: string;
  /** Whose words the summary is: the creator's synopsis line, the scene's own opening sentence, or a model's. */
  summaryFrom: "synopsis" | "opening" | "ai" | "none";
  words: number;
}
export interface StoryPerson { key: string; name: string; cues: number; words: number; sceneKeys: string[]; description?: string }
export interface StoryPlace { key: string; name: string; headingName: string; sceneKeys: string[] }
export interface StoryPair { a: string; b: string; relation?: string; sceneKeys: string[] }
export interface Story {
  scenes: StoryScene[];
  people: StoryPerson[];
  places: StoryPlace[];
  pairs: StoryPair[];
  claims: Claim[];
}

/** What a model found in one scene, already checked against the scene's text. */
export interface AiReading { summary: string; claims: Claim[] }
export type ReadPart = Pick<KeyedPart, "key" | "heading"> & { number?: string; reading: SceneReading; ai?: AiReading };

const ACT = /^act\s+(\d+|[ivx]+|one|two|three|four|five)\b/i;
const ACT_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, i: 1, ii: 2, iii: 3, iv: 4, v: 5 };
const actNumber = (section: string) => {
  const m = section.match(ACT)?.[1]?.toLowerCase();
  return m ? Number(m) || ACT_WORDS[m] : undefined;
};
/** These headings carry on from the scene before, so they do not start a new beat or day. */
const CONTINUES = /^(CONTINUOUS|LATER|MOMENTS LATER|SAME)/;
const EARLY = /^(DAY|MORNING|DAWN|SUNRISE|NOON|AFTERNOON)/;
const LATE = /^(NIGHT|EVENING|DUSK|SUNSET|MIDNIGHT)/;

export const makeClaim = (c: Omit<Claim, "signature" | "reader">, reader = "rules"): Claim => ({
  ...c, signature: hashText(JSON.stringify(c.fields)), reader,
});
const from = (sceneKey: string, { start, end, quote }: Span): Evidence => ({ sceneKey, start, end, quote });

/**
 * `FOLAKE ADEYEMI (52)` who then speaks as `FOLAKE` is one person. They are joined
 * only when exactly one introduced name can be meant and the short name has no
 * introduction of its own.
 */
function fullNames(parts: readonly ReadPart[]): (name: string) => string {
  const introduced = new Map(parts.flatMap((p) => p.reading.introductions.map((i) => [nameKey(i.name), i.name] as const)));
  const full = new Map<string, string>();
  for (const key of new Set(parts.flatMap((p) => [...p.reading.people.map((x) => nameKey(x.name)), ...p.reading.relations.flatMap((r) => [nameKey(r.a), nameKey(r.b)])]))) {
    if (introduced.has(key)) continue;
    const longer = [...introduced].filter(([k]) => k.startsWith(`${key} `) || k.endsWith(` ${key}`));
    if (longer.length === 1) full.set(key, longer[0]![1]);
  }
  return (name) => full.get(nameKey(name)) ?? name;
}

/** A model names people as the scene does. Its findings are moved to the person the whole script knows. */
function withFullNames(claim: Claim, fullName: (name: string) => string): Claim {
  if (claim.detailOf) {
    const name = fullName(claim.detailOf.name);
    return name === claim.detailOf.name ? claim : { ...claim, title: name, fields: { ...claim.fields, name }, detailOf: { ...claim.detailOf, name } };
  }
  const names = claim.type === "relationship" ? (claim.fields.characterNames as string[] | undefined) : undefined;
  const full = names?.map(fullName);
  if (!full || full.join() === names!.join()) return claim;
  const pair = full.sort((a, b) => nameKey(a).localeCompare(nameKey(b)));
  const name = pair.join(" and ");
  return { ...claim, key: `relationship:${pair.map(nameKey).join("|")}`, aliases: [claim.key], title: name, fields: { ...claim.fields, name, characterNames: pair } };
}

export function assembleStory(parts: readonly ReadPart[], numbers: ReadonlyMap<string, string> = new Map()): Story {
  const scenes: StoryScene[] = [];
  const people = new Map<string, StoryPerson & { evidence: Evidence[]; age?: string; cue?: string; spoke: boolean }>();
  const places = new Map<string, StoryPlace & { evidence: Evidence[] }>();
  const pairs = new Map<string, StoryPair & { evidence: Evidence[]; said?: string }>();
  const claims: Claim[] = [];
  let act: number | undefined;
  let day = 1;
  let late = false;

  const fullName = fullNames(parts);
  const person = (name: string) => {
    const key = nameKey(name);
    const found = people.get(key) ?? { key, name, cues: 0, words: 0, sceneKeys: [], evidence: [], spoke: false };
    people.set(key, found);
    return found;
  };
  const pair = (x: string, y: string) => {
    const [a, b] = [x, y].sort((p, q) => nameKey(p).localeCompare(nameKey(q))) as [string, string];
    const key = `${nameKey(a)}|${nameKey(b)}`;
    const found = pairs.get(key) ?? { a, b, sceneKeys: [], evidence: [] };
    pairs.set(key, found);
    return found;
  };

  for (const part of parts) {
    const { reading: r, key } = part;
    if (r.place !== undefined) {
      const time = r.time ?? "";
      if (!CONTINUES.test(time)) {
        if (late && EARLY.test(time)) day++;
        late = LATE.test(time) || (late && !EARLY.test(time));
      }
      const here = [...new Map([...r.people, ...r.introductions].map((p) => fullName(p.name)).map((name) => [nameKey(name), name])).values()];
      scenes.push({
        key, order: scenes.length + 1, number: numbers.get(key) ?? part.number ?? String(scenes.length + 1),
        heading: part.heading, place: r.place, ...(r.time ? { time: r.time } : {}), day, ...(act ? { act } : {}), people: here,
        summary: r.synopsis?.text ?? r.opening?.text ?? "",
        summaryFrom: r.synopsis ? "synopsis" : r.opening ? "opening" : "none", words: r.words,
      });
      if (r.place) {
        const placeKey = nameKey(r.place);
        const place = places.get(placeKey) ?? { key: placeKey, name: displayName(r.place), headingName: r.place, sceneKeys: [], evidence: [] };
        place.sceneKeys.push(key);
        if (r.headingSpan) place.evidence.push(from(key, r.headingSpan));
        places.set(placeKey, place);
      }
      const talking = [...new Set(r.people.map((p) => fullName(p.name)))];
      talking.forEach((a, i) => talking.slice(i + 1).forEach((b) => pair(a, b).sceneKeys.push(key)));
    }
    for (const p of r.introductions) {
      const found = person(p.name);
      if (!found.sceneKeys.includes(key)) found.sceneKeys.push(key);
      // The first description is the introduction; a later one is evidence, and wins only if none came before.
      if (!found.description && !found.age) Object.assign(found, { ...(p.description ? { description: p.description } : {}), ...(p.age ? { age: p.age } : {}) });
      found.evidence.unshift(from(key, p));
    }
    for (const p of r.people) {
      const found = person(fullName(p.name));
      if (nameKey(p.name) !== found.key) found.cue = nameKey(p.name);
      found.cues += p.cues;
      found.words += p.words;
      found.spoke = true;
      if (!found.sceneKeys.includes(key)) found.sceneKeys.push(key);
      found.evidence.push(from(key, p));
    }
    for (const said of r.relations) {
      const rel = { ...said, a: fullName(said.a), b: fullName(said.b) };
      const found = pair(rel.a, rel.b);
      if (found.said) continue;
      found.said = `${rel.a} is ${rel.b}’s ${rel.relation}`;
      found.relation = rel.relation;
      found.evidence.push(from(key, rel));
    }
    for (const note of r.notes) claims.push(noteClaim(note, key));
    for (const section of r.sections) act = actNumber(section) ?? act;
  }

  for (const p of people.values()) {
    claims.push(makeClaim({
      key: `character:${p.key}`, ...(p.cue ? { aliases: [`character:${p.cue}`] } : {}), type: "character", title: p.name,
      fields: { name: p.name, ...(p.age ? { ageRange: p.age } : {}), ...(p.description ? { physicalPresentation: p.description } : {}) },
      explanation: p.description || p.age ? "The script introduces them." : `Speaks ${p.cues === 1 ? "once" : `${p.cues} times`} in the script.`,
      evidence: p.evidence.slice(0, 4), origin: "extracted", confidence: p.spoke ? 0.95 : 0.75,
      uncertainty: p.spoke ? [] : ["Has not spoken yet."],
    }));
  }
  for (const p of places.values()) {
    claims.push(makeClaim({
      key: `location:${p.key}`, type: "location", title: p.name, fields: { name: p.name, headingName: p.headingName },
      explanation: p.sceneKeys.length === 1 ? "A scene is set here." : `${p.sceneKeys.length} scenes are set here.`,
      evidence: p.evidence.slice(0, 4), origin: "extracted", confidence: 0.95, uncertainty: [],
    }));
  }
  for (const [key, p] of pairs) {
    if (!p.said) continue;
    claims.push(makeClaim({
      key: `relationship:${key}`, type: "relationship", title: `${p.a} and ${p.b}`,
      fields: { name: `${p.a} and ${p.b}`, characterNames: [p.a, p.b], currentState: p.said },
      explanation: "The script states how they are related.", evidence: p.evidence.slice(0, 2), origin: "extracted", confidence: 0.85, uncertainty: [],
    }));
  }
  claims.push(...beatClaims(scenes, parts));
  // A model's reading never replaces what the rules or the creator's own tags already say.
  const unique = [...new Map([...parts.flatMap((p) => p.ai?.claims ?? []).map((c) => withFullNames(c, fullName)), ...claims].map((c) => [c.key, c])).values()];
  for (const scene of scenes) {
    const summary = parts.find((p) => p.key === scene.key)?.ai?.summary;
    if (summary && scene.summaryFrom !== "synopsis") Object.assign(scene, { summary, summaryFrom: "ai" });
  }
  return {
    scenes, claims: unique,
    people: [...people.values()].map(({ evidence: _, age: _a, cue: _c, spoke: _s, ...p }) => p).sort((a, b) => b.cues - a.cues),
    places: [...places.values()].map(({ evidence: _, ...p }) => p),
    pairs: [...pairs.values()].map(({ evidence: _, said: _s, ...p }) => p).filter((p) => p.relation || p.sceneKeys.length)
      .sort((a, b) => b.sceneKeys.length - a.sceneKeys.length),
  };
}

function noteClaim(note: SceneReading["notes"][number], sceneKey: string): Claim {
  const [name, ...rest] = note.tag === "location" ? note.text.split(": ") : [note.text];
  const short = name!.length > 60 ? `${name!.slice(0, 59)}…` : name!;
  const fields: Claim["fields"] = note.tag === "premise" ? { text: note.text }
    : note.tag === "theme" ? { name: short, statement: note.text }
    : note.tag === "world-rule" ? { name: short, statement: note.text }
    : { name: name!, headingName: name!.toUpperCase(), description: rest.join(": ") };
  return makeClaim({
    key: note.tag === "premise" ? "premise" : `${note.tag}:${nameKey(name!)}`,
    type: note.tag, title: note.tag === "premise" ? "Premise" : short, fields,
    explanation: "You tagged this in your own notes.", evidence: [from(sceneKey, note)], origin: "extracted", confidence: 0.98, uncertainty: [],
  });
}

/** Consecutive scenes that carry on from each other make one beat. The words are the script's own. */
function beatClaims(scenes: readonly StoryScene[], parts: readonly ReadPart[]): Claim[] {
  const readings = new Map(parts.map((p) => [p.key, p.reading]));
  const groups: StoryScene[][] = [];
  for (const scene of scenes) {
    const last = groups.at(-1);
    const previous = last?.at(-1);
    const carriesOn = previous && previous.act === scene.act &&
      (CONTINUES.test(scene.time ?? "") || (previous.place === scene.place && previous.time === scene.time));
    if (carriesOn) last!.push(scene);
    else groups.push([scene]);
  }
  return groups.flatMap((group) => {
    const told = group.filter((s) => s.summary);
    if (!told.length) return [];
    const first = group[0]!;
    const own = told.every((s) => s.summaryFrom === "synopsis");
    return [makeClaim({
      key: `story-beat:${first.key}`, type: "story-beat", title: displayName(first.place || first.heading),
      fields: {
        name: displayName(first.place || first.heading), description: told.map((s) => s.summary).join(" "),
        ...(first.act ? { act: first.act } : {}), sceneIds: group.map((s) => s.key),
      },
      explanation: own ? "From the synopsis lines you wrote." : group.length === 1 ? "The opening of this scene, in your words." : `The openings of ${group.length} scenes that run together, in your words.`,
      evidence: told.slice(0, 6).flatMap((s) => {
        const r = readings.get(s.key)!;
        const span = r.synopsis ?? r.opening;
        return span ? [from(s.key, span)] : [];
      }),
      origin: "extracted", confidence: own ? 0.95 : 0.6,
      uncertainty: own ? [] : ["A scene’s opening may not be its turning point. Edit it, or add a synopsis line (= …) to the scene."],
    })];
  });
}
