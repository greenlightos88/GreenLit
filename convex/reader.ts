import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, mutation, query } from "./_generated/server";
import type { QueryCtx } from "./_generated/server";
import { AI_MODEL, AI_READER_VERSION, BATCH_CHARS, MAX_BATCHES, acceptAnswer, batches, buildPrompt } from "./domain/writing/extraction";
import { buildMemory, contextFor } from "./domain/writing/memory";
import { liveFacts, toFactRow } from "./factStore";
import { loadStory, openDocument, openProject, partText } from "./writingStore";
import type { Document } from "./writingStore";

/**
 * Optional model reading. Three things must be true before any text leaves: the
 * deployment has a key, the creator has allowed it for this project, and the
 * creator asked for this reading. What comes back is a cache of suggestions for
 * the same review as everything else; nothing here writes a fact or the script.
 */
const configured = () => Boolean(process.env.ANTHROPIC_API_KEY);
/** A run older than this did not finish: its action was cut off. */
const LOST_AFTER_MS = 12 * 60_000;

async function consentFor(ctx: QueryCtx, projectId: Id<"projects">) {
  const latest = await ctx.db.query("aiConsents").withIndex("by_project", (q) => q.eq("projectId", projectId)).order("desc").first();
  return latest && latest.revokedAt === undefined && latest.model === AI_MODEL ? latest : null;
}

async function unread(ctx: QueryCtx, document: Document) {
  const { story, parts, aiRead } = await loadStory(ctx, document);
  const read = new Set(aiRead);
  const waiting = parts.filter((p) => p.heading && !read.has(p.key));
  const scenes = (await Promise.all(waiting.map(async (p) => ({ ...p, text: (await partText(ctx, document._id, p.hash)) ?? "" }))))
    // One scene longer than a whole request is left to the rules.
    .filter((s) => s.text.trim() && s.text.length <= BATCH_CHARS);
  return { story, scenes };
}

export const status = query({
  args: { documentId: v.id("writingDocuments") },
  handler: async (ctx, args) => {
    const { document } = await openDocument(ctx, args.documentId);
    const consent = await consentFor(ctx, document.projectId);
    const { scenes } = await unread(ctx, document);
    const runs = await ctx.db.query("aiRuns").withIndex("by_document", (q) => q.eq("documentId", document._id)).order("desc").take(20);
    const planned = batches(scenes).slice(0, MAX_BATCHES).flat();
    return {
      configured: configured(), model: AI_MODEL, allowedAt: consent?.grantedAt ?? null,
      waiting: scenes.length, next: { scenes: planned.length, characters: planned.reduce((n, s) => n + s.text.length, 0) },
      runs: runs.map((r) => ({
        _id: r._id, status: r.status, error: r.error ?? null, revision: r.revision, model: r.servedBy ?? r.model, scenes: r.scenes.map((s) => s.heading),
        context: r.context, sentChars: r.sentChars, found: r.found ?? 0, dropped: r.dropped ?? 0,
        inputTokens: r.inputTokens ?? null, outputTokens: r.outputTokens ?? null, createdAt: r.createdAt,
      })),
    };
  },
});

export const setConsent = mutation({
  args: { projectId: v.id("projects"), allowed: v.boolean() },
  handler: async (ctx, { projectId, allowed }) => {
    const { userId } = await openProject(ctx, projectId);
    const current = await consentFor(ctx, projectId);
    if (allowed && !current) await ctx.db.insert("aiConsents", { projectId, byUserId: userId, model: AI_MODEL, grantedAt: Date.now() });
    if (!allowed && current) await ctx.db.patch(current._id, { revokedAt: Date.now() });
  },
});

export const request = mutation({
  // `requestKey` is made once per press, so a repeated call cannot send the script twice.
  args: { documentId: v.id("writingDocuments"), requestKey: v.string() },
  handler: async (ctx, args) => {
    const { document, userId } = await openDocument(ctx, args.documentId);
    const known = await ctx.db.query("aiRuns").withIndex("by_request", (q) => q.eq("documentId", document._id).eq("requestKey", args.requestKey)).first();
    if (known) return { runs: 0 };
    if (!configured()) throw new Error("AI reading is not set up on this server.");
    if (!(await consentFor(ctx, document.projectId))) throw new Error("Allow AI reading for this project first.");
    const now = Date.now();
    const recent = await ctx.db.query("aiRuns").withIndex("by_document", (q) => q.eq("documentId", document._id).gt("createdAt", now - LOST_AFTER_MS)).collect();
    if (recent.some((r) => r.status === "queued" || r.status === "running")) throw new Error("A reading is already under way.");

    const { story, scenes } = await unread(ctx, document);
    const facts = (await liveFacts(ctx, document.projectId)).map(toFactRow);
    const decided = await ctx.db.query("candidates").withIndex("by_project_claim", (q) => q.eq("projectId", document.projectId).gt("claimKey", "")).collect();
    // Dismissed ideas are included even when the current reading no longer shows them.
    const dismissed = decided.filter((c) => c.status === "rejected").map((c) => ({
      state: "rejected" as const,
      claim: {
        key: c.claimKey!, type: c.candidateType as never, title: String(c.proposedObject?.name ?? "Premise"), signature: "", fields: c.proposedObject,
        explanation: "", evidence: c.evidence, origin: c.origin, confidence: 0, uncertainty: [], reader: "",
      },
    }));
    const memory = buildMemory({ story, revision: document.currentRevision, facts, claims: dismissed });
    const groups = batches(scenes).slice(0, MAX_BATCHES);
    for (const group of groups) {
      const context = contextFor(memory, story, group.map((s) => s.key));
      const sent = group.map((s) => ({ key: s.key, heading: s.heading, text: s.text }));
      const prompt = buildPrompt(sent, context);
      const runId = await ctx.db.insert("aiRuns", {
        projectId: document.projectId, documentId: document._id, revision: document.currentRevision, requestKey: args.requestKey,
        model: AI_MODEL, readerVersion: AI_READER_VERSION, scenes: group.map(({ key, hash, heading }) => ({ key, hash, heading })),
        context: context.map((m) => m.id), sentChars: prompt.length, status: "queued", byUserId: userId, createdAt: now,
      });
      await ctx.scheduler.runAfter(0, internal.readerAction.run, { runId, prompt });
    }
    return { runs: groups.length };
  },
});

/** Takes a queued run exactly once, and checks consent again at the last moment. */
export const begin = internalMutation({
  args: { runId: v.id("aiRuns") },
  handler: async (ctx, { runId }) => {
    const run = await ctx.db.get(runId);
    if (run?.status !== "queued") return false;
    if (!(await consentFor(ctx, run.projectId))) {
      await ctx.db.patch(runId, { status: "failed", error: "AI reading was turned off before this was sent.", finishedAt: Date.now() });
      return false;
    }
    await ctx.db.patch(runId, { status: "running", startedAt: Date.now() });
    return true;
  },
});

export const finish = internalMutation({
  args: {
    runId: v.id("aiRuns"),
    answer: v.optional(v.any()),
    error: v.optional(v.string()),
    servedBy: v.optional(v.string()),
    inputTokens: v.optional(v.number()),
    outputTokens: v.optional(v.number()),
  },
  handler: async (ctx, { runId, answer, error, ...usage }) => {
    const run = await ctx.db.get(runId);
    if (run?.status !== "running") return;
    const done = (patch: Partial<Doc<"aiRuns">>) => ctx.db.patch(runId, { ...usage, ...patch, finishedAt: Date.now() });
    if (error !== undefined) {
      await done({ status: "failed", error });
      return;
    }
    const sent = await Promise.all(run.scenes.map(async (s) => ({ ...s, text: (await partText(ctx, run.documentId, s.hash)) ?? "" })));
    let accepted: ReturnType<typeof acceptAnswer>;
    try {
      accepted = acceptAnswer(answer, sent, usage.servedBy ?? run.model);
    } catch {
      await done({ status: "failed", error: "The answer was not in the expected form, so none of it was used." });
      return;
    }
    for (const scene of sent) {
      const reading = accepted.readings.get(scene.key);
      // Stored against the exact text that was read. If the scene has changed since, this is simply never shown.
      if (!reading || !scene.text) continue;
      const known = await ctx.db.query("sceneReadings").withIndex("by_hash", (q) => q.eq("documentId", run.documentId).eq("hash", scene.hash)).collect();
      for (const old of known) if (old.reader === "ai") await ctx.db.delete(old._id);
      await ctx.db.insert("sceneReadings", {
        documentId: run.documentId, hash: scene.hash, reader: "ai", version: run.readerVersion, reading, runId, createdAt: Date.now(),
      });
    }
    await done({ status: "done", found: accepted.found, dropped: accepted.dropped });
  },
});
