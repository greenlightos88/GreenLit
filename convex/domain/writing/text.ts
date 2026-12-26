/** Line matching, change marks, three-way merge, and content hashes. Pure. */

/** Pairs of equal lines, in order in both texts. Lines found once in each anchor the match. */
export function matchLines(a: readonly string[], b: readonly string[]): [number, number][] {
  const out: [number, number][] = [];
  const todo: [number, number, number, number][] = [[0, a.length, 0, b.length]];
  while (todo.length) {
    let [i, I, j, J] = todo.pop()!;
    while (i < I && j < J && a[i] === b[j]) out.push([i++, j++]);
    while (i < I && j < J && a[I - 1] === b[J - 1]) out.push([--I, --J]);
    if (i === I || j === J) continue;
    const once = new Map<string, { a: number; b?: number } | null>();
    for (let q = i; q < I; q++) if (a[q]!.trim()) once.set(a[q]!, once.has(a[q]!) ? null : { a: q });
    for (let q = j; q < J; q++) {
      const hit = once.get(b[q]!);
      if (!hit) continue;
      if (hit.b === undefined) hit.b = q;
      else once.set(b[q]!, null);
    }
    const pairs = [...once.values()]
      .filter((x): x is { a: number; b: number } => x?.b !== undefined)
      .sort((x, y) => x.a - y.a);
    const anchors = longestRising(pairs);
    if (!anchors.length) {
      if ((I - i) * (J - j) <= 250_000) out.push(...commonLines(a, b, i, I, j, J));
      continue;
    }
    let [ei, ej] = [I, J];
    for (const pair of anchors.reverse()) {
      out.push([pair.a, pair.b]);
      todo.push([pair.a + 1, ei, pair.b + 1, ej]);
      [ei, ej] = [pair.a, pair.b];
    }
    todo.push([i, ei, j, ej]);
  }
  return out.sort((x, y) => x[0] - y[0]);
}

function longestRising(pairs: { a: number; b: number }[]): { a: number; b: number }[] {
  const tails: number[] = [];
  const previous: number[] = [];
  pairs.forEach((pair, k) => {
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (pairs[tails[mid]!]!.b < pair.b) lo = mid + 1;
      else hi = mid;
    }
    previous[k] = lo ? tails[lo - 1]! : -1;
    tails[lo] = k;
  });
  const out: { a: number; b: number }[] = [];
  for (let k = tails.at(-1) ?? -1; k >= 0; k = previous[k]!) out.unshift(pairs[k]!);
  return out;
}

/** Longest common subsequence, for small stretches of repeated lines. */
function commonLines(a: readonly string[], b: readonly string[], i: number, I: number, j: number, J: number) {
  const width = J - j + 1;
  const best = new Uint32Array((I - i + 1) * width);
  for (let x = I - i - 1; x >= 0; x--) {
    for (let y = J - j - 1; y >= 0; y--) {
      best[x * width + y] = a[i + x] === b[j + y]
        ? best[(x + 1) * width + y + 1]! + 1
        : Math.max(best[(x + 1) * width + y]!, best[x * width + y + 1]!);
    }
  }
  const out: [number, number][] = [];
  for (let x = 0, y = 0; x < I - i && y < J - j;) {
    if (a[i + x] === b[j + y]) out.push([i + x++, j + y++]);
    else if (best[(x + 1) * width + y]! >= best[x * width + y + 1]!) x++;
    else y++;
  }
  return out;
}

export interface Hunk { aFrom: number; aTo: number; bFrom: number; bTo: number }

/** Stretches that differ between two texts. */
export function hunks(a: readonly string[], b: readonly string[]): Hunk[] {
  const out: Hunk[] = [];
  let [i, j] = [0, 0];
  for (const [x, y] of [...matchLines(a, b), [a.length, b.length] as [number, number]]) {
    if (x > i || y > j) out.push({ aFrom: i, aTo: x, bFrom: j, bTo: y });
    [i, j] = [x + 1, y + 1];
  }
  return out;
}

/** Lines of `b` to mark as revised against `a`, and how many lines are simply gone. */
export function changedLines(a: readonly string[], b: readonly string[]): { lines: Set<number>; gone: number } {
  const lines = new Set<number>();
  let gone = 0;
  for (const h of hunks(a, b)) {
    let fresh = 0;
    for (let q = h.bFrom; q < h.bTo; q++) if (b[q]!.trim()) { lines.add(q); fresh++; }
    const old = a.slice(h.aFrom, h.aTo).filter((line) => line.trim()).length;
    if (old <= fresh) continue;
    gone += old - fresh;
    // A pure removal is marked on the next line that still exists.
    if (!fresh) for (let q = h.bTo; q < b.length; q++) if (b[q]!.trim()) { lines.add(q); break; }
  }
  return { lines, gone };
}

export interface Merge {
  /** The combined text. Where both sides changed the same lines it holds mine. */
  text: string;
  conflicts: { mine: string; theirs: string }[];
}

/** Combines two edits of the same base. Only overlapping, different changes conflict. */
export function merge3(base: string, mine: string, theirs: string): Merge {
  if (mine === theirs || theirs === base) return { text: mine, conflicts: [] };
  if (mine === base) return { text: theirs, conflicts: [] };
  const [o, a, b] = [base.split("\n"), mine.split("\n"), theirs.split("\n")];
  const inA = new Map(matchLines(o, a));
  const inB = new Map(matchLines(o, b));
  const out: string[] = [];
  const conflicts: Merge["conflicts"] = [];
  let [i, j, k] = [0, 0, 0];
  for (let q = 0; q <= o.length; q++) {
    const [x, y] = q === o.length ? [a.length, b.length] : [inA.get(q), inB.get(q)];
    if (x === undefined || y === undefined) continue;
    const [was, ours, other] = [o.slice(i, q).join("\n"), a.slice(j, x), b.slice(k, y)];
    const [oursText, otherText] = [ours.join("\n"), other.join("\n")];
    const oursSame = oursText === was && ours.length === q - i;
    const otherSame = otherText === was && other.length === q - i;
    if (oursSame) out.push(...other);
    else {
      out.push(...ours);
      if (!otherSame && oursText !== otherText) conflicts.push({ mine: oursText, theirs: otherText });
    }
    if (q < o.length) out.push(o[q]!);
    [i, j, k] = [q + 1, x + 1, y + 1];
  }
  return { text: out.join("\n"), conflicts };
}

/** A 106-bit content hash, used to store each scene text once. Not a security boundary. */
export function hashText(text: string): string {
  return [0, 0x9e3779b9].map((seed) => {
    let [h1, h2] = [0xdeadbeef ^ seed, 0x41c6ce57 ^ seed];
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 2654435761);
      h2 = Math.imul(h2 ^ c, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36).padStart(11, "0");
  }).join("");
}

export interface Splice { from: number; to: number; insert: string }
export const applySplice = (text: string, { from, to, insert }: Splice): string => text.slice(0, from) + insert + text.slice(to);

/** The one stretch that differs between two texts, never cutting a character such as an emoji in half. */
export function spliceBetween(before: string, after: string): Splice {
  const most = Math.min(before.length, after.length);
  let from = 0;
  while (from < most && before.charCodeAt(from) === after.charCodeAt(from)) from++;
  let tail = 0;
  while (tail < most - from && before.charCodeAt(before.length - 1 - tail) === after.charCodeAt(after.length - 1 - tail)) tail++;
  const high = (text: string, at: number) => { const c = text.charCodeAt(at); return c >= 0xd800 && c < 0xdc00; };
  const low = (text: string, at: number) => { const c = text.charCodeAt(at); return c >= 0xdc00 && c < 0xe000; };
  if (from > 0 && high(before, from - 1)) from--;
  if (tail > 0 && low(before, before.length - tail)) tail--;
  return { from, to: before.length - tail, insert: after.slice(from, after.length - tail) };
}

/** The smallest edits, in character positions, that turn one text into another. */
export function textChanges(before: string, after: string): { from: number; to: number; insert: string }[] {
  const [a, b] = [before.split("\n"), after.split("\n")];
  const starts = [0];
  for (const line of a) starts.push(starts.at(-1)! + line.length + 1);
  return hunks(a, b).map((h) => {
    const lines = b.slice(h.bFrom, h.bTo);
    const insert = lines.join("\n");
    if (h.aTo < a.length) return { from: starts[h.aFrom]!, to: starts[h.aTo]!, insert: lines.length ? `${insert}\n` : "" };
    // The last line has no break after it, so the break before it is taken instead.
    if (h.aFrom === 0) return { from: 0, to: before.length, insert };
    return { from: starts[h.aFrom]! - 1, to: before.length, insert: lines.length ? `\n${insert}` : "" };
  });
}

/** Past this many characters, one stretch from the first change to the last is worth splitting up. */
const LONG_STRETCH = 400;
const MOST_CHANGES = 60;
/**
 * What to send for a save. Each change applies to the result of the one before.
 * Two far-apart edits become two small changes, not everything between them.
 */
export function changesBetween(before: string, after: string): Splice[] {
  const whole = spliceBetween(before, after);
  if (Math.max(whole.to - whole.from, whole.insert.length) < LONG_STRETCH) return [whole];
  const was = before.slice(whole.from, whole.to);
  // From the last to the first, so that no change moves the place of another.
  const small = textChanges(was, whole.insert).reverse().map(({ from, to, insert }) => {
    const inner = spliceBetween(was.slice(from, to), insert);
    return { from: whole.from + from + inner.from, to: whole.from + from + inner.to, insert: inner.insert };
  });
  const size = small.reduce((n, c) => n + c.insert.length, 0);
  return small.length > 0 && small.length <= MOST_CHANGES && (size < whole.insert.length || !whole.insert) ? small : [whole];
}
