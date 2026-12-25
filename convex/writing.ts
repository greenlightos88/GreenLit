import { v } from "convex/values";
import { internal } from "./_generated/api";
import { internalMutation, mutation, query } from "./_generated/server";
import type { MutationCtx } from "./_generated/server";
import {
  checkText, cleanTitle, createDocumentRow, headOf, makeRevision, openDocument, openProject, partText, revisionOf, revisionText, writeHead,
} from "./writingStore";
import type { Document } from "./writingStore";

/**
 * Scripts and notes: saving, revisions, and the reading that follows a save.
 * A save is accepted only on top of the latest version, so nothing here can
 * overwrite text the caller has not seen. See SCRIPT-FIRST-WORKSPACE.md.
 */
const kind = v.union(v.literal("screenplay"), v.literal("markdown"));
const documentId = v.id("writingDocuments");

/** How long writing must pause before the script is read, and the longest a reading waits while typing goes on. */
const PAUSE_MS = 2_000;
const LONGEST_WAIT_MS = 20_000;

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
      if (document.kind !== "screenplay") throw new Error("Only a screenplay can be the main script.");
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
  marking: d.marking ?? null, headVersion: d.headVersion, currentRevision: d.currentRevision, updatedAt: d.updatedAt,
  deletedAt: d.deletedAt ?? null, readingError: d.readingError ?? null, reading: d.readingDueAt !== undefined,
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
    return { ...summary(document), projectTitle: project.title };
  },
});

export const loadDraft = query({
  args: { documentId },
  handler: async (ctx, args) => {
    await openDocument(ctx, args.documentId);
    const { text, version, savedAt } = await headOf(ctx, args.documentId);
    return { text, version, savedAt };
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
  args: { documentId, baseVersion: v.number(), text: v.string(), saveId: v.string() },
  handler: async (ctx, args) => {
    const { document, userId } = await openDocument(ctx, args.documentId);
    const head = await headOf(ctx, document._id);
    const text = checkText(args.text);
    // The same save again (its reply was lost), or the same words from elsewhere.
    if (head.saveId === args.saveId || head.text === text) return { ok: true as const, version: head.version };
    if (head.version !== args.baseVersion) return { ok: false as const, version: head.version, text: head.text };
    const version = await writeHead(ctx, document, { text, saveId: args.saveId, userId });
    await scheduleReading(ctx, document);
    return { ok: true as const, version };
  },
});

async function scheduleReading(ctx: MutationCtx, document: Document) {
  const now = Date.now();
  // A reading long overdue means its job failed, so another is started.
  if (document.readingDueAt !== undefined && document.readingDueAt > now - 60_000) return;
  await ctx.db.patch(document._id, { readingDueAt: now + LONGEST_WAIT_MS });
  await ctx.scheduler.runAfter(PAUSE_MS, internal.writing.readDocument, { documentId: document._id });
}

export const readDocument = internalMutation({
  args: { documentId },
  handler: async (ctx, args) => {
    const document = await ctx.db.get(args.documentId);
    if (!document || document.readingDueAt === undefined) return;
    const head = await headOf(ctx, document._id);
    const now = Date.now();
    if (now - head.savedAt < PAUSE_MS - 100 && now < document.readingDueAt) {
      await ctx.scheduler.runAfter(PAUSE_MS, internal.writing.readDocument, args);
      return;
    }
    await ctx.db.patch(document._id, { readingDueAt: undefined });
    try {
      await makeRevision(ctx, document._id, { reason: "auto", userId: head.savedByUserId });
    } catch (error) {
      await ctx.db.patch(document._id, { readingError: error instanceof Error ? error.message : "The script could not be read." });
    }
  },
});

export const listRevisions = query({
  args: { documentId },
  handler: async (ctx, args) => {
    const { document } = await openDocument(ctx, args.documentId);
    const rows = await ctx.db.query("writingRevisions").withIndex("by_document", (q) => q.eq("documentId", document._id)).order("desc").take(200);
    return rows.map((r) => ({
      number: r.number, reason: r.reason, label: r.label ?? null, words: r.words, scenes: r.parts.filter((p) => p.heading).length,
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
    if (document.headVersion !== args.baseVersion) throw new Error("The script changed while you were looking. Check it and try again.");
    const revision = await revisionOf(ctx, document._id, args.number);
    if (!revision) throw new Error("Revision not found.");
    const text = await revisionText(ctx, revision);
    const before = await makeRevision(ctx, document._id, { reason: "before-restore", userId });
    const version = await writeHead(ctx, document, { text, saveId: crypto.randomUUID(), userId });
    await makeRevision(ctx, document._id, { reason: "restore", userId, label: revision.label ?? `Revision ${revision.number}` });
    return { version, before };
  },
});
