/** Shared storage steps for scripts and notes. No public functions here. */
import { ConvexError } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { assertProjectAccess } from "./identity";
import { classify, numberScenes, survey } from "./domain/writing/lines";
import { READER_VERSION, readScene } from "./domain/writing/reading";
import type { SceneReading } from "./domain/writing/reading";
import { keepIdentities, splitParts } from "./domain/writing/scenes";
import type { KeyedPart } from "./domain/writing/scenes";
import { assembleStory } from "./domain/writing/story";
import { applySplice } from "./domain/writing/text";
import type { Splice } from "./domain/writing/text";
import type { AiReading, Story } from "./domain/writing/story";
import { AI_READER_VERSION } from "./domain/writing/extraction";

export type Document = Doc<"writingDocuments">;
export type Revision = Doc<"writingRevisions">;
type Reason = Revision["reason"];

/** Convex stores at most 1 MiB in a row. */
const MAX_BYTES = 900_000;
const THIN_AFTER_MS = 10 * 60_000;
/** Edits are folded into the stored text past either limit, so opening a script stays quick. */
const FOLD_EDITS = 120;
const FOLD_CHARS = 40_000;

/** Owner check with typed rows. `assertProjectAccess` stays the only gate. */
export async function openProject(ctx: QueryCtx, projectId: Id<"projects">) {
  const { user, project } = await assertProjectAccess(ctx as never, projectId);
  return { userId: user._id as Id<"users">, project: project as unknown as Doc<"projects"> };
}
export async function openDocument(ctx: QueryCtx, documentId: Id<"writingDocuments">) {
  const document = await ctx.db.get(documentId);
  if (!document) throw new ConvexError("Document not found.");
  return { document, ...(await openProject(ctx, document.projectId)) };
}

export const cleanTitle = (title: string): string => {
  const s = title.trim().replace(/\s+/g, " ").slice(0, 200);
  if (!s) throw new ConvexError("Give it a title.");
  return s;
};
const TOO_LONG = "This document is over the 900 KB limit. Split it into two documents.";
export function checkText(text: string): string {
  const clean = text.replace(/\r\n?/g, "\n");
  if (new TextEncoder().encode(clean).length > MAX_BYTES) {
    throw new ConvexError(TOO_LONG);
  }
  return clean;
}

async function headOf(ctx: QueryCtx, documentId: Id<"writingDocuments">) {
  const head = await ctx.db.query("writingHeads").withIndex("by_document", (q) => q.eq("documentId", documentId)).unique();
  if (!head) throw new ConvexError("Document text not found.");
  return head;
}
const editsOf = (ctx: QueryCtx, documentId: Id<"writingDocuments">, after: number) =>
  ctx.db.query("writingEdits").withIndex("by_document", (q) => q.eq("documentId", documentId).gt("version", after)).collect();

export type Live = Omit<Doc<"writingLive">, "_id" | "_creationTime">;
export async function liveOf(ctx: QueryCtx, documentId: Id<"writingDocuments">): Promise<Live & { _id?: Id<"writingLive"> }> {
  const live = await ctx.db.query("writingLive").withIndex("by_document", (q) => q.eq("documentId", documentId)).unique();
  if (live) return live;
  // A document from before this table existed. Its next save makes the row.
  const head = await headOf(ctx, documentId);
  return {
    documentId, version: head.version, saveId: head.saveId!, savedByUserId: head.savedByUserId!, savedAt: head.savedAt!,
    length: head.text.length, edits: 0, editChars: 0, readVersion: 0,
  };
}
export async function setLive(ctx: MutationCtx, live: Awaited<ReturnType<typeof liveOf>>, change: Partial<Live>) {
  const { _id, ...row } = live;
  if (_id) await ctx.db.patch(_id, change);
  else await ctx.db.insert("writingLive", { ...row, ...change });
}

/** The text as it is now. This reads the whole script, so a save avoids it. */
export async function textOf(ctx: QueryCtx, documentId: Id<"writingDocuments">): Promise<string> {
  const head = await headOf(ctx, documentId);
  return (await editsOf(ctx, documentId, head.version)).reduce(applySplice, head.text);
}

/** Stores `text` as the whole script at `version` and drops the edits it already contains. */
async function fold(ctx: MutationCtx, documentId: Id<"writingDocuments">, text: string, version: number) {
  const head = await headOf(ctx, documentId);
  await ctx.db.patch(head._id, { text: checkText(text), version });
  for (const edit of await editsOf(ctx, documentId, 0)) await ctx.db.delete(edit._id);
}

/** Adds one edit on top of the current version. The caller has checked that version. */
export async function addEdit(
  ctx: MutationCtx, live: Awaited<ReturnType<typeof liveOf>>,
  input: { change: Splice; length: number; saveId: string; userId: Id<"users"> },
): Promise<number> {
  const { change, length } = input;
  const inside = Number.isInteger(change.from) && Number.isInteger(change.to) && change.from >= 0 && change.from <= change.to && change.to <= live.length;
  if (!inside || live.length - (change.to - change.from) + change.insert.length !== length || change.insert.includes("\r")) {
    throw new ConvexError("This page is out of step with the server. Reload it. Your words are kept on this device.");
  }
  if (length > MAX_BYTES) throw new ConvexError(TOO_LONG);
  const version = live.version + 1;
  const row = { version, saveId: input.saveId, savedByUserId: input.userId, savedAt: Date.now(), length };
  if (live.edits >= FOLD_EDITS || live.editChars + change.insert.length > FOLD_CHARS) {
    await fold(ctx, live.documentId, applySplice(await textOf(ctx, live.documentId), change), version);
    await setLive(ctx, live, { ...row, edits: 0, editChars: 0 });
  } else {
    await ctx.db.insert("writingEdits", { documentId: live.documentId, version, ...change });
    await setLive(ctx, live, { ...row, edits: live.edits + 1, editChars: live.editChars + change.insert.length });
  }
  return version;
}
export const revisionOf = (ctx: QueryCtx, documentId: Id<"writingDocuments">, number: number) =>
  ctx.db.query("writingRevisions").withIndex("by_document", (q) => q.eq("documentId", documentId).eq("number", number)).unique();
export const partText = async (ctx: QueryCtx, documentId: Id<"writingDocuments">, hash: string): Promise<string | undefined> =>
  (await ctx.db.query("writingParts").withIndex("by_hash", (q) => q.eq("documentId", documentId).eq("hash", hash)).unique())?.text;

export async function revisionText(ctx: QueryCtx, revision: Revision): Promise<string> {
  const texts = await Promise.all(revision.parts.map((p) => partText(ctx, revision.documentId, p.hash)));
  if (texts.some((t) => t === undefined)) throw new ConvexError("Part of this revision is missing.");
  return texts.join("\n");
}

export async function createDocumentRow(
  ctx: MutationCtx,
  input: { projectId: Id<"projects">; userId: Id<"users">; title: string; kind: Document["kind"]; text: string },
): Promise<Id<"writingDocuments">> {
  const now = Date.now();
  const text = checkText(input.text);
  const siblings = await ctx.db.query("writingDocuments").withIndex("by_project", (q) => q.eq("projectId", input.projectId)).collect();
  const documentId = await ctx.db.insert("writingDocuments", {
    projectId: input.projectId, title: cleanTitle(input.title), kind: input.kind,
    isMain: input.kind === "screenplay" && !siblings.some((d) => d.isMain && !d.deletedAt),
    currentRevision: 0, lastRevision: 0, nextScene: 1, words: 0, pages: 1, createdAt: now, updatedAt: now,
  });
  await ctx.db.insert("writingHeads", { documentId, text, version: 1 });
  await ctx.db.insert("writingLive", {
    documentId, version: 1, saveId: "created", savedByUserId: input.userId, savedAt: now, length: text.length, edits: 0, editChars: 0, readVersion: 0,
  });
  await ctx.db.patch(input.projectId, { updatedAt: now });
  await makeRevision(ctx, documentId, { reason: "auto", userId: input.userId });
  return documentId;
}

/** Replaces the text. Callers have already checked the version it is based on. */
export async function writeHead(ctx: MutationCtx, document: Document, input: { text: string; saveId: string; userId: Id<"users"> }) {
  const live = await liveOf(ctx, document._id);
  const version = live.version + 1;
  const text = checkText(input.text);
  await fold(ctx, document._id, text, version);
  await setLive(ctx, live, { version, saveId: input.saveId, savedByUserId: input.userId, savedAt: Date.now(), length: text.length, edits: 0, editChars: 0 });
  return version;
}

/**
 * Records the current text (or `text`, for a kept copy) as a revision, and reads
 * the scenes that changed. Returns the existing revision if nothing changed.
 */
export async function makeRevision(
  ctx: MutationCtx,
  documentId: Id<"writingDocuments">,
  options: { reason: Reason; userId: Id<"users">; label?: string; text?: string },
): Promise<number> {
  const document = (await ctx.db.get(documentId))!;
  const { reason } = options;
  const isCopy = reason === "copy";
  const text = options.text ?? (await textOf(ctx, documentId));
  if (!isCopy) {
    const live = await liveOf(ctx, documentId);
    if (live.readVersion !== live.version || live.readingDueAt !== undefined) await setLive(ctx, live, { readVersion: live.version, readingDueAt: undefined });
  }
  const previous = document.currentRevision ? await revisionOf(ctx, documentId, document.currentRevision) : null;
  const found = splitParts(text, document.kind);
  const same = previous?.parts.length === found.length && previous.parts.every((p, i) => p.hash === found[i]!.hash);
  if (same && !isCopy && reason !== "named") {
    // A decision, restore, or applied change still needs this exact revision to stay.
    if (reason !== "auto" && !previous.pinned) await ctx.db.patch(previous._id, { pinned: true });
    return previous.number;
  }

  // Old text is only needed for scenes that are not identical in the new one.
  const hashes = new Set(found.map((p) => p.hash));
  const before: KeyedPart[] = await Promise.all((previous?.parts ?? []).map(async (p) => ({
    ...p, text: hashes.has(p.hash) ? "" : (await partText(ctx, documentId, p.hash)) ?? "",
  })));
  let next = document.nextScene;
  const parts = keepIdentities(before, found, () => `s${next++}`);

  const known = new Set(previous?.parts.map((p) => p.hash));
  const added: string[] = [];
  for (const part of new Map(parts.map((p) => [p.hash, p])).values()) {
    if (known.has(part.hash) || (await partText(ctx, documentId, part.hash)) !== undefined) continue;
    await ctx.db.insert("writingParts", { documentId, hash: part.hash, text: part.text });
    added.push(part.hash);
  }
  // Scenes the last revision already had were read then, unless the rules are newer now.
  const sameRules = previous?.readerVersion === READER_VERSION;
  for (const part of new Map(parts.map((p) => [p.hash, p])).values()) {
    if (!sameRules || !known.has(part.hash)) await ensureReading(ctx, document, part.hash, part.text);
  }

  const number = document.lastRevision + 1;
  const lines = text.split("\n");
  const info = document.kind === "screenplay" ? survey(lines, classify(lines)) : undefined;
  const words = info?.words ?? text.match(/\S+/g)?.length ?? 0;
  if (previous && !isCopy) added.push(...(await thin(ctx, previous, document, hashes)));
  await ctx.db.insert("writingRevisions", {
    documentId, number, reason, ...(options.label ? { label: options.label.trim().slice(0, 120) } : {}),
    pinned: reason !== "auto",
    parts: parts.map(({ key, hash, heading, number: own, text }) => ({ key, hash, heading, size: text.length, ...(own ? { number: own } : {}) })),
    added, words, readerVersion: READER_VERSION, byUserId: options.userId, createdAt: Date.now(),
  });
  await ctx.db.patch(documentId, {
    lastRevision: number, nextScene: next, readingError: undefined,
    ...(isCopy ? {} : { currentRevision: number, words, pages: info?.pages ?? 1, updatedAt: Date.now() }),
  });
  return number;
}

/**
 * Removes the automatic revision being replaced when it is recent and nothing
 * refers to it. Only the newest revision can go, so the scene texts it added are
 * used by nothing else. Returns the added texts that live on in the new one.
 */
async function thin(ctx: MutationCtx, previous: Revision, document: Document, hashes: ReadonlySet<string>): Promise<string[]> {
  if (previous.pinned || previous.number !== document.lastRevision || previous.number === 1) return [];
  const earlier = await ctx.db.query("writingRevisions")
    .withIndex("by_document", (q) => q.eq("documentId", document._id).lt("number", previous.number)).order("desc").first();
  if (!earlier || Date.now() - earlier.createdAt > THIN_AFTER_MS) return [];
  await ctx.db.delete(previous._id);
  for (const hash of previous.added) {
    if (hashes.has(hash)) continue;
    const part = await ctx.db.query("writingParts").withIndex("by_hash", (q) => q.eq("documentId", document._id).eq("hash", hash)).unique();
    if (part) await ctx.db.delete(part._id);
    for (const reading of await readingsOf(ctx, document._id, hash)) await ctx.db.delete(reading._id);
  }
  return previous.added.filter((hash) => hashes.has(hash));
}

const readingsOf = (ctx: QueryCtx, documentId: Id<"writingDocuments">, hash: string) =>
  ctx.db.query("sceneReadings").withIndex("by_hash", (q) => q.eq("documentId", documentId).eq("hash", hash)).collect();

async function ensureReading(ctx: MutationCtx, document: Document, hash: string, text: string) {
  const known = (await readingsOf(ctx, document._id, hash)).find((r) => r.reader === "rules");
  if (known?.version === READER_VERSION) return;
  if (known) await ctx.db.delete(known._id);
  await ctx.db.insert("sceneReadings", {
    documentId: document._id, hash, reader: "rules", version: READER_VERSION, reading: readScene(text, document.kind), createdAt: Date.now(),
  });
}

/** What the current revision says, put together from its scene readings. */
export async function loadStory(ctx: QueryCtx, document: Document): Promise<{ story: Story; parts: Revision["parts"]; aiRead: Map<string, "quick" | "deep"> }> {
  const revision = document.currentRevision ? await revisionOf(ctx, document._id, document.currentRevision) : null;
  if (!revision) return { story: assembleStory([]), parts: [], aiRead: new Map() };
  const aiRead = new Map<string, "quick" | "deep">();
  const parts = await Promise.all(revision.parts.map(async (part) => {
    const rows = await readingsOf(ctx, document._id, part.hash);
    // A reading made by an older version of the rules is made again on the spot, so an update cannot show old results.
    const rules = rows.find((r) => r.reader === "rules" && r.version === READER_VERSION)?.reading as SceneReading | undefined;
    const answered = rows.find((r) => r.reader === "ai" && r.version === AI_READER_VERSION);
    const ai = answered?.reading as AiReading | undefined;
    if (answered) aiRead.set(part.key, answered.deep ? "deep" : "quick");
    return {
      key: part.key, heading: part.heading, ...(part.number ? { number: part.number } : {}),
      reading: rules ?? readScene((await partText(ctx, document._id, part.hash)) ?? "", document.kind),
      // The same scene text can sit under another scene id, so the finding follows the scene that shows it.
      ...(ai ? { ai: { ...ai, claims: ai.claims.map((c) => ({ ...c, evidence: c.evidence.map((e) => ({ ...e, sceneKey: part.key })) })) } } : {}),
    };
  }));
  const headings = revision.parts.filter((p) => p.heading);
  const { numbers } = numberScenes(headings.map((p) => p.number));
  return { story: assembleStory(parts, new Map(headings.map((p, i) => [p.key, numbers[i]!]))), parts: revision.parts, aiRead };
}
