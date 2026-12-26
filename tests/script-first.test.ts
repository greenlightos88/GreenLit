import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test";
import { convexTest } from "convex-test";
import type { FunctionReturnType } from "convex/server";
import { applySplice, spliceBetween } from "../convex/domain/writing/text";
import { api, internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import schema from "../convex/schema";

const modules: Record<string, () => Promise<unknown>> = {
  "./_generated/api.js": () => import("../convex/_generated/api.js"),
  ...Object.fromEntries(
    ["projects", "canon", "interpret", "fragments", "snapshot", "compilerPersistence", "writing", "workspace", "story", "reader", "readerAction", "preferences"]
      .map((name) => [`./${name}.js`, () => import(`../convex/${name}.ts`)]),
  ),
};

const SCRIPT = `INT. LIGHTHOUSE - NIGHT

MARROW (60s, wool coat) trims the wick by touch.

MARROW
That isn't weather.

EXT. SHOALS - DAWN

TOBIN (30s, Marrow's brother) wades out.

TOBIN
Come back!
`;
type Workspace = FunctionReturnType<typeof api.story.getWorkspace>;
type Action = "approve" | "reject" | "defer";

const setup = () => convexTest(schema, modules);
async function project(t: ReturnType<typeof setup>, text = SCRIPT, subject = "owner") {
  const as = t.withIdentity({ subject });
  const ids = await as.mutation(api.workspace.start, { title: "Tidewrack", kind: "screenplay", text });
  const look = () => as.query(api.story.getWorkspace, { projectId: ids.projectId });
  const claimOf = (w: Workspace, key: string) => w.claims.find((c) => c.key === key);
  const decide = async (claimKey: string, action: Action, edits?: Record<string, string | number>) => {
    const claim = claimOf(await look(), claimKey)!;
    return as.mutation(api.story.decideClaims, { documentId: ids.documentId, items: [{ claimKey, signature: claim.signature, action, ...(edits ? { edits } : {}) }] });
  };
  let saves = 0;
  /** Saves and lets the scheduled reading run. */
  const write = async (next: string) => {
    const { version, text } = await as.query(api.writing.loadDraft, { documentId: ids.documentId });
    const saved = await as.mutation(api.writing.saveDraft, {
      documentId: ids.documentId, baseVersion: version, change: spliceBetween(text, next), length: next.length, saveId: `w${++saves}`,
    });
    await t.finishAllScheduledFunctions(jest.runAllTimers);
    return saved;
  };
  const fact = async (name: string) => (await look()).facts.find((f) => f.name === name);
  return { as, ...ids, look, claimOf, decide, write, fact };
}
/** Requests that would have left the server. Nothing in these tests reaches the network. */
let sent: { url: string; body: string }[] = [];
const realFetch = globalThis.fetch;
beforeEach(() => {
  jest.useFakeTimers();
  sent = [];
  globalThis.fetch = Object.assign(async (url: unknown, init?: RequestInit) => {
    sent.push({ url: String(url), body: String(init?.body) });
    return new Response("{}", { status: 400 });
  }, { preconnect: realFetch.preconnect });
});
afterEach(() => { jest.useRealTimers(); globalThis.fetch = realFetch; delete process.env.ANTHROPIC_API_KEY; });

describe("writing first", () => {
  test("a new project opens straight into a saved script, with no premise or beats asked for", async () => {
    const p = await project(setup(), "");
    const draft = await p.as.query(api.writing.loadDraft, { documentId: p.documentId });
    expect(draft).toMatchObject({ text: "", version: 1 });
    expect((await p.look()).facts).toEqual([]);
    await p.write(SCRIPT);
    // A new reader of the same data, as after a reload.
    expect((await p.as.query(api.writing.loadDraft, { documentId: p.documentId })).text).toBe(SCRIPT);
    const w = await p.look();
    expect(w.story!.scenes.map((s) => s.heading)).toEqual(["INT. LIGHTHOUSE - NIGHT", "EXT. SHOALS - DAWN"]);
    expect(w.claims.filter((c) => c.type === "story-beat")).toHaveLength(2);
    expect(w.claims.every((c) => c.state === "pending")).toBe(true);
  });

  test("a save on an old version is refused with the newer text, and nothing is lost", async () => {
    const p = await project(setup());
    const save = (baseVersion: number, text: string, saveId: string) =>
      p.as.mutation(api.writing.saveDraft, { documentId: p.documentId, baseVersion, change: spliceBetween(SCRIPT, text), length: text.length, saveId });
    expect(await save(1, "laptop", "a")).toEqual({ ok: true, version: 2 });
    expect(await save(1, "phone", "b")).toEqual({ ok: false, version: 2, text: "laptop" });
    // The first save again, as when its reply was lost.
    expect(await save(1, "laptop", "a")).toEqual({ ok: true, version: 2 });
    const number = await p.as.mutation(api.writing.keepCopy, { documentId: p.documentId, text: "phone", label: "From my phone" });
    expect((await p.as.query(api.writing.getRevision, { documentId: p.documentId, number }))!.text).toBe("phone");
    expect((await p.as.query(api.writing.loadDraft, { documentId: p.documentId })).text).toBe("laptop");
  });

  test("hundreds of small saves add up to the same script, and are folded away", async () => {
    const t = setup();
    const p = await project(t);
    let [text, version, r] = [SCRIPT, 1, 5];
    const n = (k: number) => (r = (r * 16807) % 2147483647) % k;
    for (let i = 0; i < 300; i++) {
      const from = n(text.length);
      const change = { from, to: Math.min(text.length, from + n(6)), insert: i === 150 ? "A long paste. ".repeat(4_000) : `w${i} ` };
      text = applySplice(text, change);
      const saved = await p.as.mutation(api.writing.saveDraft, { documentId: p.documentId, baseVersion: version, change, length: text.length, saveId: `s${i}` });
      expect(saved).toEqual({ ok: true, version: ++version });
    }
    expect((await p.as.query(api.writing.loadDraft, { documentId: p.documentId })).text).toBe(text);
    expect((await t.run((ctx) => ctx.db.query("writingEdits").collect())).length).toBeLessThan(130);
    // Nothing was read while typing went on. Opening the project reads it once, and once only.
    const revision = async () => (await p.look()).main!.revision;
    expect(await revision()).toBe(1);
    await p.as.mutation(api.writing.readNow, { projectId: p.projectId });
    await p.as.mutation(api.writing.readNow, { projectId: p.projectId });
    expect(await revision()).toBe(2);
    expect((await p.as.query(api.writing.getRevision, { documentId: p.documentId, number: 2 }))!.text).toBe(text);
    await p.as.mutation(api.writing.restoreRevision, { documentId: p.documentId, number: 1, baseVersion: version });
    expect((await p.as.query(api.writing.loadDraft, { documentId: p.documentId })).text).toBe(SCRIPT);
  });

  test("an edit that does not fit the saved text is refused whole", async () => {
    const p = await project(setup());
    for (const [change, length] of [
      [{ from: 0, to: 0, insert: "x" }, SCRIPT.length], [{ from: 5, to: 2, insert: "" }, SCRIPT.length], [{ from: -1, to: 0, insert: "" }, SCRIPT.length - 1],
      [{ from: 0, to: SCRIPT.length + 1, insert: "" }, 0], [{ from: 0, to: 0, insert: "a\r" }, SCRIPT.length + 2],
    ] as const) {
      await expect(p.as.mutation(api.writing.saveDraft, { documentId: p.documentId, baseVersion: 1, change, length, saveId: "bad" })).rejects.toThrow("out of step");
    }
    expect(await p.as.query(api.writing.loadDraft, { documentId: p.documentId })).toMatchObject({ text: SCRIPT, version: 1 });
  });

  test("a script saved before live rows existed still opens and saves", async () => {
    const t = setup();
    const p = await project(t);
    await t.run(async (ctx) => {
      const user = (await ctx.db.query("users").first())!;
      await ctx.db.delete((await ctx.db.query("writingLive").first())!._id);
      await ctx.db.patch((await ctx.db.query("writingHeads").first())!._id, { version: 7, saveId: "old", savedByUserId: user._id, savedAt: 1 });
    });
    expect(await p.as.query(api.writing.loadDraft, { documentId: p.documentId })).toMatchObject({ text: SCRIPT, version: 7 });
    expect(await p.write(SCRIPT.replace("Come back!", "Wait."))).toEqual({ ok: true, version: 8 });
    expect((await p.look()).main!.revision).toBe(2);
  });

  test("restoring a revision keeps the text it replaces", async () => {
    const p = await project(setup());
    await p.as.mutation(api.writing.nameRevision, { documentId: p.documentId, label: "First draft" });
    await p.write("INT. ELSEWHERE - DAY\n\nNew.\n");
    const list = await p.as.query(api.writing.listRevisions, { documentId: p.documentId });
    const first = list.find((r) => r.label === "First draft")!;
    const { headVersion } = await p.as.query(api.writing.getDocument, { documentId: p.documentId });
    const { before } = await p.as.mutation(api.writing.restoreRevision, { documentId: p.documentId, number: first.number, baseVersion: headVersion });
    expect((await p.as.query(api.writing.loadDraft, { documentId: p.documentId })).text).toBe(SCRIPT);
    expect((await p.as.query(api.writing.getRevision, { documentId: p.documentId, number: before }))!.text).toContain("ELSEWHERE");
  });

  test("automatic revisions are thinned, and every one that is left can still be read", async () => {
    const t = setup();
    const p = await project(t);
    for (let i = 0; i < 12; i++) {
      await p.write(SCRIPT.replace("weather", `weather ${i}`));
      if (i === 5) await p.decide("character:marrow", "approve");
    }
    const list = await p.as.query(api.writing.listRevisions, { documentId: p.documentId });
    expect(list.length).toBeLessThan(6);
    for (const r of list) {
      expect((await p.as.query(api.writing.getRevision, { documentId: p.documentId, number: r.number }))!.text).toContain("weather");
    }
    const [basis] = (await p.fact("Marrow"))!.bases;
    expect((await p.as.query(api.writing.getRevision, { documentId: p.documentId, number: basis!.revision }))!.text).toContain("weather 5");
    const parts = await t.run((ctx) => ctx.db.query("writingParts").collect());
    expect(parts.length).toBeLessThan(8);
  });

  test("only changed scenes are read again, and scenes keep their ids", async () => {
    const t = setup();
    const p = await project(t);
    const before = (await p.look()).story!.scenes.map((s) => s.key);
    const readings = () => t.run((ctx) => ctx.db.query("sceneReadings").collect());
    const old = new Map((await readings()).map((r) => [r.hash, r._id]));
    await p.write(`INT. NEW - DAY\n\nOpening.\n\n${SCRIPT.replace("Come back!", "Come back now!")}`);
    const after = (await p.look()).story!.scenes.map((s) => s.key);
    expect(after.slice(1)).toEqual(before);
    // The two first readings, plus one for the new scene and one for the edited scene.
    const now = await readings();
    expect(now).toHaveLength(4);
    expect(now.filter((r) => old.get(r.hash) === r._id)).toHaveLength(2);
  });
});

describe("decisions", () => {
  test("approving saves the scene, the evidence, and who decided, and nothing is a fact before that", async () => {
    const t = setup();
    const p = await project(t);
    expect((await p.look()).facts).toHaveLength(0);
    await p.decide("character:marrow", "approve");
    const fact = (await p.fact("Marrow"))!;
    expect(fact.fields).toMatchObject({ name: "Marrow", ageRange: "60s" });
    expect(fact.origin).toBe("source-quotation");
    const { fragments, events } = await t.run(async (ctx) => ({ fragments: await ctx.db.query("fragments").collect(), events: await ctx.db.query("canonEvents").collect() }));
    expect(fragments[0]!.text).toContain("trims the wick");
    expect(events[0]).toMatchObject({ action: "approve", title: "Marrow", claimKey: "character:marrow", resultingObjectVersion: 1 });
  });

  test("a dismissed or deferred suggestion stays that way while the script changes", async () => {
    const p = await project(setup());
    await p.decide("character:tobin", "reject");
    await p.decide("location:shoals", "defer");
    await p.write(SCRIPT.replace("TOBIN (30s", "TOBIN (40s").replace("Come back!", "Wait for me!"));
    const w = await p.look();
    expect(p.claimOf(w, "character:tobin")).toMatchObject({ state: "rejected", fields: { ageRange: "40s" } });
    expect(p.claimOf(w, "location:shoals")!.state).toBe("deferred");
    await p.as.mutation(api.story.reopenClaim, { projectId: p.projectId, claimKey: "character:tobin" });
    expect(p.claimOf(await p.look(), "character:tobin")!.state).toBe("pending");
    await p.decide("location:shoals", "approve");
    expect(await p.fact("Shoals")).toBeDefined();
  });

  test("a claim that changed after it was shown cannot be approved unseen", async () => {
    const p = await project(setup());
    const seen = p.claimOf(await p.look(), "character:marrow")!;
    await p.write(SCRIPT.replace("60s", "20s"));
    await expect(p.as.mutation(api.story.decideClaims, { documentId: p.documentId, items: [{ claimKey: seen.key, signature: seen.signature, action: "approve" }] }))
      .rejects.toThrow("The script changed");
    expect((await p.look()).facts).toHaveLength(0);
  });

  test("the script never changes a fact: it is marked, then kept, adopted, or retired by the creator", async () => {
    const p = await project(setup());
    await p.decide("character:marrow", "approve");
    await p.write(SCRIPT.replace("60s", "20s"));
    let fact = (await p.fact("Marrow"))!;
    expect(fact).toMatchObject({ version: 1, fields: { ageRange: "60s" }, check: { status: "differs", kept: false } });
    expect(fact.check.differences[0]).toEqual({ field: "ageRange", fact: "60s", script: "20s" });

    const at = { projectId: p.projectId, objectKey: fact.objectKey };
    await p.as.mutation(api.story.keepFact, { ...at, expectedVersion: 1, signature: fact.check.signature });
    expect((await p.fact("Marrow"))!.check.kept).toBe(true);
    await p.write(SCRIPT.replace("60s", "40s"));
    fact = (await p.fact("Marrow"))!;
    expect(fact.check.kept).toBe(false);
    await p.as.mutation(api.story.adoptScript, { ...at, expectedVersion: 1, signature: fact.check.signature });
    fact = (await p.fact("Marrow"))!;
    expect(fact).toMatchObject({ version: 2, fields: { ageRange: "40s" }, check: { status: "supported" } });
    // "20s" was accepted beside "60s". Beside "40s" it is a new disagreement.
    await p.write(SCRIPT.replace("60s", "20s"));
    expect((await p.fact("Marrow"))!.check).toMatchObject({ status: "differs", kept: false });

    await p.write("INT. EMPTY - DAY\n\nNobody.\n");
    expect((await p.fact("Marrow"))!.check.status).toBe("absent");
    await p.as.mutation(api.story.retireFact, { ...at, expectedVersion: 2 });
    expect(await p.fact("Marrow")).toBeUndefined();
    await p.as.mutation(api.story.restoreFact, { ...at, version: 1 });
    expect(await p.fact("Marrow")).toMatchObject({ version: 4, fields: { ageRange: "60s" } });
    const versions = await p.as.query(api.story.getFactVersions, at);
    expect(versions.map((v) => [v.version, v.fields.ageRange, v.retired])).toEqual([[4, "60s", false], [3, "40s", true], [2, "40s", false], [1, "60s", false]]);
    expect((await p.as.query(api.story.listHistory, { projectId: p.projectId })).map((e) => e.action)).toEqual(["restore", "retire", "revise", "keep", "approve"]);
  });

  test("two edits of one fact cannot overwrite each other", async () => {
    const p = await project(setup());
    await p.decide("character:marrow", "approve", { role: "Keeper" });
    const at = { projectId: p.projectId, objectKey: (await p.fact("Marrow"))!.objectKey, expectedVersion: 1 };
    await p.as.mutation(api.story.reviseFact, { ...at, fields: { role: "Lighthouse keeper" } });
    await expect(p.as.mutation(api.story.reviseFact, { ...at, fields: { role: "Ghost" } })).rejects.toThrow("changed since");
    await expect(p.as.mutation(api.story.reviseFact, { ...at, expectedVersion: 2, fields: { __provenance: "x" } })).rejects.toThrow("Unknown field");
    expect((await p.fact("Marrow"))!.fields.role).toBe("Lighthouse keeper");
  });

  test("taking back an approval retires the fact and returns the suggestion", async () => {
    const p = await project(setup());
    await p.decide("character:marrow", "approve");
    await p.as.mutation(api.story.reopenClaim, { projectId: p.projectId, claimKey: "character:marrow" });
    const w = await p.look();
    expect(w.facts).toHaveLength(0);
    expect(p.claimOf(w, "character:marrow")!.state).toBe("pending");
  });

  test("a batch is all or nothing", async () => {
    const p = await project(setup());
    const w = await p.look();
    const items = ["character:marrow", "character:tobin"].map((k) => ({ claimKey: k, signature: p.claimOf(w, k)!.signature, action: "approve" as const }));
    items[1]!.signature = "old";
    await expect(p.as.mutation(api.story.decideClaims, { documentId: p.documentId, items })).rejects.toThrow();
    expect((await p.look()).facts).toHaveLength(0);
  });
});

describe("changing the script from a suggestion", () => {
  test("does nothing until applied, can be undone, and refuses when the passage moved on", async () => {
    const p = await project(setup());
    const scene = (await p.look()).story!.scenes[0]!;
    const text = async () => (await p.as.query(api.writing.loadDraft, { documentId: p.documentId })).text;
    const version = async () => (await p.as.query(api.writing.getDocument, { documentId: p.documentId })).headVersion;
    const propose = () => p.as.mutation(api.story.proposeChange, {
      documentId: p.documentId, sceneKey: scene.key, before: "MARROW (60s, wool coat)", after: "MARROW (61, wool coat)", reason: "Match the fact",
    });
    const changeId = await propose();
    expect(await text()).toBe(SCRIPT);
    const decide = async (id: Id<"scriptChanges">, action: "apply" | "undo") => p.as.mutation(api.story.decideChange, { changeId: id, action, baseVersion: await version() });
    await decide(changeId, "apply");
    expect(await text()).toBe(SCRIPT.replace("60s", "61"));
    await decide(changeId, "undo");
    expect(await text()).toBe(SCRIPT);
    const second = await propose();
    await p.write(SCRIPT.replace("wool coat", "oilskin"));
    await expect(decide(second, "apply")).rejects.toThrow("has changed since");
    expect(await text()).toContain("oilskin");
    const reasons = (await p.as.query(api.writing.listRevisions, { documentId: p.documentId })).map((r) => r.reason);
    expect(reasons).toContain("change");
    expect(reasons).toContain("change-undone");
  });
});

describe("the pitch uses approved facts only", () => {
  test("beats follow the script order and relationships find their people", async () => {
    const p = await project(setup());
    const beats = (await p.look()).claims.filter((c) => c.type === "story-beat");
    for (const b of beats.toReversed()) await p.decide(b.key, "approve");
    for (const key of ["character:marrow", "relationship:marrow|tobin"]) await p.decide(key, "approve");
    await p.as.mutation(api.story.authorFact, { projectId: p.projectId, kind: "premise", fields: { text: "A deaf keeper hears the tide." } });
    const { snapshotId } = await p.as.mutation(api.snapshot.createCanonSnapshot, { projectId: p.projectId });
    const snapshot = (await p.as.query(api.snapshot.getCanonSnapshot, { snapshotId }))!;
    expect(snapshot.objects.filter((o: { kind: string }) => o.kind === "story-beat").map((o: { name: string }) => o.name)).toEqual(["Lighthouse", "Shoals"]);
    const pair = snapshot.objects.find((o: { kind: string }) => o.kind === "relationship");
    expect(pair.characterIds).toEqual([(await p.fact("Marrow"))!.objectKey, ""]);
    await p.as.mutation(api.compilerPersistence.compileSnapshot, { snapshotId, profileKey: "pitch-document" });
    const compiled = JSON.stringify(await p.as.query(api.compilerPersistence.getLatestCompilation, { projectId: p.projectId }));
    expect(compiled).toContain("A deaf keeper hears the tide.");
    expect(compiled).not.toContain("appears in 0 scenes");
    expect(compiled).not.toContain("Tobin (30s");
  });
});

describe("ownership", () => {
  test("another person can read and change nothing", async () => {
    const t = setup();
    const p = await project(t);
    await p.decide("character:marrow", "approve");
    const other = await project(t, SCRIPT, "stranger");
    const { projectId, documentId } = p;
    const objectKey = (await p.fact("Marrow"))!.objectKey;
    const scene = (await p.look()).story!.scenes[0]!.key;
    const changeId = await p.as.mutation(api.story.proposeChange, { documentId, sceneKey: scene, before: "wool", after: "tweed", reason: "x" });
    const x = other.as;
    const calls: Record<string, () => Promise<unknown>> = {
      createDocument: () => x.mutation(api.writing.createDocument, { projectId, title: "x", kind: "markdown" }),
      updateDocument: () => x.mutation(api.writing.updateDocument, { documentId, deleted: true }),
      listDocuments: () => x.query(api.writing.listDocuments, { projectId }),
      getDocument: () => x.query(api.writing.getDocument, { documentId }),
      loadDraft: () => x.query(api.writing.loadDraft, { documentId }),
      firstPage: () => x.query(api.writing.firstPage, { documentId }),
      setMarking: () => x.mutation(api.writing.setMarking, { documentId, on: true }),
      saveDraft: () => x.mutation(api.writing.saveDraft, { documentId, baseVersion: 1, change: { from: 0, to: 0, insert: "x" }, length: 1, saveId: "x" }),
      readNow: () => x.mutation(api.writing.readNow, { projectId }),
      listRevisions: () => x.query(api.writing.listRevisions, { documentId }),
      getRevision: () => x.query(api.writing.getRevision, { documentId, number: 1 }),
      nameRevision: () => x.mutation(api.writing.nameRevision, { documentId, label: "x" }),
      keepCopy: () => x.mutation(api.writing.keepCopy, { documentId, label: "x", text: "x" }),
      restoreRevision: () => x.mutation(api.writing.restoreRevision, { documentId, number: 1, baseVersion: 1 }),
      updateProject: () => x.mutation(api.workspace.updateProject, { projectId, title: "x" }),
      getWorkspace: () => x.query(api.story.getWorkspace, { projectId }),
      listHistory: () => x.query(api.story.listHistory, { projectId }),
      getFactVersions: () => x.query(api.story.getFactVersions, { projectId, objectKey }),
      decideClaims: () => x.mutation(api.story.decideClaims, { documentId, items: [{ claimKey: "a", signature: "b", action: "approve" }] }),
      reopenClaim: () => x.mutation(api.story.reopenClaim, { projectId, claimKey: "character:marrow" }),
      authorFact: () => x.mutation(api.story.authorFact, { projectId, kind: "theme", fields: { name: "x" } }),
      reviseFact: () => x.mutation(api.story.reviseFact, { projectId, objectKey, expectedVersion: 1, fields: { role: "x" } }),
      adoptScript: () => x.mutation(api.story.adoptScript, { projectId, objectKey, expectedVersion: 1, signature: "x" }),
      keepFact: () => x.mutation(api.story.keepFact, { projectId, objectKey, expectedVersion: 1, signature: "x" }),
      retireFact: () => x.mutation(api.story.retireFact, { projectId, objectKey, expectedVersion: 1 }),
      restoreFact: () => x.mutation(api.story.restoreFact, { projectId, objectKey, version: 1 }),
      listChanges: () => x.query(api.story.listChanges, { projectId }),
      proposeChange: () => x.mutation(api.story.proposeChange, { documentId, sceneKey: scene, before: "wool", after: "x", reason: "x" }),
      decideChange: () => x.mutation(api.story.decideChange, { changeId, action: "apply", baseVersion: 1 }),
      aiStatus: () => x.query(api.reader.status, { documentId }),
      aiConsent: () => x.mutation(api.reader.setConsent, { projectId, allowed: true }),
      aiRequest: () => x.mutation(api.reader.request, { documentId, requestKey: "x" }),
    };
    for (const [name, call] of Object.entries(calls)) {
      const result = await call().then(() => "allowed", (e: Error) => e.message);
      expect(`${name}: ${result}`).toBe(`${name}: Forbidden.`);
    }
    // Every public function in these modules is in the list above.
    const covered = await Promise.all([import("../convex/writing"), import("../convex/story"), import("../convex/reader")]);
    const publicNames = covered.flatMap((m) => Object.values(m).filter((f) => (f as { isPublic?: boolean }).isPublic));
    expect(Object.keys(calls).length - 1).toBe(publicNames.length);
    // A fact cannot be reached through a project the caller does own.
    await expect(x.mutation(api.story.retireFact, { projectId: other.projectId, objectKey, expectedVersion: 1 })).rejects.toThrow("Fact not found");
    await expect(t.query(api.story.getWorkspace, { projectId })).rejects.toThrow("Not authenticated");
    expect((await x.query(api.workspace.home, {})).map((h) => h._id)).toEqual([other.projectId]);
  });

  test("settings belong to the person and merge by key", async () => {
    const t = setup();
    const [a, b] = [await project(t), await project(t, "", "stranger")];
    await a.as.mutation(api.preferences.set, { values: { theme: "studio", size: 17 } });
    await a.as.mutation(api.preferences.set, { values: { theme: "signal" } });
    expect(await a.as.query(api.preferences.get, {})).toEqual({ theme: "signal", size: 17 });
    expect(await b.as.query(api.preferences.get, {})).toEqual({});
  });
});

describe("AI reading", () => {
  // The provider's library refuses to start where there is a page, and the server has none.
  const page = Object.getOwnPropertyDescriptor(globalThis, "window")!;
  beforeEach(() => { Object.defineProperty(globalThis, "window", { value: undefined, configurable: true, writable: true }); });
  afterEach(() => { Object.defineProperty(globalThis, "window", page); });
  const answer = (scenes: { id: string; findings: Record<string, string>[] }[]) => ({
    scenes: scenes.map((s) => ({
      id: s.id, summary: "Marrow tends the lamp.",
      findings: s.findings.map((f) => ({ kind: "character-detail", other: "", detail: "personality", statement: "Stubborn", basis: "interpreted", certainty: "medium", ...f })),
    })),
  });
  async function run(t: ReturnType<typeof setup>, p: Awaited<ReturnType<typeof project>>, make: (ids: string[]) => unknown, during?: () => Promise<unknown>) {
    process.env.ANTHROPIC_API_KEY = "test-only";
    await p.as.mutation(api.reader.setConsent, { projectId: p.projectId, allowed: true });
    await p.as.mutation(api.reader.request, { documentId: p.documentId, requestKey: crypto.randomUUID() });
    const row = (await t.run((ctx) => ctx.db.query("aiRuns").order("desc").first()))!;
    expect(await t.mutation(internal.reader.begin, { runId: row._id })).toBe(true);
    expect(await t.mutation(internal.reader.begin, { runId: row._id })).toBe(false);
    await during?.();
    await t.mutation(internal.reader.finish, { runId: row._id, answer: make(row.scenes.map((s) => s.key)) });
    // The scheduled call finds the run already taken, so it sends nothing. It must not be left waiting:
    // in Bun a zero-delay fake timer that never runs stops every later one in the same process.
    await t.finishAllScheduledFunctions(jest.runAllTimers);
    expect(sent).toEqual([]);
    return (await t.run((ctx) => ctx.db.get(row._id)))!;
  }

  test("sends nothing without a key, permission, and a request", async () => {
    const t = setup();
    const p = await project(t);
    const ask = (requestKey = "k") => p.as.mutation(api.reader.request, { documentId: p.documentId, requestKey });
    await expect(ask()).rejects.toThrow("not set up");
    process.env.ANTHROPIC_API_KEY = "test-only";
    await expect(ask()).rejects.toThrow("Allow AI reading");
    await p.write(`${SCRIPT}\nMore.`);
    expect(await t.run((ctx) => ctx.db.query("aiRuns").collect())).toHaveLength(0);
    await p.as.mutation(api.reader.setConsent, { projectId: p.projectId, allowed: true });
    expect(await ask()).toEqual({ runs: 1 });
    expect(await ask()).toEqual({ runs: 0 });
    // Permission withdrawn before it was sent.
    await p.as.mutation(api.reader.setConsent, { projectId: p.projectId, allowed: false });
    const [row] = await t.run((ctx) => ctx.db.query("aiRuns").collect());
    await t.finishAllScheduledFunctions(jest.runAllTimers);
    expect(sent).toEqual([]);
    expect(await t.run((ctx) => ctx.db.get(row!._id))).toMatchObject({ status: "failed", error: expect.stringContaining("turned off") });
  });

  test("keeps only findings whose quote is in the scene, as suggestions with their source", async () => {
    const t = setup();
    const p = await project(t);
    await p.decide("character:tobin", "reject");
    const row = await run(t, p, ([first]) => answer([{ id: first!, findings: [
      { subject: "Marrow", quote: "trims the wick by touch" },
      { subject: "Marrow", detail: "wound", quote: "She lost a son at sea." },
      { subject: "Captain Vale", detail: "fear", quote: "trims the wick by touch" },
    ] }, { id: "not-sent", findings: [{ subject: "Marrow", quote: "trims" }] }]));
    expect(row).toMatchObject({ status: "done", found: 1, dropped: 3 });
    expect(row.context.some((id) => id.startsWith("rejected:character:tobin"))).toBe(true);
    const w = await p.look();
    const claim = p.claimOf(w, "character:marrow#personality")!;
    expect(claim).toMatchObject({ state: "pending", origin: "inferred", reader: "claude-opus-5-6" });
    expect(w.facts).toHaveLength(0);
    // Approved details join the fact they are about.
    await p.decide("character:marrow", "approve");
    await p.decide("character:marrow#personality", "approve");
    expect(await p.fact("Marrow")).toMatchObject({ version: 2, fields: { ageRange: "60s", personality: "Stubborn" }, check: { status: "supported" } });
    await p.write(SCRIPT.replace("trims the wick by touch", "sleeps"));
    expect((await p.fact("Marrow"))!.check.status).toBe("absent");
  });

  test("an answer about text that has changed is not shown", async () => {
    const t = setup();
    const p = await project(t);
    await run(t, p, ([first]) => answer([{ id: first!, findings: [{ subject: "Marrow", quote: "trims the wick" }] }]),
      () => p.write(SCRIPT.replace("trims the wick", "lights the lamp")));
    expect((await p.look()).claims.some((c) => c.reader !== "rules")).toBe(false);
  });

  test("a permitted request is sent once, and a refused one says so", async () => {
    const t = setup();
    const p = await project(t);
    process.env.ANTHROPIC_API_KEY = "test-only";
    await p.as.mutation(api.reader.setConsent, { projectId: p.projectId, allowed: true });
    await p.as.mutation(api.reader.request, { documentId: p.documentId, requestKey: "once" });
    await t.finishAllScheduledFunctions(jest.runAllTimers);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.body).toContain("trims the wick by touch");
    const [row] = await t.run((ctx) => ctx.db.query("aiRuns").collect());
    expect(row).toMatchObject({ status: "failed", error: "The AI service did not accept the request." });
    expect((await p.look()).claims.some((c) => c.reader !== "rules")).toBe(false);
  });

  test("a malformed answer fails as a whole", async () => {
    const t = setup();
    const p = await project(t);
    expect(await run(t, p, () => ({ scenes: "no" }))).toMatchObject({ status: "failed" });
    expect((await p.look()).claims.some((c) => c.reader !== "rules")).toBe(false);
  });
});
