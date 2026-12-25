/** Splitting a document into scenes that keep their identity while it changes. Pure. */
import { bare, classify, clean, ownNumber } from "./lines";
import { hashText } from "./text";

export type DocumentKind = "screenplay" | "markdown";

export interface Part {
  /** Upper-case scene heading or Markdown heading. Empty for text before the first one. */
  heading: string;
  number?: string;
  text: string;
  hash: string;
}
export interface KeyedPart extends Part { key: string }

/** Beyond this many headings the rest stays in one last part, so reading stays within server limits. */
const MAX_PARTS = 1200;

/** Joining the parts' text with line breaks gives back the document exactly. */
export function splitParts(text: string, kind: DocumentKind): Part[] {
  const lines = text.split("\n");
  const types = kind === "screenplay" ? classify(lines) : undefined;
  let fence = false;
  const starts = lines.flatMap((line, i) => {
    if (types) return types[i] === "scene" ? [i] : [];
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    return !fence && /^#{1,3}\s+\S/.test(line) ? [i] : [];
  });
  if (starts[0] !== 0) starts.unshift(0);
  starts.length = Math.min(starts.length, MAX_PARTS);
  return starts.map((from, k) => {
    const own = lines.slice(from, starts[k + 1] ?? lines.length);
    const body = own.join("\n");
    const isHeading = types ? types[from] === "scene" : /^#{1,3}\s/.test(own[0]!);
    const number = types && isHeading ? ownNumber(own[0]!) : undefined;
    return {
      heading: !isHeading ? "" : types ? bare(clean("scene", own[0]!)).toUpperCase() : own[0]!.replace(/^#+\s*/, "").trim(),
      ...(number ? { number } : {}),
      text: body,
      hash: hashText(body),
    };
  });
}

const wordsOf = (text: string) => new Set(text.toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? []);
function likeness(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let shared = 0;
  for (const word of a) if (b.has(word)) shared++;
  return shared / (a.size + b.size - shared);
}

/**
 * Gives each scene the id it had before: first by identical text, then by
 * heading, then by how much of the wording survives. Everything else is new.
 */
export function keepIdentities(before: readonly KeyedPart[], after: readonly Part[], newKey: () => string): KeyedPart[] {
  const keys = new Array<string | undefined>(after.length);
  const free = new Set(before);
  const take = (i: number, part: KeyedPart | undefined) => {
    if (!part) return;
    keys[i] = part.key;
    free.delete(part);
  };
  const byHash = new Map<string, KeyedPart[]>();
  for (const part of before) byHash.set(part.hash, [...(byHash.get(part.hash) ?? []), part]);
  after.forEach((part, i) => take(i, byHash.get(part.hash)?.shift()));

  after.forEach((part, i) => {
    if (keys[i] || !part.number) return;
    take(i, [...free].find((old) => old.number === part.number));
  });
  // Several scenes can share a heading, so the closest wording is chosen first.
  const pairs: { i: number; old: KeyedPart; score: number }[] = [];
  const oldWords = new Map([...free].map((old) => [old, wordsOf(old.text)]));
  after.forEach((part, i) => {
    if (keys[i]) return;
    const words = wordsOf(part.text);
    for (const old of free) {
      const score = likeness(words, oldWords.get(old)!);
      const sameHeading = old.heading === part.heading;
      if (sameHeading || score >= 0.4) pairs.push({ i, old, score: score + (sameHeading ? 1 : 0) });
    }
  });
  pairs.sort((x, y) => y.score - x.score || x.i - y.i);
  for (const { i, old } of pairs) if (!keys[i] && free.has(old)) take(i, old);
  return after.map((part, i) => ({ ...part, key: keys[i] ?? newKey() }));
}
