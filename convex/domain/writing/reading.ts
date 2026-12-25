/**
 * What one scene states, found by fixed rules. No model and no guessing at
 * subtext. Every finding keeps the exact quote and where it sits in the scene.
 */
import { bare, classify, clean, speaker } from "./lines";
import type { DocumentKind } from "./scenes";

/** Raise this when the rules change, so stored readings are made again. */
export const READER_VERSION = "rules-2";

export interface Span { start: number; end: number; quote: string }
export interface SceneReading {
  place?: string;
  time?: string;
  setting?: "INT" | "EXT" | "INT/EXT";
  headingSpan?: Span;
  people: (Span & { name: string; cues: number; words: number })[];
  introductions: (Span & { name: string; age?: string; description: string })[];
  relations: (Span & { a: string; b: string; relation: string })[];
  notes: (Span & { tag: NoteTag; text: string })[];
  synopsis?: Span & { text: string };
  opening?: Span & { text: string };
  sections: string[];
  words: number;
}
export type NoteTag = "premise" | "theme" | "world-rule" | "character" | "location";

const TIMES = "DAY|NIGHT|MORNING|AFTERNOON|EVENING|DAWN|DUSK|SUNSET|SUNRISE|NOON|MIDNIGHT|CONTINUOUS|LATER|MOMENTS LATER|SAME|SAME TIME";
const HEADING = /^(INT\.?\/EXT|EXT\.?\/INT|I\/E|INT|EXT|EST)\.?\s+(.*)$/i;
const RELATIONS = "mother|father|brother|sister|son|daughter|wife|husband|twin|aunt|uncle|niece|nephew|cousin|grandmother|grandfather|partner|boss|friend|rival|mentor|apprentice|neighbou?r|fianc[ée]e?";
const TAGS: Record<string, NoteTag> = {
  premise: "premise", logline: "premise", theme: "theme", rule: "world-rule", "world rule": "world-rule",
};
const TAG_NAMES = Object.keys(TAGS).join("|");
// Marks are included because a letter such as Ẹ́ is written with a separate accent.
const CAPS = "\\p{Lu}[\\p{Lu}\\p{M}\\p{N}'’.\\-]*(?: \\p{Lu}[\\p{Lu}\\p{M}\\p{N}'’.\\-]*){0,3}";
const NAME = "\\p{Lu}[\\p{L}\\p{M}'’\\-]+(?: \\p{Lu}[\\p{L}\\p{M}'’\\-]+){0,2}";
const NOT_PEOPLE = /^(THE END|END|FADE|CUT|TITLE|SUPER|INTERCUT|MONTAGE|FLASHBACK|CONTINUED|MORE|INSERT|BACK TO)\b/;

/** `MARROW` → `Marrow`. A name already in mixed case is the writer's spelling, so it stays. */
export function displayName(name: string): string {
  const s = name.trim().replace(/\s+/g, " ");
  if (/\p{Ll}/u.test(s)) return s;
  return s.toLowerCase().replace(/(^|[\s\-.,/(])(\p{Ll})/gu, (_, before: string, letter: string) => before + letter.toUpperCase());
}
/** One key per name, whatever its case, accents included. */
export const nameKey = (name: string): string =>
  name.normalize("NFC").toLowerCase().replace(/[’']s$/, "").replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();

const clip = (s: string, max = 280) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);
const firstSentence = (s: string) => clip(s.match(/^.+?[.!?…]["”']?(?=\s|$)/)?.[0] ?? s);
const count = (s: string) => s.match(/\S+/g)?.length ?? 0;

export function readScene(text: string, kind: DocumentKind): SceneReading {
  return kind === "screenplay" ? readScreenplay(text) : readMarkdown(text);
}

function empty(): SceneReading {
  return { people: [], introductions: [], relations: [], notes: [], sections: [], words: 0 };
}

function findNotes(text: string, out: SceneReading) {
  for (const m of text.matchAll(new RegExp(`\\[\\[\\s*(${TAG_NAMES})\\s*:\\s*([^\\]]+?)\\s*\\]\\]`, "gi"))) {
    out.notes.push({ tag: TAGS[m[1]!.toLowerCase()]!, text: clip(m[2]!, 600), quote: m[0], start: m.index, end: m.index + m[0].length });
  }
}

function readScreenplay(text: string): SceneReading {
  const out = empty();
  const lines = text.split("\n");
  const types = classify(lines);
  const people = new Map<string, SceneReading["people"][number]>();
  let offset = 0;
  let talking: SceneReading["people"][number] | undefined;
  lines.forEach((raw, i) => {
    const type = types[i]!;
    const at = offset;
    offset += raw.length + 1;
    const s = bare(clean(type, raw));
    const span = { start: at, end: at + raw.length, quote: clip(raw.trim()) };
    if (type === "scene") {
      const m = s.match(HEADING);
      const rest = m ? m[2]! : s;
      const time = rest.match(new RegExp(`\\s+[-–—]\\s+((?:${TIMES})\\b.*)$`, "i"));
      out.place = (time ? rest.slice(0, time.index) : rest).trim().toUpperCase();
      if (time) out.time = time[1]!.trim().toUpperCase();
      if (m) out.setting = /\//.test(m[1]!) ? "INT/EXT" : /^INT/i.test(m[1]!) ? "INT" : "EXT";
      out.headingSpan = span;
      return;
    }
    if (type === "section") out.sections.push(s);
    else if (type === "synopsis" && !out.synopsis && s) out.synopsis = { ...span, text: clip(s, 600) };
    else if (type === "character") {
      const name = speaker(raw);
      if (!name || NOT_PEOPLE.test(name.toUpperCase())) {
        talking = undefined;
        return;
      }
      talking = people.get(nameKey(name)) ?? { ...span, name: displayName(name), cues: 0, words: 0 };
      talking.cues++;
      people.set(nameKey(name), talking);
    } else if (type === "dialogue") {
      out.words += count(s);
      if (talking) talking.words += count(s);
    } else if (type === "action" && s) {
      out.words += count(s);
      if (!out.opening) out.opening = { ...span, text: firstSentence(s) };
      findIntroductions(raw, at, out);
      findRelations(raw, at, out);
    }
  });
  out.people = [...people.values()];
  findNotes(text, out);
  return out;
}

/**
 * `MARROW (60s, wool coat)` or `MARROW (60s), wool coat, waits.`: the usual ways a
 * script introduces someone. In the second, the last part is what they do, so it is left out.
 */
function findIntroductions(line: string, at: number, out: SceneReading) {
  for (const m of line.matchAll(new RegExp(`(?<![\\p{L}\\p{M}])(${CAPS}),?\\s*\\(([^)]{1,200})\\)`, "gu"))) {
    const name = m[1]!.replace(/^(?:A|THE|AND)\s+/, "").replace(/[.,-]+$/, "");
    if (name.length < 2 || NOT_PEOPLE.test(name)) continue;
    const age = m[2]!.match(/\b(\d{1,2}0s|(?:early|mid|late)[ -]?\d{1,2}0s|\d{1,3}|teens?|toddler)\b/i)?.[0];
    let description = m[2]!.trim();
    if (age && description.startsWith(age)) description = description.slice(age.length).replace(/^[\s,;.]+/, "");
    let end = m.index + m[0].length;
    if (!description) {
      const after = line.slice(end).match(/^,\s*([^.!?]+)/);
      const parts = after?.[1]!.split(/,\s*/).slice(0, -1).join(", ") ?? "";
      if (parts && line.slice(end).includes(parts)) {
        description = parts;
        end += line.slice(end).indexOf(parts) + parts.length;
      }
    }
    out.introductions.push({
      name: displayName(name), description, ...(age ? { age } : {}), quote: line.slice(m.index, end), start: at + m.index, end: at + end,
    });
  }
}

/** Relations the script states outright: `TOBIN, Marrow's brother` or `TOBIN (30s, Marrow's brother)`. */
function findRelations(line: string, at: number, out: SceneReading) {
  const re = new RegExp(`(${NAME}),?\\s*(?:is\\s+|\\((?:[^)]*?,\\s*)?)?(${NAME})['’]s\\s+(?:\\p{Ll}+\\s+)?(${RELATIONS})\\b`, "gu");
  for (const m of line.matchAll(re)) {
    if (nameKey(m[1]!) === nameKey(m[2]!)) continue;
    out.relations.push({
      a: displayName(m[1]!), b: displayName(m[2]!), relation: m[3]!.toLowerCase(),
      quote: m[0], start: at + m.index, end: at + m.index + m[0].length,
    });
  }
}

function readMarkdown(text: string): SceneReading {
  const out = empty();
  const heading = text.match(/^#{1,3}\s+(.*)/)?.[1] ?? "";
  const list: NoteTag | undefined = /character|cast|people/i.test(heading) ? "character"
    : /place|location|setting/i.test(heading) ? "location" : undefined;
  let offset = 0;
  for (const raw of text.split("\n")) {
    const at = offset;
    offset += raw.length + 1;
    const s = raw.replace(/[*_`]/g, "").trim();
    if (!s || /^#{1,6}\s/.test(s)) continue;
    out.words += count(s);
    const span = { start: at, end: at + raw.length, quote: clip(raw.trim()) };
    const tagged = s.match(new RegExp(`^(?:[-+]\\s+)?(${TAG_NAMES})\\s*:\\s*(.+)$`, "i"));
    if (tagged) {
      out.notes.push({ ...span, tag: TAGS[tagged[1]!.toLowerCase()]!, text: clip(tagged[2]!, 600) });
      continue;
    }
    const item = list && s.match(/^[-+]\s+(.{2,60}?)\s*(?::|\s[-–—]\s)\s*(.+)$/);
    if (item) {
      if (list === "character") {
        const age = item[2]!.match(/\b(\d{1,2}0s|\d{1,3})\b/)?.[0];
        out.introductions.push({ ...span, name: displayName(item[1]!), description: clip(item[2]!), ...(age ? { age } : {}) });
      } else out.notes.push({ ...span, tag: "location", text: `${item[1]!}: ${clip(item[2]!)}` });
      continue;
    }
    if (!out.opening && !/^([-+>|]|\d+\.)/.test(s)) out.opening = { ...span, text: firstSentence(s) };
  }
  findNotes(text, out);
  return out;
}
