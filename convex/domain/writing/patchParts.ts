/**
 * Splits a document into scenes again after edits, touching only the scenes the
 * edits touched. The result is the same as splitting the whole text, which
 * `tests/patch-parts.test.ts` checks against thousands of random edits. Pure.
 */
import { splitParts } from "./scenes";
import type { DocumentKind, Part } from "./scenes";
import type { Splice } from "./text";

export interface KnownPart { hash: string; heading: string; number?: string; size: number }
/** `text` is missing for a scene that was not touched. */
export type PatchedPart = Omit<Part, "text"> & { size: number; text?: string };
export interface Patched {
  parts: PatchedPart[];
  /** Text of the earlier scenes that were looked at, by position. */
  before: Map<number, string>;
  /** Each stretch that was split again, as it was and as it is now. */
  regions: { was: string; now: string }[];
}
type Piece = { part: number } | { text: string; from: number; to: number };

/** Undefined when only the whole text can answer, for example when an opened comment swallows later scenes. */
export async function patchParts(
  parts: readonly KnownPart[], edits: readonly Splice[], kind: DocumentKind, load: (index: number) => Promise<string | undefined>,
): Promise<Patched | undefined> {
  const last = parts.length - 1;
  const before = new Map<number, string>();
  // A scene's text and the line break that joins it to the next.
  const fetch = async (i: number): Promise<string | undefined> => {
    if (!before.has(i)) {
      const text = await load(i);
      if (text === undefined || text.length !== parts[i]!.size) return undefined;
      before.set(i, text);
    }
    return before.get(i)! + (i < last ? "\n" : "");
  };
  const lengthOf = (piece: Piece) => ("text" in piece ? piece.text.length : parts[piece.part]!.size + (piece.part < last ? 1 : 0));

  let pieces: Piece[] = parts.map((_, part) => ({ part }));
  for (const edit of edits) {
    let at = 0;
    let first = -1;
    let end = -1;
    let start = 0;
    for (let k = 0; k < pieces.length; k++) {
      const next = at + lengthOf(pieces[k]!);
      const holds = edit.from === edit.to ? edit.from >= at && (edit.from < next || k === pieces.length - 1) : next > edit.from && at < edit.to;
      if (holds) {
        if (first < 0) [first, start] = [k, at];
        end = k;
        if (edit.from === edit.to) break;
      }
      at = next;
    }
    if (first < 0) return undefined;
    const joined = { text: "", from: Infinity, to: -1 };
    for (const piece of pieces.slice(first, end + 1)) {
      const text = "text" in piece ? piece.text : await fetch(piece.part);
      if (text === undefined) return undefined;
      joined.text += text;
      joined.from = Math.min(joined.from, "text" in piece ? piece.from : piece.part);
      joined.to = Math.max(joined.to, "text" in piece ? piece.to : piece.part);
    }
    if (edit.to - start > joined.text.length) return undefined;
    joined.text = joined.text.slice(0, edit.from - start) + edit.insert + joined.text.slice(edit.to - start);
    pieces.splice(first, end - first + 1, joined);
  }

  // One untouched scene on each side: the earlier one can take in lines that lost
  // their heading, and the later one shows that nothing after it is affected.
  const grown: Piece[] = [];
  for (let k = 0; k < pieces.length; k++) {
    const piece = pieces[k]!;
    if ("part" in piece) { grown.push(piece); continue; }
    const region = { ...piece };
    const previous = grown.at(-1);
    if (previous) {
      grown.pop();
      const text = "text" in previous ? previous.text : await fetch(previous.part);
      if (text === undefined) return undefined;
      region.text = text + region.text;
      region.from = "text" in previous ? previous.from : previous.part;
    }
    for (let next = pieces[k + 1]; next; next = pieces[k + 1]) {
      const text = "text" in next ? next.text : await fetch(next.part);
      if (text === undefined) return undefined;
      region.text += text;
      region.to = "text" in next ? next.to : next.part;
      k++;
      if ("part" in next) break;
    }
    grown.push(region);
  }
  pieces = grown;

  const out: PatchedPart[] = [];
  const regions: Patched["regions"] = [];
  for (const piece of pieces) {
    if ("part" in piece) {
      const { hash, heading, number, size } = parts[piece.part]!;
      out.push({ hash, heading, size, ...(number ? { number } : {}) });
      continue;
    }
    const closes = piece.to === last;
    const now = closes ? piece.text : piece.text.slice(0, -1);
    const split = splitParts(now, kind);
    if (!closes && split.at(-1)!.hash !== parts[piece.to]!.hash) return undefined;
    if (piece.from > 0 && !split[0]!.heading && parts[piece.from]!.heading) return undefined;
    for (const part of split) out.push({ ...part, size: part.text.length });
    regions.push({ was: Array.from({ length: piece.to - piece.from + 1 }, (_, i) => before.get(piece.from + i)!).join("\n"), now });
  }
  return { parts: out, before, regions };
}
