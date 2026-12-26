/**
 * The list of scenes a revision is made of, as short text, and the difference
 * between two lists. Most revisions change a scene or two out of a hundred, so
 * they store that difference and the number of the full list it applies to. Pure.
 */
import { hunks } from "./text";

export interface ListedPart { key: string; hash: string; heading: string; number?: string; size?: number }
/** At most this much of a full list, or a new full list is stored instead. */
const WORTH_IT = 0.25;

const row = (p: ListedPart): string => JSON.stringify([p.key, p.hash, p.size ?? null, p.heading, ...(p.number ? [p.number] : [])]);
const part = (line: string): ListedPart => {
  const [key, hash, size, heading, number] = JSON.parse(line) as [string, string, number | null, string, string?];
  return { key, hash, heading, ...(size === null ? {} : { size }), ...(number ? { number } : {}) };
};
/** JSON text has no line breaks of its own, so they can separate the scenes. */
export const packList = (parts: readonly ListedPart[]): string => parts.map(row).join("\n");
export const unpackList = (list: string): ListedPart[] => (list ? list.split("\n").map(part) : []);

/** Undefined when storing the whole list is about as short. */
export function listChange(from: readonly ListedPart[], to: readonly ListedPart[]): string | undefined {
  const [a, b] = [from.map(row), to.map(row)];
  const change = JSON.stringify(hunks(a, b).map((h) => [h.aFrom, h.aTo, b.slice(h.bFrom, h.bTo).join("\n")]));
  return change.length < WORTH_IT * b.reduce((n, line) => n + line.length + 1, 0) ? change : undefined;
}
export function applyListChange(from: readonly ListedPart[], change: string): ListedPart[] {
  const out: ListedPart[] = [];
  let at = 0;
  for (const [start, end, lines] of JSON.parse(change) as [number, number, string][]) {
    out.push(...from.slice(at, start), ...unpackList(lines));
    at = end;
  }
  return [...out, ...from.slice(at)];
}
