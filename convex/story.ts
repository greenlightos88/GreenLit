import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query } from "./_generated/server";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { buildCanonicalObject } from "./domain/interpret/canonize";
import type { CandidateType } from "./domain/interpret/types";
import { checkFact, claimsByKey, claimStates, keysOf, pitchReadiness } from "./domain/writing/review";
import type { Decision, ScriptBasis } from "./domain/writing/review";
import type { Claim } from "./domain/writing/story";
import { cleanFields, factByKey, fieldsOf, insertFact, liveFacts, nextVersion, provenanceOf, sameName, toFactRow } from "./factStore";
import type { Fact } from "./factStore";
import { liveOf, loadStory, makeRevision, openDocument, openProject, partText, revisionOf, textOf, writeHead } from "./writingStore";
import type { Document, Revision } from "./writingStore";

/**
 * What the script says, what the creator has decided, and where they differ.
 * Reading never writes. Each mutation is one explicit creator action and leaves
 * one attributable event.
 */
const wording = v.record(v.string(), v.union(v.string(), v.number()));
type Event = Doc<"canonEvents">;

export async function decisionsOf(ctx: QueryCtx, projectId: Id<"projects">): Promise<Doc<"candidates">[]> {
  return ctx.db.query("candidates").withIndex("by_project_claim", (q) => q.eq("projectId", projectId).gt("claimKey", "")).collect();
}

async function record(
  ctx: MutationCtx,
  input: Pick<Event, "projectId" | "action" | "decidedByUserId"> & Partial<Omit<Event, "_id" | "_creationTime">>,
) {
  return ctx.db.insert("canonEvents", { ...input, decidedAt: Date.now() });
}

export const getWorkspace = query({
  args: { projectId: v.id("projects") },
  handler: async (ctx, { projectId }) => readProject(ctx, (await openProject(ctx, projectId)).project),
});

/** Everything about one project. The caller must already have checked who is asking. */
export async function readProject(ctx: QueryCtx, project: Doc<"projects">) {
  const projectId = project._id;
  const documents = (await ctx.db.query("writingDocuments").withIndex("by_project", (q) => q.eq("projectId", projectId)).collect())
    .filter((d) => !d.deletedAt);
  // The main script comes first, so its reading of a subject wins over a note's.
  documents.sort((a, b) => Number(b.isMain) - Number(a.isMain) || a.createdAt - b.createdAt);
  const read = await Promise.all(documents.map(async (document) => ({ document, ...(await loadStory(ctx, document)) })));
  const main = read[0]?.document.isMain ? read[0] : undefined;

  const claims = new Map<string, Claim & { documentId: Id<"writingDocuments">; revision: number }>();
  for (const { document, story } of read) {
    for (const claim of story.claims) {
      if (!claims.has(claim.key)) claims.set(claim.key, { ...claim, documentId: document._id, revision: document.currentRevision });
    }
  }
  const facts = await liveFacts(ctx, projectId);
  const rows = facts.map(toFactRow);
  const decisions = (await decisionsOf(ctx, projectId)).map((c): Decision => ({
    claimKey: c.claimKey!, status: c.status, candidateId: c._id, decidedAt: c.reviewedAt ?? c.createdAt,
  }));
  const states = claimStates([...claims.values()], decisions, rows);

  // A model is not asked again after each edit, so its findings are checked by looking for their quote.
  const quoted = new Map<ScriptBasis, boolean>();
  for (const basis of rows.flatMap((f) => f.bases)) {
    if (basis.reader === "rules") continue;
    const source = read.find((r) => r.document._id === basis.documentId);
    const part = source?.parts.find((p) => p.key === basis.sceneKey);
    const text = part ? await partText(ctx, source!.document._id, part.hash) : undefined;
    quoted.set(basis, text?.includes(basis.quote) ?? false);
  }
  const byDocument = new Map(read.map((r) => [String(r.document._id), claimsByKey(r.story.claims)]));
  const checks = rows.map((row, i) =>
    checkFact(row, (id) => byDocument.get(id), (basis) => quoted.get(basis) ?? false, provenanceOf(facts[i]!).kept));

  return {
    project: { _id: project._id, title: project.title, format: project.format ?? null, genre: project.genre ?? null },
    main: main ? { _id: main.document._id, title: main.document.title, revision: main.document.currentRevision, pages: main.document.pages, words: main.document.words } : null,
    documents: documents.map((d) => ({ _id: d._id, title: d.title, kind: d.kind, isMain: d.isMain, revision: d.currentRevision, words: d.words, pages: d.pages, updatedAt: d.updatedAt, readingError: d.readingError ?? null })),
    story: main ? { scenes: main.story.scenes, people: main.story.people, places: main.story.places, pairs: main.story.pairs } : null,
    claims: [...claims.values()].map((claim) => ({ ...claim, ...states.get(claim.key)! })),
    facts: rows.map((row, i) => ({ ...row, origin: facts[i]!.origin, updatedAt: facts[i]!.updatedAt, check: checks[i]! })),
    readiness: pitchReadiness(rows, checks),
  };
}

/** Every decision, newest first. Nothing is removed from this list, so a retired fact can be found and restored. */
export const listHistory = query({
  args: { projectId: v.id("projects") },
  handler: async (ctx, { projectId }) => {
    await openProject(ctx, projectId);
    const events = await ctx.db.query("canonEvents").withIndex("by_project", (q) => q.eq("projectId", projectId)).order("desc").take(300);
    return Promise.all(events.map(async (e) => {
      const candidate = !e.title && e.candidateId ? await ctx.db.get(e.candidateId) : null;
      return {
        _id: e._id, action: e.action, decidedAt: e.decidedAt, note: e.note ?? null, claimKey: e.claimKey ?? null,
        title: e.title ?? String(candidate?.proposedObject?.name ?? candidate?.candidateType ?? "A suggestion"),
        documentId: e.documentId ?? null, revision: e.documentRevision ?? null,
        objectKey: e.resultingObjectKey ?? null, version: e.resultingObjectVersion ?? null,
      };
    }));
  },
});

export const getFactVersions = query({
  args: { projectId: v.id("projects"), objectKey: v.string() },
  handler: async (ctx, { projectId, objectKey }) => {
    await openProject(ctx, projectId);
    const rows = await ctx.db.query("projectObjectVersions")
      .withIndex("by_object", (q) => q.eq("projectId", projectId).eq("objectKey", objectKey)).order("desc").take(100);
    return rows.map((r) => ({
      version: r.version, name: r.name, fields: fieldsOf(r), retired: r.truthStatus !== "canonical", origin: r.origin, createdAt: r.createdAt,
      sources: (provenanceOf(r).script ?? []).map(({ documentId, revision, sceneKey, quote, reader }) => ({ documentId, revision, sceneKey, quote, reader })),
    }));
  },
});

/** Decides claims read from the current script. One call is all or nothing. */
export const decideClaims = mutation({
  args: {
    documentId: v.id("writingDocuments"),
    items: v.array(v.object({
      claimKey: v.string(),
      // What the claim said when the creator saw it. A changed claim is refused, not approved unseen.
      signature: v.string(),
      action: v.union(v.literal("approve"), v.literal("reject"), v.literal("defer")),
      edits: v.optional(wording),
    })),
    note: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { document, userId } = await openDocument(ctx, args.documentId);
    if (!args.items.length || args.items.length > 100) throw new ConvexError("Decide between 1 and 100 at a time.");
    const { story, parts } = await loadStory(ctx, document);
    const fragments = new Map<string, Id<"fragments">>();
    const keys: (string | null)[] = [];
    for (const item of args.items) {
      const claim = story.claims.find((c) => c.key === item.claimKey);
      if (!claim || claim.signature !== item.signature) {
        throw new ConvexError("The script changed since you saw this. Look at it again before you decide.");
      }
      keys.push(await decideOne(ctx, { document, userId, claim, parts, fragments, ...item, note: args.note }));
    }
    const revision = await revisionOf(ctx, document._id, document.currentRevision);
    if (revision && !revision.pinned) await ctx.db.patch(revision._id, { pinned: true });
    return keys;
  },
});

async function decideOne(ctx: MutationCtx, input: {
  document: Document; userId: Id<"users">; claim: Claim; parts: Revision["parts"];
  fragments: Map<string, Id<"fragments">>; action: "approve" | "reject" | "defer"; edits?: Record<string, string | number>; note?: string;
}): Promise<string | null> {
  const { document, userId, claim, action } = input;
  const { projectId } = document;
  const now = Date.now();
  const earlier = (await Promise.all(keysOf(claim).map((key) => ctx.db.query("candidates")
    .withIndex("by_project_claim", (q) => q.eq("projectId", projectId).eq("claimKey", key)).collect()))).flat();
  if (earlier.some((c) => c.status === "approved" || c.status === "edited-approved")) {
    throw new ConvexError(`“${claim.title}” is already a story fact.`);
  }

  // The scene as it reads now is preserved as the source of the decision.
  const source = claim.evidence[0]!;
  let fragmentId = input.fragments.get(source.sceneKey);
  if (!fragmentId) {
    const part = input.parts.find((p) => p.key === source.sceneKey)!;
    fragmentId = await ctx.db.insert("fragments", {
      projectId, text: (await partText(ctx, document._id, part.hash))!, sourceType: "script-scene", createdByUserId: userId, sourceVersion: 1, createdAt: now,
      provenance: { documentId: document._id, revision: document.currentRevision, sceneKey: part.key, heading: part.heading },
    });
    input.fragments.set(source.sceneKey, fragmentId);
  }
  const runId = await ctx.db.insert("interpretationRuns", {
    projectId, fragmentId, interpreterId: claim.reader === "rules" ? "script-rules" : "script-model", interpreterVersion: claim.reader,
    requestedByUserId: userId, candidateCount: 1, createdAt: now,
  });
  const edits = input.edits && Object.keys(input.edits).length ? cleanFields(input.edits) : undefined;
  const status = action === "approve" ? (edits ? "edited-approved" : "approved") : action === "reject" ? "rejected" : "deferred";
  const candidateId = await ctx.db.insert("candidates", {
    projectId, runId, fragmentId, candidateType: claim.type, proposedObject: claim.fields, explanation: claim.explanation,
    evidence: claim.evidence, origin: claim.origin, confidence: claim.confidence, uncertainty: claim.uncertainty,
    status, claimKey: claim.key, claimSignature: claim.signature, documentId: document._id, documentRevision: document.currentRevision,
    reviewedByUserId: userId, reviewedAt: now, createdAt: now,
  });
  for (const old of earlier) if (old.status !== "superseded") await ctx.db.patch(old._id, { status: "superseded" });

  let fact: Fact | undefined;
  if (action === "approve") {
    const basis: ScriptBasis = {
      documentId: document._id, revision: document.currentRevision, claimKey: claim.key, signature: claim.signature,
      fields: claim.fields, sceneKey: source.sceneKey, quote: source.quote, reader: claim.reader,
    };
    const draft = buildCanonicalObject({ candidateType: claim.type, proposedObject: claim.fields, origin: claim.origin, edits });
    const known = sameName(await liveFacts(ctx, projectId), draft.kind, claim.detailOf?.name ?? draft.name);
    if (known && !claim.detailOf) throw new ConvexError(`There is already a fact named “${known.name}”. Edit that one instead.`);
    if (known) {
      const provenance = provenanceOf(known);
      const { name: _, ...detail } = { ...claim.fields, ...edits };
      fact = await nextVersion(ctx, known, {
        data: { ...known.data, ...detail, __provenance: { ...provenance, script: [...(provenance.script ?? []), basis] } },
      }, userId);
    } else {
      fact = await insertFact(ctx, {
        projectId, objectKey: `${draft.kind}-${candidateId}`, kind: draft.kind, name: draft.name, origin: draft.origin, userId, sourceObjectKeys: [fragmentId],
        data: { ...draft.data, __provenance: { candidateId, fragmentId, evidence: claim.evidence, interpreterOrigin: claim.origin, isMeta: draft.isMeta, script: [basis] } },
      });
    }
  }
  const canonEventId = await record(ctx, {
    projectId, candidateId, decidedByUserId: userId, title: claim.title, claimKey: claim.key, documentId: document._id, documentRevision: document.currentRevision,
    action: action === "approve" && edits ? "edit-approve" : action, ...(input.note ? { note: input.note.slice(0, 2_000) } : {}),
    ...(fact ? { resultingObjectKey: fact.objectKey, resultingObjectVersion: fact.version } : {}),
  });
  await ctx.db.patch(candidateId, { canonEventId });
  return fact?.objectKey ?? null;
}

/** Takes a decision back. The claim returns to review, and a fact made only by that decision is retired, not erased. */
export const reopenClaim = mutation({
  args: { projectId: v.id("projects"), claimKey: v.string() },
  handler: async (ctx, { projectId, claimKey }) => {
    const { userId } = await openProject(ctx, projectId);
    const rows = await ctx.db.query("candidates").withIndex("by_project_claim", (q) => q.eq("projectId", projectId).eq("claimKey", claimKey)).collect();
    const candidate = rows.find((c) => c.status !== "superseded");
    if (!candidate) throw new ConvexError("There is no decision to take back.");
    const fact = (await liveFacts(ctx, projectId)).find((f) => provenanceOf(f).script?.some((b) => b.claimKey === claimKey));
    let next: Fact | undefined;
    if (fact) {
      if (provenanceOf(fact).script!.length > 1 || fact.version > 1) {
        throw new ConvexError(`“${fact.name}” has changed since then. Edit or retire the fact instead.`);
      }
      next = await nextVersion(ctx, fact, { truthStatus: "archived-alternative" }, userId);
    }
    await ctx.db.patch(candidate._id, { status: "superseded" });
    await record(ctx, {
      projectId, candidateId: candidate._id, action: "reopen", decidedByUserId: userId, claimKey,
      title: String(candidate.proposedObject?.name ?? "Premise"),
      ...(next ? { resultingObjectKey: next.objectKey, resultingObjectVersion: next.version } : {}),
    });
  },
});

const target = { projectId: v.id("projects"), objectKey: v.string(), expectedVersion: v.number() };

async function openFact(ctx: MutationCtx, args: { projectId: Id<"projects">; objectKey: string; expectedVersion: number }) {
  const { userId } = await openProject(ctx, args.projectId);
  const fact = await factByKey(ctx, args.projectId, args.objectKey);
  if (fact.version !== args.expectedVersion) throw new ConvexError("This fact changed since you opened it. Look at the new version first.");
  return { fact, userId };
}
const factEvent = (ctx: MutationCtx, action: Event["action"], fact: Fact, userId: Id<"users">, extra: Partial<Event> = {}) => record(ctx, {
  projectId: fact.projectId, action, decidedByUserId: userId, title: fact.name, resultingObjectKey: fact.objectKey, resultingObjectVersion: fact.version, ...extra,
});

/** A fact the creator writes directly. It needs no script and no suggestion. */
export const authorFact = mutation({
  args: {
    projectId: v.id("projects"),
    kind: v.union(v.literal("premise"), v.literal("character"), v.literal("relationship"), v.literal("location"), v.literal("story-beat"), v.literal("theme"), v.literal("world-rule")),
    fields: wording,
  },
  handler: async (ctx, { projectId, kind, fields }) => {
    const { userId } = await openProject(ctx, projectId);
    const draft = buildCanonicalObject({ candidateType: kind satisfies CandidateType, proposedObject: cleanFields(fields), origin: "extracted" });
    if (kind === "premise" ? !draft.data.text : !draft.data.name) throw new ConvexError(kind === "premise" ? "Write the premise first." : "Give it a name.");
    const known = sameName(await liveFacts(ctx, projectId), kind, draft.name);
    if (known) throw new ConvexError(`There is already a fact named “${known.name}”. Edit that one instead.`);
    const fact = await insertFact(ctx, {
      projectId, objectKey: `${kind}-${crypto.randomUUID()}`, kind, name: draft.name, origin: "user", userId, sourceObjectKeys: [],
      data: { ...draft.data, __provenance: { authored: true, isMeta: draft.isMeta } },
    });
    await factEvent(ctx, "author", fact, userId);
    return fact.objectKey;
  },
});

export const reviseFact = mutation({
  args: { ...target, fields: wording, note: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const { fact, userId } = await openFact(ctx, args);
    if (fact.truthStatus !== "canonical") throw new ConvexError("Restore this fact before you edit it.");
    const fields = cleanFields(args.fields);
    const name = typeof fields.name === "string" ? fields.name : fact.name;
    if (!name) throw new ConvexError("Give it a name.");
    const twin = sameName(await liveFacts(ctx, args.projectId), fact.kind, name);
    if (twin && twin._id !== fact._id) throw new ConvexError(`There is already a fact named “${twin.name}”.`);
    const next = await nextVersion(ctx, fact, { name, origin: "user", data: { ...fact.data, ...fields } }, userId);
    await factEvent(ctx, "revise", next, userId, args.note ? { note: args.note.slice(0, 2_000) } : {});
    return next.version;
  },
});

/** Updates a fact to what the script says now, for exactly the differences the creator was shown. */
export const adoptScript = mutation({
  args: { ...target, signature: v.string() },
  handler: async (ctx, args) => {
    const { fact, userId } = await openFact(ctx, args);
    const row = toFactRow(fact);
    const claims = new Map<string, Map<string, Claim>>();
    const revisions = new Map<string, number>();
    for (const id of new Set(row.bases.map((b) => b.documentId as Id<"writingDocuments">))) {
      const document = await ctx.db.get(id);
      if (!document || document.deletedAt || document.projectId !== args.projectId) continue;
      claims.set(id, claimsByKey((await loadStory(ctx, document)).story.claims));
      revisions.set(id, document.currentRevision);
    }
    const check = checkFact(row, (id) => claims.get(id), () => true);
    if (check.status !== "differs" || check.signature !== args.signature) throw new ConvexError("The script changed since you saw this. Look at it again.");
    const script = row.bases.map((basis): ScriptBasis => {
      const now = claims.get(basis.documentId)?.get(basis.claimKey);
      if (basis.reader !== "rules" || !now) return basis;
      return { ...basis, revision: revisions.get(basis.documentId)!, signature: now.signature, fields: now.fields, sceneKey: now.evidence[0]!.sceneKey, quote: now.evidence[0]!.quote };
    });
    const now = Object.assign({}, ...script.map((b) => b.fields)) as Record<string, unknown>;
    const adopted = Object.fromEntries(check.differences.map((d) => [d.field, now[d.field]]));
    const data = { ...fact.data, ...adopted, __provenance: { ...provenanceOf(fact), script } };
    if (Array.isArray(now.sceneIds)) data.sceneIds = now.sceneIds;
    const next = await nextVersion(ctx, fact, { ...(typeof adopted.name === "string" ? { name: adopted.name } : {}), data }, userId);
    await factEvent(ctx, "revise", next, userId, { note: "Updated to match the script." });
    return next.version;
  },
});

/** The fact stands even though the script says otherwise. A new disagreement is raised again. */
export const keepFact = mutation({
  args: { ...target, signature: v.string() },
  handler: async (ctx, args) => {
    const { fact, userId } = await openFact(ctx, args);
    await ctx.db.patch(fact._id, { data: { ...fact.data, __provenance: { ...provenanceOf(fact), kept: args.signature } } });
    await factEvent(ctx, "keep", fact, userId, { signature: args.signature });
  },
});

export const retireFact = mutation({
  args: { ...target, note: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const { fact, userId } = await openFact(ctx, args);
    if (fact.truthStatus !== "canonical") throw new ConvexError("This fact is already retired.");
    const next = await nextVersion(ctx, fact, { truthStatus: "archived-alternative" }, userId);
    await factEvent(ctx, "retire", next, userId, args.note ? { note: args.note.slice(0, 2_000) } : {});
  },
});

/** Brings back a retired fact, or an earlier wording, as a new version. */
export const restoreFact = mutation({
  args: { projectId: v.id("projects"), objectKey: v.string(), version: v.number() },
  handler: async (ctx, { projectId, objectKey, version }) => {
    const { userId } = await openProject(ctx, projectId);
    const fact = await factByKey(ctx, projectId, objectKey);
    const old = await ctx.db.query("projectObjectVersions")
      .withIndex("by_object", (q) => q.eq("projectId", projectId).eq("objectKey", objectKey).eq("version", version)).unique();
    if (!old) throw new ConvexError("That version was not found.");
    const twin = sameName(await liveFacts(ctx, projectId), old.kind, old.name);
    if (twin && twin._id !== fact._id) throw new ConvexError(`There is already a fact named “${twin.name}”.`);
    const next = await nextVersion(ctx, fact, { name: old.name, data: old.data, origin: old.origin as Fact["origin"], truthStatus: "canonical" }, userId);
    await factEvent(ctx, "restore", next, userId);
  },
});

// --- Suggested changes to the script --------------------------------------

/** Swaps a passage that appears exactly once. Anything else means the text is not what the creator was shown. */
function swapOnce(text: string, from: string, to: string): string | undefined {
  const at = text.indexOf(from);
  if (!from || at < 0 || text.indexOf(from, at + 1) >= 0) return undefined;
  return text.slice(0, at) + to + text.slice(at + from.length);
}

export const listChanges = query({
  args: { projectId: v.id("projects") },
  handler: async (ctx, { projectId }) => {
    await openProject(ctx, projectId);
    return ctx.db.query("scriptChanges").withIndex("by_project", (q) => q.eq("projectId", projectId)).order("desc").take(100);
  },
});

export const proposeChange = mutation({
  args: {
    documentId: v.id("writingDocuments"), sceneKey: v.string(), before: v.string(), after: v.string(), reason: v.string(), objectKey: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { document, userId } = await openDocument(ctx, args.documentId);
    if (args.before === args.after || args.before.length + args.after.length > 20_000) throw new ConvexError("There is nothing to change here.");
    const part = (await revisionOf(ctx, document._id, document.currentRevision))?.parts.find((p) => p.key === args.sceneKey);
    const text = part ? await partText(ctx, document._id, part.hash) : undefined;
    if (text === undefined || swapOnce(text, args.before, args.after) === undefined) {
      throw new ConvexError("That passage is not in the scene, or appears more than once. Edit it in the script.");
    }
    return ctx.db.insert("scriptChanges", {
      projectId: document.projectId, documentId: document._id, baseRevision: document.currentRevision, sceneKey: args.sceneKey, before: args.before, after: args.after,
      reason: args.reason.slice(0, 500), ...(args.objectKey ? { objectKey: args.objectKey } : {}), status: "open", byUserId: userId, createdAt: Date.now(),
    });
  },
});

/** Applies or takes back one suggested change. This is the only code that edits a script for the creator, and only when asked. */
export const decideChange = mutation({
  args: { changeId: v.id("scriptChanges"), action: v.union(v.literal("apply"), v.literal("dismiss"), v.literal("undo")), baseVersion: v.number() },
  handler: async (ctx, { changeId, action, baseVersion }) => {
    const change = await ctx.db.get(changeId);
    if (!change) throw new ConvexError("Change not found.");
    const { document, userId } = await openDocument(ctx, change.documentId);
    if (change.status !== (action === "undo" ? "applied" : "open")) throw new ConvexError("This change was already settled.");
    const now = Date.now();
    if (action === "dismiss") {
      await ctx.db.patch(changeId, { status: "dismissed", decidedAt: now });
      return { version: (await liveOf(ctx, document._id)).version };
    }
    if ((await liveOf(ctx, document._id)).version !== baseVersion) throw new ConvexError("The script changed while you were looking. Check it and try again.");
    const [from, to] = action === "apply" ? [change.before, change.after] : [change.after, change.before];
    const number = await makeRevision(ctx, document._id, { reason: "before-change", userId });
    const before = (await revisionOf(ctx, document._id, number))!;
    const texts = await Promise.all(before.parts.map((p) => partText(ctx, document._id, p.hash)));
    const at = before.parts.findIndex((p) => p.key === change.sceneKey);
    const swapped = at < 0 ? undefined : swapOnce(texts[at]!, from, to);
    if (swapped === undefined) throw new ConvexError("That passage has changed since, so nothing was touched. Edit it in the script.");
    const head = await textOf(ctx, await liveOf(ctx, document._id));
    const text = texts.with(at, swapped).join("\n");
    // The scenes must be the whole script, or this would drop words.
    if (texts.join("\n") !== head) throw new ConvexError("The script could not be matched to its scenes. Nothing was touched.");
    const version = await writeHead(ctx, document, { text, saveId: crypto.randomUUID(), userId });
    const revision = await makeRevision(ctx, document._id, { reason: action === "apply" ? "change" : "change-undone", userId, label: change.reason.slice(0, 120) });
    await ctx.db.patch(changeId, { status: action === "apply" ? "applied" : "undone", decidedAt: now, appliedRevision: revision });
    return { version };
  },
});
