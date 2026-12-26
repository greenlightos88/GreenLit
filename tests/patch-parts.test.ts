import { expect, test } from "bun:test";
import { classify, survey } from "../convex/domain/writing/lines";
import { applyListChange, listChange, packList, unpackList } from "../convex/domain/writing/partList";
import { patchParts } from "../convex/domain/writing/patchParts";
import { splitParts } from "../convex/domain/writing/scenes";
import type { DocumentKind } from "../convex/domain/writing/scenes";
import { applySplice, changesBetween } from "../convex/domain/writing/text";
import type { Splice } from "../convex/domain/writing/text";

let seed = 11;
const rnd = (n: number) => (seed = (seed * 48_271) % 2_147_483_647) % n;
const pick = <T>(list: readonly T[]): T => list[rnd(list.length)]!;
const PIECES: Record<DocumentKind, string[]> = {
  screenplay: [
    "\n\nINT. HALL - DAY\n\n", "\nEXT. ROAD - NIGHT #12A#\n", "\n.FORCED PLACE\n", "\n\n", "\n", " ", "BOB\n", "BOB\nHello there.\n", "/*", "*/", "/* cut */", "[[note]]",
    "CUT TO:\n", "=== \n", "===", "= a synopsis\n", "# Act two\n", "\n\nEST. PLACE\n", "He waits, and waits.", "(beat)", "Ọ̀ṣun 😀", "\n\nINT. HALL - DAY", ">THE END<",
  ],
  markdown: ["\n# One\n", "\n## Two\n", "\n```\n", "```", "~~~\n", "words here", "\n\n", "\n", "#", " ", "### Three", "\n#### Four\n"],
};
const make = (kind: DocumentKind) => (rnd(3) ? "Title: Fuzz\nAuthor: Nobody\n\n" : "") + Array.from({ length: 5 + rnd(40) }, () => pick(PIECES[kind])).join(rnd(2) ? "" : "\n");
const wordsIn = (text: string) => survey(text.split("\n"), classify(text.split("\n"))).words;

test("splitting only what changed gives the same scenes as splitting everything", async () => {
  let [patched, looked, all] = [0, 0, 0];
  for (let round = 0; round < 6_000; round++) {
    const kind = pick(["screenplay", "screenplay", "markdown"] as const);
    let text = make(kind);
    const before = splitParts(text, kind);
    const edits: Splice[] = [];
    let after = text;
    for (let k = 1 + rnd(5); k > 0; k--) {
      const from = rnd(after.length + 1);
      const to = rnd(3) ? from : Math.min(after.length, from + rnd(rnd(8) ? 12 : 200));
      const edit = { from, to, insert: rnd(4) ? pick(PIECES[kind]) : "" };
      edits.push(edit);
      after = applySplice(after, edit);
    }
    const result = await patchParts(before.map((p) => ({ ...p, size: p.text.length })), edits, kind, async (i) => before[i]!.text);
    if (!result) continue;
    patched++;
    looked += result.before.size;
    all += before.length;
    const full = splitParts(after, kind);
    expect(result.parts.map(({ text: _, ...p }) => p)).toEqual(full.map(({ text, ...p }) => ({ ...p, size: text.length })));
    for (const [i, part] of result.parts.entries()) if (part.text !== undefined) expect(part.text).toBe(full[i]!.text);
    if (kind === "screenplay") {
      const change = result.regions.reduce((n, r) => n + wordsIn(r.now) - wordsIn(r.was), 0);
      expect(wordsIn(text) + change).toBe(wordsIn(after));
    }
    text = after;
  }
  // Most edits are handled without the whole text, and most scenes are left alone.
  expect(patched).toBeGreaterThan(4_000);
  expect(looked).toBeLessThan(all);
});

test("gives up, and does not guess, when the stored text is not what it should be", async () => {
  const parts = splitParts("INT. A - DAY\n\nOne.\n\nINT. B - DAY\n\nTwo.", "screenplay").map((p) => ({ ...p, size: p.text.length }));
  const edit = [{ from: 3, to: 3, insert: "x" }];
  expect(await patchParts(parts, edit, "screenplay", async () => undefined)).toBeUndefined();
  expect(await patchParts(parts, edit, "screenplay", async () => "short")).toBeUndefined();
  expect(await patchParts(parts, [{ from: 900, to: 950, insert: "" }], "screenplay", async (i) => parts[i]!.text)).toBeUndefined();
});

test("a save sends far-apart edits as small changes that give back the exact text", () => {
  for (let round = 0; round < 1_500; round++) {
    const before = Array.from({ length: 30 }, () => make("screenplay")).join("\n");
    let after = before;
    for (let k = 1 + rnd(4); k > 0; k--) {
      const from = rnd(after.length + 1);
      after = applySplice(after, { from, to: rnd(2) ? from : Math.min(after.length, from + rnd(60)), insert: rnd(5) ? pick(PIECES.screenplay) : "" });
    }
    const changes = changesBetween(before, after);
    expect(changes.reduce(applySplice, before)).toBe(after);
  }
  const script = Array.from({ length: 900 }, (_, i) => `Line ${i} of the script.`).join("\n");
  const changes = changesBetween(script, script.replace("Line 20 ", "Line twenty ").replace("Line 880 ", "Line 880, "));
  expect(changes.map((c) => c.insert)).toEqual([",", "twenty"]);
  expect(changesBetween(script, "")).toEqual([{ from: 0, to: script.length, insert: "" }]);
});

test("a revision's list of scenes comes back exactly from the difference it stores", () => {
  let stored = 0;
  for (let round = 0; round < 800; round++) {
    const list = Array.from({ length: 20 + rnd(80) }, (_, i) => ({ key: `s${i}`, hash: `h${rnd(1e9)}`, heading: pick(["", 'INT. "A" - DAY', "EXT. Ọ̀ṢUN\u2028ROAD"]), size: rnd(3_000), ...(rnd(6) ? {} : { number: `${i}A` }) }));
    const next = [...list];
    for (let k = rnd(4); k > 0; k--) {
      const at = rnd(next.length + 1);
      if (rnd(3) === 0) next.splice(at, rnd(3));
      else if (rnd(2)) next.splice(at, 0, { key: `n${k}${round}`, hash: "new", heading: "INT. NEW - DAY", size: 5 });
      else next.splice(rnd(next.length), 0, ...next.splice(at, 2));
    }
    expect(unpackList(packList(next))).toEqual(next);
    const change = listChange(list, next);
    if (change === undefined) continue;
    stored++;
    expect(applyListChange(list, change)).toEqual(next);
  }
  expect(stored).toBeGreaterThan(500);
  expect(unpackList(packList([]))).toEqual([]);
});
