/**
 * A scene reading as short text. Stored as objects, the readings of a script took
 * more room than the script itself, and every view of the story reads them all. Pure.
 */
import { displayName } from "./reading";
import type { SceneReading, Span } from "./reading";
import { speaker } from "./lines";

type Row = (string | number | null)[];
const span = ({ start, end, quote }: Span): Row => [start, end, quote];
const back = ([start, end, quote]: Row): Span => ({ start: start as number, end: end as number, quote: quote as string });
/** Text that equals the quote is not stored twice. */
const unless = (text: string, usual: string) => (text === usual ? 0 : text);
const or = (stored: unknown, usual: string) => (stored === 0 ? usual : stored as string);

export function packReading(r: SceneReading): string {
  const out = [
    [r.place ?? null, r.time ?? null, r.setting ?? null], r.headingSpan ? span(r.headingSpan) : null,
    r.people.map((p) => [...span(p), unless(p.name, displayName(speaker(p.quote))), p.cues, p.words]),
    r.introductions.map((i) => [...span(i), i.name, i.age ?? null, i.description]),
    r.relations.map((x) => [...span(x), x.a, x.b, x.relation]),
    r.notes.map((n) => [...span(n), n.tag, n.text]),
    r.synopsis ? [...span(r.synopsis), r.synopsis.text] : null,
    r.opening ? [...span(r.opening), unless(r.opening.text, r.opening.quote)] : null,
    r.sections, r.words,
  ];
  return JSON.stringify(out);
}

export function unpackReading(stored: string | SceneReading): SceneReading {
  // Rows from before readings were packed.
  if (typeof stored !== "string") return stored;
  const [[place, time, setting], heading, people, introductions, relations, notes, synopsis, opening, sections, words] =
    JSON.parse(stored) as [Row, Row | null, Row[], Row[], Row[], Row[], Row | null, Row | null, string[], number];
  return {
    ...(place !== null ? { place: place as string } : {}), ...(time !== null ? { time: time as string } : {}),
    ...(setting !== null ? { setting: setting as SceneReading["setting"] } : {}), ...(heading ? { headingSpan: back(heading) } : {}),
    people: people.map((p) => ({ ...back(p), name: or(p[3], displayName(speaker(p[2] as string))), cues: p[4] as number, words: p[5] as number })),
    introductions: introductions.map((i) => ({ ...back(i), name: i[3] as string, ...(i[4] !== null ? { age: i[4] as string } : {}), description: i[5] as string })),
    relations: relations.map((x) => ({ ...back(x), a: x[3] as string, b: x[4] as string, relation: x[5] as string })),
    notes: notes.map((n) => ({ ...back(n), tag: n[3] as SceneReading["notes"][number]["tag"], text: n[4] as string })),
    ...(synopsis ? { synopsis: { ...back(synopsis), text: synopsis[3] as string } } : {}),
    ...(opening ? { opening: { ...back(opening), text: or(opening[3], opening[2] as string) } } : {}),
    sections, words,
  };
}
