import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import { internalMutation, mutation, query } from "./_generated/server";
import type { MutationCtx } from "./_generated/server";
import { planSettledReading } from "./reader";
import {
  addEdit, checkText, cleanTitle, createDocumentRow, liveOf, makeRevision, openDocument, openProject, partText, revisionOf, revisionText, setLive, textOf, writeHead,
} from "./writingStore";
import type { Document, Live } from "./writingStore";

/**
 * Scripts and notes: saving, revisions, and the reading that follows a save.
 * A save is accepted only on top of the latest version, so nothing here can
 * overwrite text the caller has not seen. It carries only what changed, and it
 * does not read the script. See SCRIPT-FIRST-WORKSPACE.md.
 */
const kind = v.union(v.literal("screenplay"), v.literal("markdown"));
const documentId = v.id("writingDocuments");

/**
 * How long writing must pause before the script is read, and the longest a
 * reading waits while typing goes on. Opening a view of the story reads at once
 * (`readNow`), so these only decide how often the whole script is gone through.
 */
const PAUSE_MS = 2 * 60_000;
const LONGEST_WAIT_MS = 10 * 60_000;

export const createDocument = mutation({
  args: { projectId: v.id("projects"), title: v.string(), kind, text: v.optional(v.string()) },
  handler: async (ctx, { projectId, title, kind, text }) => {
    const { userId } = await openProject(ctx, projectId);
    return createDocumentRow(ctx, { projectId, userId, title, kind, text: text ?? "" });
  },
});

export const updateDocument = mutation({
  args: { documentId, title: v.optional(v.string()), isMain: v.optional(v.literal(true)), deleted: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const { document } = await openDocument(ctx, args.documentId);
    if (args.isMain) {
      if (document.kind !== "screenplay") throw new ConvexError("Only a screenplay can be the main script.");
      const siblings = await ctx.db.query("writingDocuments").withIndex("by_project", (q) => q.eq("projectId", document.projectId)).collect();
      for (const other of siblings) if (other.isMain) await ctx.db.patch(other._id, { isMain: false });
    }
    await ctx.db.patch(document._id, {
      updatedAt: Date.now(),
      ...(args.title !== undefined ? { title: cleanTitle(args.title) } : {}),
      ...(args.isMain ? { isMain: true } : {}),
      // Deleting only hides it. The text and every revision stay until restored.
      ...(args.deleted !== undefined ? { deletedAt: args.deleted ? Date.now() : undefined } : {}),
    });
  },
});

const summary = (d: Document) => ({
  _id: d._id, projectId: d.projectId, title: d.title, kind: d.kind, isMain: d.isMain, words: d.words, pages: d.pages,
  marking: d.marking ?? null, currentRevision: d.currentRevision, updatedAt: d.updatedAt,
  deletedAt: d.deletedAt ?? null, readingError: d.readingError ?? null,
});

export const listDocuments = query({
  args: { projectId: v.id("projects") },
  handler: async (ctx, { projectId }) => {
    await openProject(ctx, projectId);
    const rows = await ctx.db.query("writingDocuments").withIndex("by_project", (q) => q.eq("projectId", projectId)).collect();
    return rows.map(summary);
  },
});

/** Live details without the text. A changed `headVersion` tells an open editor to fetch the text. */
export const getDocument = query({
  args: { documentId },
  handler: async (ctx, args) => {
    const { document, project } = await openDocument(ctx, args.documentId);
    return { ...summary(document), headVersion: (await liveOf(ctx, document._id)).version, projectTitle: project.title };
  },
});

export const loadDraft = query({
  args: { documentId },
  handler: async (ctx, args) => {
    await openDocument(ctx, args.documentId);
    const live = await liveOf(ctx, args.documentId);
    return { text: await textOf(ctx, live), version: live.version, savedAt: live.savedAt };
  },
});

/** The opening of the latest revision, for a preview that does not carry the whole script. */
export const firstPage = query({
  args: { documentId },
  handler: async (ctx, args) => {
    const { document } = await openDocument(ctx, args.documentId);
    const revision = await revisionOf(ctx, document._id, document.currentRevision);
    const texts = await Promise.all((revision?.parts ?? []).slice(0, 4).map((p) => partText(ctx, document._id, p.hash)));
    return texts.join("\n").slice(0, 4_000);
  },
});

export const saveDraft = mutation({
  args: {
    documentId, baseVersion: v.number(), saveId: v.string(),
    // Applied in order, each to the result of the one before.
    changes: v.array(v.object({ from: v.number(), to: v.number(), insert: v.string() })),
    // The length after them, which catches a caller whose text is not what it thinks.
    length: v.number(),
    // How many pages the editor counts. Shown in lists; nothing depends on it.
    pages: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const { document, userId } = await openDocument(ctx, args.documentId);
    const live = await liveOf(ctx, document._id);
    // The same save again: its reply was lost.
    if (live.saveId === args.saveId) return { ok: true as const, version: live.version };
    if (live.version !== args.baseVersion) return { ok: false as const, version: live.version, text: await textOf(ctx, live) };
    const readingDueAt = await scheduleReading(ctx, live);
    const pages = args.pages !== undefined && args.pages >= 1 && args.pages <= 9_999 ? Math.round(args.pages) : undefined;
    const version = await addEdit(ctx, live, {
      changes: args.changes, length: args.length, saveId: args.saveId, userId, also: { readingDueAt, ...(pages ? { pages } : {}) },
    });
    return { ok: true as const, version };
  },
});

/** Returns when the script will have been read at the latest. */
async function scheduleReading(ctx: MutationCtx, live: Live): Promise<number> {
  const now = Date.now();
  // A reading long overdue means its job failed, so another is started.
  if (live.readingDueAt !== undefined && live.readingDueAt > now - 60_000) return live.readingDueAt;
  await ctx.scheduler.runAfter(PAUSE_MS, internal.writing.readDocument, { documentId: live.documentId });
  return now + LONGEST_WAIT_MS;
}

export const readDocument = internalMutation({
  args: { documentId },
  handler: async (ctx, args) => {
    const document = await ctx.db.get(args.documentId);
    if (!document) return;
    const live = await liveOf(ctx, document._id);
    if (live.readingDueAt === undefined) return;
    const now = Date.now();
    if (now - live.savedAt < PAUSE_MS - 100 && now < live.readingDueAt) {
      await ctx.scheduler.runAfter(Math.min(PAUSE_MS, live.readingDueAt - now), internal.writing.readDocument, args);
      return;
    }
    await setLive(ctx, live, { readingDueAt: undefined });
    await readLatest(ctx, document, live.savedByUserId);
    if ((await ctx.db.get(document._id))!.currentRevision !== document.currentRevision) await planSettledReading(ctx, document._id);
  },
});

/** A script that cannot be read is still saved, and says so. */
async function readLatest(ctx: MutationCtx, document: Document, userId: Live["savedByUserId"]) {
  try {
    await makeRevision(ctx, document._id, { reason: "auto", userId });
  } catch (error) {
    await ctx.db.patch(document._id, { readingError: error instanceof Error ? error.message : "The script could not be read." });
  }
}

/** Reads what has been saved since the last reading. The app calls it when a view of the story opens. */
export const readNow = mutation({
  args: { projectId: v.id("projects") },
  handler: async (ctx, { projectId }) => {
    const { userId } = await openProject(ctx, projectId);
    const documents = await ctx.db.query("writingDocuments").withIndex("by_project", (q) => q.eq("projectId", projectId)).collect();
    for (const document of documents) {
      if (document.deletedAt) continue;
      const live = await liveOf(ctx, document._id);
      if (live.readVersion !== live.version) await readLatest(ctx, document, userId);
    }
  },
});

export const listRevisions = query({
  args: { documentId },
  handler: async (ctx, args) => {
    const { document } = await openDocument(ctx, args.documentId);
    const rows = await ctx.db.query("writingRevisions").withIndex("by_document", (q) => q.eq("documentId", document._id)).order("desc").take(200);
    return rows.map((r) => ({
      number: r.number, reason: r.reason, label: r.label ?? null, words: r.words, scenes: r.scenes ?? r.parts?.filter((p) => p.heading).length ?? 0,
      createdAt: r.createdAt, current: r.number === document.currentRevision,
    }));
  },
});

export const getRevision = query({
  args: { documentId, number: v.number() },
  handler: async (ctx, args) => {
    await openDocument(ctx, args.documentId);
    const revision = await revisionOf(ctx, args.documentId, args.number);
    if (!revision) return null;
    return { number: revision.number, reason: revision.reason, label: revision.label ?? null, createdAt: revision.createdAt, text: await revisionText(ctx, revision) };
  },
});

export const nameRevision = mutation({
  args: { documentId, label: v.string() },
  handler: async (ctx, args) => {
    const { document, userId } = await openDocument(ctx, args.documentId);
    return makeRevision(ctx, document._id, { reason: "named", userId, label: cleanTitle(args.label) });
  },
});

const COLOURS = ["Blue", "Pink", "Yellow", "Green", "Goldenrod", "Buff", "Salmon", "Cherry"];

/** Starts or ends a marked revision. While one is open, changed lines get a star on screen and on paper. */
export const setMarking = mutation({
  args: { documentId, on: v.boolean() },
  handler: async (ctx, args) => {
    const { document, userId } = await openDocument(ctx, args.documentId);
    if (!args.on) {
      await ctx.db.patch(document._id, { marking: undefined });
      return null;
    }
    const begun = (await ctx.db.query("writingRevisions").withIndex("by_document", (q) => q.eq("documentId", document._id)).collect())
      .filter((r) => r.label?.endsWith(" revision began")).length;
    const name = COLOURS[begun % COLOURS.length]!;
    const from = await makeRevision(ctx, document._id, { reason: "named", userId, label: `${name} revision began` });
    await ctx.db.patch(document._id, { marking: { from, name } });
    return name;
  },
});

/** Keeps a wording that was not chosen in a conflict. It never becomes the current text by itself. */
export const keepCopy = mutation({
  args: { documentId, text: v.string(), label: v.string() },
  handler: async (ctx, args) => {
    const { document, userId } = await openDocument(ctx, args.documentId);
    return makeRevision(ctx, document._id, { reason: "copy", userId, label: cleanTitle(args.label), text: checkText(args.text) });
  },
});

export const restoreRevision = mutation({
  args: { documentId, number: v.number(), baseVersion: v.number() },
  handler: async (ctx, args) => {
    const { document, userId } = await openDocument(ctx, args.documentId);
    if ((await liveOf(ctx, document._id)).version !== args.baseVersion) throw new ConvexError("The script changed while you were looking. Check it and try again.");
    const revision = await revisionOf(ctx, document._id, args.number);
    if (!revision) throw new ConvexError("Revision not found.");
    const text = await revisionText(ctx, revision);
    const before = await makeRevision(ctx, document._id, { reason: "before-restore", userId });
    const version = await writeHead(ctx, document, { text, saveId: crypto.randomUUID(), userId });
    await makeRevision(ctx, document._id, { reason: "restore", userId, label: revision.label ?? `Revision ${revision.number}` });
    return { version, before };
  },
});
