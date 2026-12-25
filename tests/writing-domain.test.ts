import { describe, expect, test } from "bun:test";
import { classify, scriptHtml, survey } from "../convex/domain/writing/lines";
import { changedLines, hashText, merge3, textChanges } from "../convex/domain/writing/text";
import { keepIdentities, splitParts } from "../convex/domain/writing/scenes";
import type { KeyedPart } from "../convex/domain/writing/scenes";
import { displayName, readScene } from "../convex/domain/writing/reading";
import type { Claim } from "../convex/domain/writing/story";
import { assembleStory } from "../convex/domain/writing/story";
import { checkFact, claimsByKey, claimStates } from "../convex/domain/writing/review";
import { moveScene } from "../src/writing/screenplay";
import { parseFountain } from "../convex/domain/screenplay/fountain";

const SCRIPT = `Title: Tidewrack
Author: Adé Ọ̀ṣun

# Act One

INT. LIGHTHOUSE - NIGHT

MARROW (60s, wool coat) trims the wick by touch. She is deaf.

MARROW
That isn't weather.

EXT. SHOALS - DAWN

= Marrow finds the bell.

TOBIN (30s, Marrow's brother) wades out.

TOBIN
Come back!

[[Theme: Memory is a kind of tide.]]
`;
let seq = 0;
const fresh = () => `s${++seq}`;
const story = (text: string, before: KeyedPart[] = []) => {
  const parts = keepIdentities(before, splitParts(text, "screenplay"), fresh);
  return { parts, story: assembleStory(parts.map((p) => ({ ...p, reading: readScene(p.text, "screenplay") }))) };
};

describe("lines", () => {
  test("agrees with the export parser about every element", () => {
    const lines = SCRIPT.split("\n");
    const types = classify(lines).filter((t) => t !== "blank" && t !== "title");
    const parsed = parseFountain(SCRIPT);
    const names = { "scene-heading": "scene", parenthetical: "paren", "page-break": "break" } as Record<string, string>;
    const theirs = [...parsed.frontMatter, ...parsed.scenes.flatMap((s) => [{ type: "scene-heading" }, ...s.elements])];
    expect(types as string[]).toEqual(theirs.map((e) => names[e.type] ?? e.type));
  });
  test("a scene added to a locked script becomes 1A", () => {
    const text = "INT. A - DAY #1#\n\nHi.\n\nINT. NEW - DAY\n\nHi.\n\nINT. B - DAY #2#\n\nHi.";
    expect(survey(text.split("\n")).outline.map((s) => s.number)).toEqual(["1", "1A", "2"]);
  });
  test("printed pages start where the screen says, and markup is escaped", () => {
    const text = `INT. A - DAY\n\n${"A line of action.\n\n".repeat(60)}<script>alert(1)</script>`;
    const info = survey(text.split("\n"));
    const html = scriptHtml(text);
    expect(html.match(/ pb"/g)?.length).toBe(info.breaks.size);
    expect(info.pages).toBe(info.breaks.size + 1);
    expect(html).not.toContain("<script>");
  });
});

describe("merge", () => {
  const base = "one\n\ntwo\n\nthree\n\nfour";
  test("keeps both sides' separate edits", () => {
    expect(merge3(base, base.replace("one", "ONE"), `${base}\n\nfive`)).toEqual({ text: "ONE\n\ntwo\n\nthree\n\nfour\n\nfive", conflicts: [] });
  });
  test("reports an overlap and never drops either wording", () => {
    const m = merge3(base, base.replace("two", "mine"), base.replace("two", "theirs"));
    expect(m.conflicts).toEqual([{ mine: "mine", theirs: "theirs" }]);
    expect(m.text).toContain("mine");
  });
  test("the same change on both sides is not a conflict", () => {
    const same = base.replace("two", "2");
    expect(merge3(base, same, `${same}\nmore`)).toEqual({ text: `${same}\nmore`, conflicts: [] });
  });
  test("random edits to different paragraphs always merge to both", () => {
    let r = 7;
    const n = (k: number) => (r = (r * 16807) % 2147483647) % k;
    for (let round = 0; round < 500; round++) {
      const lines = Array.from({ length: 24 }, (_, i) => (i % 2 ? "" : `line ${i} ${n(4)}`));
      const [x, y] = [n(5) * 2, 12 + n(6) * 2];
      const mine = lines.with(x, "MINE");
      const theirs = lines.with(y, "THEIRS");
      const both = mine.with(y, "THEIRS").join("\n");
      expect(merge3(lines.join("\n"), mine.join("\n"), theirs.join("\n"))).toEqual({ text: both, conflicts: [] });
    }
  });
  test("small edits turn one text into the other exactly", () => {
    let r = 5;
    const n = (k: number) => (r = (r * 16807) % 2147483647) % k;
    const text = () => Array.from({ length: n(9) }, () => "abc"[n(3)]!.repeat(n(3))).join("\n");
    for (let i = 0; i < 3000; i++) {
      const [a, b] = [text(), text()];
      const out = textChanges(a, b).reduceRight((s, c) => s.slice(0, c.from) + c.insert + s.slice(c.to), a);
      expect(out).toBe(b);
    }
  });
  test("a rewritten line counts once, a cut marks the next line", () => {
    expect(changedLines(["a", "b", "c"], ["a", "x", "c"])).toEqual({ lines: new Set([1]), gone: 0 });
    expect(changedLines(["a", "b", "c"], ["a", "c"])).toEqual({ lines: new Set([1]), gone: 1 });
  });
});

describe("scene identity", () => {
  test("parts join back to the exact text", () => {
    for (const text of [SCRIPT, "", "\n\nINT. A - DAY", "no scenes"]) {
      expect(splitParts(text, "screenplay").map((p) => p.text).join("\n")).toBe(text);
    }
    const md = "intro\n# One\ntext\n```\n# not a heading\n```\n## Two";
    expect(splitParts(md, "markdown").map((p) => p.heading)).toEqual(["", "One", "Two"]);
    expect(splitParts(md, "markdown").map((p) => p.text).join("\n")).toBe(md);
  });
  test("scenes keep their id when moved, edited, renamed, or numbered", () => {
    const a = "INT. HALL - DAY\n\nMarrow counts the coats twice.\n";
    const b = "INT. HALL - DAY\n\nTobin sleeps under the long table.\n";
    const c = "EXT. PIER - NIGHT\n\nThe rope is wet and the boat has gone out.\n";
    const first = keepIdentities([], splitParts([a, b, c].join("\n"), "screenplay"), fresh);
    const [ka, kb, kc] = first.map((p) => p.key);
    const next = [c.replace("PIER", "JETTY"), "INT. NEW - DAY\n\nNobody.\n", b.replace("long", "low"), a].join("\n");
    const second = keepIdentities(first, splitParts(next, "screenplay"), fresh);
    expect([second[0]!.key, second[2]!.key, second[3]!.key]).toEqual([kc, kb, ka] as string[]);
    expect([ka, kb, kc]).not.toContain(second[1]!.key);
  });
  test("identical scenes get different ids", () => {
    const x = "INT. A - DAY\n\nHi.\n";
    const parts = keepIdentities([], splitParts(`${x}\n${x}`, "screenplay"), fresh);
    expect(parts[0]!.key).not.toBe(parts[1]!.key);
  });
  test("hashes differ for near-identical text", () => {
    expect(new Set(Array.from({ length: 5000 }, (_, i) => hashText(`scene ${i}`))).size).toBe(5000);
  });
});

describe("names", () => {
  const INTRO = "EXT. ÒṢOGBO BUS PARK - NIGHT\n\nRain. FOLÁKẸ́ ADÉYẸMÍ (52), broad-shouldered, a cap too small, counts coins. DELE (19) runs in.\n\nFolákẹ́ is Dele's aunt.\n";
  const SPOKEN = `${INTRO}\nFOLÁKẸ́\nLast bus.\n\nDELE\nWait!\n`;
  test("a name with separate accents is read whole, with the look that follows the age", () => {
    const claims = claimsByKey(story(INTRO).story.claims);
    const claim = claims.get("character:folákẹ́ adéyẹmí")!;
    expect(claim.fields).toEqual({ name: "Folákẹ́ Adéyẹmí", ageRange: "52", physicalPresentation: "broad-shouldered, a cap too small" });
    expect(INTRO).toContain(claim.evidence[0]!.quote);
    expect(claims.get("character:dele")!.fields).toEqual({ name: "Dele", ageRange: "19" });
  });
  test("a short name in dialogue is the person introduced in full, and earlier decisions still apply", () => {
    const { people, claims } = story(SPOKEN).story;
    expect(people.map((p) => p.name).sort()).toEqual(["Dele", "Folákẹ́ Adéyẹmí"]);
    expect(claims.find((c) => c.type === "relationship")?.fields.currentState).toBe("Folákẹ́ Adéyẹmí is Dele’s aunt");
    const decided = [{ claimKey: "character:folákẹ́", status: "rejected" as const, candidateId: "c", decidedAt: 1 }];
    expect(claimStates(claims, decided, []).get("character:folákẹ́ adéyẹmí")).toMatchObject({ state: "rejected", decidedKey: "character:folákẹ́" });
  });
  test("what a model says about a short name joins the person, and keeps its earlier decision", () => {
    const { parts } = story(SPOKEN);
    const from = { signature: "s", explanation: "", evidence: [], origin: "inferred" as const, confidence: 0.5, uncertainty: [], reader: "model" };
    const claims: Claim[] = [
      { ...from, key: "character:folákẹ́#consciousWant", type: "character", title: "Folákẹ́", fields: { name: "Folákẹ́", consciousWant: "Sleep" }, detailOf: { type: "character", name: "Folákẹ́" } },
      { ...from, key: "relationship:folákẹ́|moses", type: "relationship", title: "Folákẹ́ and Moses", fields: { name: "Folákẹ́ and Moses", characterNames: ["Folákẹ́", "Moses"] } },
    ];
    const told = assembleStory(parts.map((p, i) => ({ ...p, reading: readScene(p.text, "screenplay"), ...(i ? {} : { ai: { claims, summary: "" } }) }))).claims;
    expect(told.find((c) => c.fields.consciousWant)?.detailOf?.name).toBe("Folákẹ́ Adéyẹmí");
    expect(told.find((c) => c.title === "Folákẹ́ Adéyẹmí and Moses")).toMatchObject({ key: "relationship:folákẹ́ adéyẹmí|moses", aliases: ["relationship:folákẹ́|moses"] });
  });
  test("a short name that could be two people is left alone", () => {
    const { people } = story("INT. BAR - DAY\n\nANNA BELL (30) and ANNA CORT (40) sit.\n\nANNA\nHello.\n").story;
    expect(people.map((p) => p.name).sort()).toEqual(["Anna", "Anna Bell", "Anna Cort"]);
  });
});

describe("moving a scene", () => {
  const move = (text: string, line: number, by: 1 | -1) => { const lines = text.split("\n"); return moveScene(lines, survey(lines).outline, line, by); };
  test("swaps neighbours, keeps act headings in place, and comes back the same", () => {
    const text = "INT. A - DAY\n\nOne.\n\n# Act Two\n\nINT. B - DAY\n\nTwo.\n";
    const down = move(text, 0, 1)!;
    expect(down.text).toBe("INT. B - DAY\n\nTwo.\n\n# Act Two\n\nINT. A - DAY\n\nOne.\n");
    expect(down.text.split("\n")[down.line]).toBe("INT. A - DAY");
    expect(move(down.text, down.line, -1)!.text).toBe(text);
    expect(move(text, 0, -1)).toBeUndefined();
  });
});

describe("reading the script", () => {
  test("finds people, places, relations, tags, and quotes that really are there", () => {
    const { parts, story: s } = story(SCRIPT);
    const claim = (k: string) => s.claims.find((c) => c.key === k);
    expect(claim("character:marrow")?.fields).toEqual({ name: "Marrow", ageRange: "60s", physicalPresentation: "wool coat" });
    expect(claim("relationship:marrow|tobin")?.fields.currentState).toBe("Tobin is Marrow’s brother");
    expect(claim("location:lighthouse")?.fields.headingName).toBe("LIGHTHOUSE");
    expect(s.claims.find((c) => c.type === "theme")?.fields.statement).toBe("Memory is a kind of tide.");
    expect(s.scenes.map((x) => [x.act, x.day, x.time])).toEqual([[1, 1, "NIGHT"], [1, 2, "DAWN"]]);
    const texts = new Map(parts.map((p) => [p.key, p.text]));
    for (const c of s.claims) for (const e of c.evidence) expect(texts.get(e.sceneKey)!.slice(e.start, e.end)).toContain(e.quote);
  });
  test("beats come from the scenes, using the writer's synopsis when there is one", () => {
    const beats = story(SCRIPT).story.claims.filter((c) => c.type === "story-beat");
    expect(beats.map((b) => b.fields.description)).toEqual([
      "MARROW (60s, wool coat) trims the wick by touch.", "Marrow finds the bell.",
    ]);
  });
  test("names keep their accents", () => {
    expect(displayName("ÀDÙKẸ́")).toBe("Àdùkẹ́");
    const s = story("INT. MARKET - DAY\n\nÀDÙKẸ́ (20s, thief) runs.\n\nÀDÙKẸ́\nMine.\n").story;
    expect(s.people.map((p) => [p.name, p.cues])).toEqual([["Àdùkẹ́", 1]]);
  });
  test("an unknown time of day stays part of the place", () => {
    expect(readScene("INT. ROOM 9 - UPSTAIRS\n\nHi.", "screenplay").place).toBe("ROOM 9 - UPSTAIRS");
  });
});

describe("decisions", () => {
  const one = story(SCRIPT);
  const marrow = one.story.claims.find((c) => c.key === "character:marrow")!;
  const fact = (fields = marrow.fields as Record<string, unknown>, reader = "rules") => ({
    objectKey: "k", kind: "character", name: "Marrow", version: 1, fields,
    bases: [{
      documentId: "d", revision: 1, claimKey: marrow.key, signature: marrow.signature, fields: marrow.fields,
      sceneKey: marrow.evidence[0]!.sceneKey, quote: marrow.evidence[0]!.quote, reader,
    }],
  });
  const edited = story(SCRIPT.replace("60s, wool", "40s, wool"), one.parts).story.claims;
  const check = (f: ReturnType<typeof fact>, claims: typeof edited, kept?: string, quoted = true) =>
    checkFact(f, () => new Map(claims.map((c) => [c.key, c])), () => quoted, kept);

  test("a dismissed claim stays dismissed when its scene is rewritten", () => {
    const d = { claimKey: marrow.key, status: "rejected" as const, candidateId: "c", decidedAt: 1 };
    expect(claimStates(edited, [d], []).get(marrow.key)?.state).toBe("rejected");
    expect(claimStates(edited, [{ ...d, status: "superseded" }], []).get(marrow.key)?.state).toBe("pending");
  });
  test("a changed script marks the fact and leaves it alone", () => {
    const f = fact();
    const before = JSON.stringify(f);
    const found = check(f, edited);
    expect(found.status).toBe("differs");
    expect(found.differences[0]).toEqual({ field: "ageRange", fact: "60s", script: "40s" });
    expect(JSON.stringify(f)).toBe(before);
    expect(check(f, edited, found.signature).kept).toBe(true);
    const again = story(SCRIPT.replace("60s, wool", "20s, wool"), one.parts).story.claims;
    expect(check(f, again, found.signature).kept).toBe(false);
  });
  test("the creator's own wording is not a conflict", () => {
    expect(check(fact({ ...marrow.fields, ageRange: "61" }), one.story.claims).status).toBe("supported");
  });
  test("a cut scene makes its fact absent; a model's finding follows its quote", () => {
    expect(check(fact(), []).status).toBe("absent");
    expect(check(fact(undefined, "claude"), []).status).toBe("supported");
    expect(check(fact(undefined, "claude"), [], undefined, false).status).toBe("absent");
  });
});
