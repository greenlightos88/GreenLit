/** Shared storage steps for scripts and notes. No public functions here. */
import { ConvexError } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { assertProjectAccess } from "./identity";
import { numberScenes, survey } from "./domain/writing/lines";
import { READER_VERSION, readScene } from "./domain/writing/reading";
import type { SceneReading } from "./domain/writing/reading";
import { applyListChange, listChange, packList, unpackList } from "./domain/writing/partList";
import type { ListedPart } from "./domain/writing/partList";
import { packReading, unpackReading } from "./domain/writing/packed";
import { patchParts } from "./domain/writing/patchParts";
import type { Patched, PatchedPart } from "./domain/writing/patchParts";
import { keepIdentities, splitParts } from "./domain/writing/scenes";
import type { KeyedPart } from "./domain/writing/scenes";
import { assembleStory } from "./domain/writing/story";
import { applySplice } from "./domain/writing/text";
import type { Splice } from "./domain/writing/text";
import type { AiReading, Story } from "./domain/writing/story";
import { AI_READER_VERSION } from "./domain/writing/extraction";

export type Document = Doc<"writingDocuments">;
type RevisionRow = Doc<"writingRevisions">;
/** A revision with its scenes read out. */
export type Revision = Omit<RevisionRow, "parts"> & { parts: ListedPart[] };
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
export type OpenLive = Awaited<ReturnType<typeof liveOf>>;
export async function setLive(ctx: MutationCtx, live: OpenLive, change: Partial<Live>) {
  const { _id, ...row } = live;
  if (_id) await ctx.db.patch(_id, change);
  else await ctx.db.insert("writingLive", { ...row, ...change });
}

/**
 * The text as it is now: the last revision, or `writingHeads` when no revision
 * holds it yet, with the edits since. This reads the whole script, so neither a
 * save nor an ordinary reading of the script calls it.
 */
export async function textOf(ctx: QueryCtx, live: OpenLive): Promise<string> {
  const { documentId } = live;
  if (live.base === undefined) {
    const head = await headOf(ctx, documentId);
    return (await editsOf(ctx, documentId, head.version)).reduce(applySplice, head.text);
  }
  const revision = await revisionOf(ctx, documentId, live.base);
  if (!revision) throw new ConvexError("Document text not found.");
  return (await editsOf(ctx, documentId, 0)).reduce(applySplice, await revisionText(ctx, revision));
}
async function dropEdits(ctx: MutationCtx, documentId: Id<"writingDocuments">) {
  for (const edit of await editsOf(ctx, documentId, 0)) await ctx.db.delete(edit._id);
}

/** Stores `text` as the whole script at `version`, for text that no revision holds. The caller clears `live.base`. */
async function fold(ctx: MutationCtx, documentId: Id<"writingDocuments">, text: string, version: number) {
  const head = await ctx.db.query("writingHeads").withIndex("by_document", (q) => q.eq("documentId", documentId)).unique();
  if (head) await ctx.db.patch(head._id, { text: checkText(text), version });
  else await ctx.db.insert("writingHeads", { documentId, text: checkText(text), version });
  await dropEdits(ctx, documentId);
}

/** Adds one save on top of the current version. The caller has checked that version. */
export async function addEdit(
  ctx: MutationCtx, live: OpenLive,
  input: { changes: readonly Splice[]; length: number; saveId: string; userId: Id<"users">; also?: Partial<Live> },
): Promise<number> {
  const { changes, length } = input;
  let size = live.length;
  const inside = changes.length > 0 && changes.length <= 100 && changes.every(({ from, to, insert }) => {
    const fits = Number.isInteger(from) && Number.isInteger(to) && from >= 0 && from <= to && to <= size && !insert.includes("\r");
    size += insert.length - (to - from);
    return fits;
  });
  if (!inside || size !== length) {
    throw new ConvexError("This page is out of step with the server. Reload it. Your words are kept on this device.");
  }
  if (length > MAX_BYTES) throw new ConvexError(TOO_LONG);
  const version = live.version + 1;
  const row = { version, saveId: input.saveId, savedByUserId: input.userId, savedAt: Date.now(), length, ...input.also };
  const added = changes.reduce((n, c) => n + c.insert.length, 0);
  if (live.edits + changes.length > FOLD_EDITS || live.editChars + added > FOLD_CHARS) {
    await fold(ctx, live.documentId, changes.reduce(applySplice, await textOf(ctx, live)), version);
    await setLive(ctx, live, { ...row, base: undefined, edits: 0, editChars: 0 });
  } else {
    // Rows of one version are read back in the order they were added.
    for (const { from, to, insert } of changes) await ctx.db.insert("writingEdits", { documentId: live.documentId, version, from, to, insert });
    await setLive(ctx, live, { ...row, edits: live.edits + changes.length, editChars: live.editChars + added });
  }
  return version;
}
const revisionRow = (ctx: QueryCtx, documentId: Id<"writingDocuments">, number: number) =>
  ctx.db.query("writingRevisions").withIndex("by_document", (q) => q.eq("documentId", documentId).eq("number", number)).unique();
/** The scenes of a row that has the full list. */
const fullList = (row: RevisionRow | null): ListedPart[] | undefined => row?.parts ?? (row?.list === undefined ? undefined : unpackList(row.list));
export async function revisionOf(ctx: QueryCtx, documentId: Id<"writingDocuments">, number: number): Promise<Revision | null> {
  const row = await revisionRow(ctx, documentId, number);
  if (!row) return null;
  if (row.from === undefined) return { ...row, parts: fullList(row) ?? [] };
  const from = fullList(await revisionRow(ctx, documentId, row.from));
  if (!from) throw new ConvexError("Part of this revision is missing.");
  return { ...row, parts: applyListChange(from, row.change!) };
}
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
  await ctx.db.insert("writingLive", {
    documentId, version: 1, saveId: "created", savedByUserId: input.userId, savedAt: now, length: text.length, edits: 0, editChars: 0, readVersion: 0,
  });
  await ctx.db.patch(input.projectId, { updatedAt: now });
  await makeRevision(ctx, documentId, { reason: "auto", userId: input.userId, first: text });
  return documentId;
}

/** Replaces the text. Callers have already checked the version it is based on. */
export async function writeHead(ctx: MutationCtx, document: Document, input: { text: string; saveId: string; userId: Id<"users"> }) {
  const live = await liveOf(ctx, document._id);
  const version = live.version + 1;
  const text = checkText(input.text);
  await fold(ctx, document._id, text, version);
  await setLive(ctx, live, { version, saveId: input.saveId, savedByUserId: input.userId, savedAt: Date.now(), length: text.length, base: undefined, edits: 0, editChars: 0, pages: undefined });
  return version;
}

/**
 * Records the current text (or `text`, for a kept copy) as a revision, and reads
 * the scenes that changed. Returns the existing revision if nothing changed.
 */
export async function makeRevision(
  ctx: MutationCtx,
  documentId: Id<"writingDocuments">,
  /** `text` is a copy's own wording. `first` is the text of a document that is being made. */
  options: { reason: Reason; userId: Id<"users">; label?: string; text?: string; first?: string },
): Promise<number> {
  const document = (await ctx.db.get(documentId))!;
  const { reason } = options;
  const isCopy = reason === "copy";
  const live = await liveOf(ctx, documentId);
  const previous = document.currentRevision ? await revisionOf(ctx, documentId, document.currentRevision) : null;
  const patched = isCopy || !previous ? undefined : await patchedSince(ctx, document, live, previous);
  let text: string | undefined;
  let found: PatchedPart[];
  if (patched) found = patched.parts;
  else {
    text = options.text ?? options.first ?? (await textOf(ctx, live));
    found = splitParts(text, document.kind).map((p) => ({ ...p, size: p.text.length }));
  }
  /** The new revision holds the text, so the edits since the last one are part of it now. */
  const settle = async (number: number) => {
    if (isCopy) return;
    if (live.edits) await dropEdits(ctx, documentId);
    if (live.readVersion !== live.version || live.readingDueAt !== undefined || live.base !== number || live.edits) {
      await setLive(ctx, live, { readVersion: live.version, readingDueAt: undefined, base: number, edits: 0, editChars: 0 });
    }
  };
  const same = previous?.parts.length === found.length && previous.parts.every((p, i) => p.hash === found[i]!.hash);
  if (same && !isCopy && reason !== "named") {
    // A decision, restore, or applied change still needs this exact revision to stay.
    if (reason !== "auto" && !previous.pinned) await ctx.db.patch(previous._id, { pinned: true });
    await settle(previous.number);
    return previous.number;
  }

  // Old text is only needed for scenes that are not identical in the new one.
  const hashes = new Set(found.map((p) => p.hash));
  const before: KeyedPart[] = await Promise.all((previous?.parts ?? []).map(async (p, i) => ({
    ...p, text: hashes.has(p.hash) ? "" : patched?.before.get(i) ?? (await partText(ctx, documentId, p.hash)) ?? "",
  })));
  let next = document.nextScene;
  const parts = keepIdentities(before, found.map((p) => ({ ...p, text: p.text ?? "" })), () => `s${next++}`);

  const known = new Set(previous?.parts.map((p) => p.hash));
  const added: string[] = [];
  // Scenes the last revision already had were read then, unless the rules are newer now.
  const sameRules = previous?.readerVersion === READER_VERSION;
  for (const part of new Map(parts.map((p) => [p.hash, p])).values()) {
    if (!known.has(part.hash) && (await partText(ctx, documentId, part.hash)) === undefined) {
      await ctx.db.insert("writingParts", { documentId, hash: part.hash, text: part.text });
      added.push(part.hash);
    }
    if (!sameRules || !known.has(part.hash)) await ensureReading(ctx, document, part.hash, part.text);
  }

  const number = document.lastRevision + 1;
  const isScript = document.kind === "screenplay";
  const measure = (of: string) => (isScript ? survey(of.split("\n")) : { words: of.match(/\S+/g)?.length ?? 0, pages: 1 });
  const { words, pages } = text !== undefined ? measure(text) : {
    words: patched!.regions.reduce((n, r) => n + measure(r.now).words - measure(r.was).words, previous!.words),
    // Page breaks depend on the whole script. The editor has counted them already.
    pages: isScript ? live.pages ?? document.pages : 1,
  };
  const now = Date.now();
  const listed: ListedPart[] = parts.map(({ key, hash, heading, number: own }, i) => ({ key, hash, heading, size: found[i]!.size, ...(own ? { number: own } : {}) }));
  let previousAt = previous?.createdAt;
  // The full list the last revision is based on, or the last revision itself.
  let from = previous?.from ?? previous?.number;
  if (previous && !isCopy) {
    const thinned = await thin(ctx, previous, document, hashes);
    if (thinned) {
      added.push(...thinned.added);
      previousAt = thinned.previousAt;
      if (from === previous.number) from = undefined;
    }
  }
  const fromList = from === undefined ? undefined : from === previous!.number ? previous!.parts : fullList(await revisionRow(ctx, documentId, from));
  const change = fromList && listChange(fromList, listed);
  await ctx.db.insert("writingRevisions", {
    documentId, number, reason, ...(options.label ? { label: options.label.trim().slice(0, 120) } : {}),
    pinned: reason !== "auto",
    ...(change === undefined ? { list: packList(listed) } : { from: from!, change }), scenes: listed.filter((p) => p.heading).length,
    added, words, readerVersion: READER_VERSION, byUserId: options.userId, createdAt: now, ...(previousAt && !isCopy ? { previousAt } : {}),
  });
  await ctx.db.patch(documentId, {
    lastRevision: number, nextScene: next, readingError: undefined,
    ...(isCopy ? {} : { currentRevision: number, words, pages, updatedAt: now }),
  });
  await settle(number);
  return number;
}

/** What changed since the last revision, from the edits alone. Undefined when the whole text is needed. */
async function patchedSince(ctx: QueryCtx, document: Document, live: OpenLive, previous: Revision): Promise<Patched | undefined> {
  // A revision from before sizes were kept, or read by older rules, is gone through in full once.
  if (live.base !== previous.number || previous.readerVersion !== READER_VERSION || previous.parts.length > 1_000) return undefined;
  const parts = previous.parts.flatMap((p) => (p.size === undefined ? [] : [{ ...p, size: p.size }]));
  if (parts.length !== previous.parts.length) return undefined;
  const patched = await patchParts(parts, await editsOf(ctx, document._id, 0), document.kind, (i) => partText(ctx, document._id, parts[i]!.hash));
  const length = patched?.parts.reduce((n, p) => n + p.size + 1, -1);
  return length === live.length ? patched : undefined;
}

/**
 * Removes the automatic revision being replaced when it is recent and nothing
 * refers to it. Only the newest revision can go, so no later one is based on its list, and the scene texts it added are
 * used by nothing else. Returns the added texts that live on in the new one, and when the one before it was made.
 */
async function thin(ctx: MutationCtx, previous: Revision, document: Document, hashes: ReadonlySet<string>): Promise<{ added: string[]; previousAt: number } | undefined> {
  if (previous.pinned || previous.number !== document.lastRevision || previous.number === 1) return undefined;
  const previousAt = previous.previousAt ?? (await ctx.db.query("writingRevisions")
    .withIndex("by_document", (q) => q.eq("documentId", document._id).lt("number", previous.number)).order("desc").first())?.createdAt;
  if (previousAt === undefined || Date.now() - previousAt > THIN_AFTER_MS) return undefined;
  await ctx.db.delete(previous._id);
  for (const hash of previous.added) {
    if (hashes.has(hash)) continue;
    const part = await ctx.db.query("writingParts").withIndex("by_hash", (q) => q.eq("documentId", document._id).eq("hash", hash)).unique();
    if (part) await ctx.db.delete(part._id);
    for (const reading of await readingsOf(ctx, document._id, hash)) await ctx.db.delete(reading._id);
  }
  return { added: previous.added.filter((hash) => hashes.has(hash)), previousAt };
}

const readingsOf = (ctx: QueryCtx, documentId: Id<"writingDocuments">, hash: string) =>
  ctx.db.query("sceneReadings").withIndex("by_hash", (q) => q.eq("documentId", documentId).eq("hash", hash)).collect();

async function ensureReading(ctx: MutationCtx, document: Document, hash: string, text: string) {
  const known = (await readingsOf(ctx, document._id, hash)).find((r) => r.reader === "rules");
  if (known?.version === READER_VERSION) return;
  if (known) await ctx.db.delete(known._id);
  await ctx.db.insert("sceneReadings", {
    documentId: document._id, hash, reader: "rules", version: READER_VERSION, reading: packReading(readScene(text, document.kind)), createdAt: Date.now(),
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
    const rules = rows.find((r) => r.reader === "rules" && r.version === READER_VERSION)?.reading as SceneReading | string | undefined;
    const answered = rows.find((r) => r.reader === "ai" && r.version === AI_READER_VERSION);
    const suggested = rows.filter((r) => r.reader === "app").flatMap((r) => (r.reading as AiReading).claims);
    const ai = answered || suggested.length ? { summary: (answered?.reading as AiReading | undefined)?.summary ?? "", claims: [...((answered?.reading as AiReading | undefined)?.claims ?? []), ...suggested] } : undefined;
    if (answered) aiRead.set(part.key, answered.deep ? "deep" : "quick");
    return {
      key: part.key, heading: part.heading, ...(part.number ? { number: part.number } : {}),
      reading: rules !== undefined ? unpackReading(rules) : readScene((await partText(ctx, document._id, part.hash)) ?? "", document.kind),
      // The same scene text can sit under another scene id, so the finding follows the scene that shows it.
      ...(ai ? { ai: { ...ai, claims: ai.claims.map((c) => ({ ...c, evidence: c.evidence.map((e) => ({ ...e, sceneKey: part.key })) })) } } : {}),
    };
  }));
  const headings = revision.parts.filter((p) => p.heading);
  const { numbers } = numberScenes(headings.map((p) => p.number));
  return { story: assembleStory(parts, new Map(headings.map((p, i) => [p.key, numbers[i]!]))), parts: revision.parts, aiRead };
}
