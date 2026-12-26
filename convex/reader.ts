import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, internalQuery, mutation, query } from "./_generated/server";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { charge, destinationOf, keyOf, roomFor } from "./aiStore";
import type { Depth, Destination } from "./aiStore";
import { costOf, modelOf, mostItCanCost, nextDay, providerOf } from "./domain/inference/catalog";
import type { Model, Usage } from "./domain/inference/catalog";
import { EXPLAIN, PASSES } from "./domain/inference/chat";
import type { Failure } from "./domain/inference/chat";
import {
  AI_READER_VERSION, BATCH_CHARS, DEVICE_BATCH_CHARS, DEVICE_CONTEXT_CHARS, MAX_ANSWER_TOKENS, MAX_BATCHES, SYSTEM, acceptAnswer, answerJsonSchema, batches, buildPrompt,
} from "./domain/writing/extraction";
import { buildMemory, contextFor } from "./domain/writing/memory";
import { checkFact, claimsByKey } from "./domain/writing/review";
import { liveFacts, provenanceOf, toFactRow } from "./factStore";
import { loadStory, makeRevision, openDocument, openProject, partText, revisionOf } from "./writingStore";
import type { Document } from "./writingStore";

/**
 * Optional reading by a model. Before any scene leaves, the writer must have
 * chosen a service, allowed it for this project, and asked for a reading (or
 * allowed automatic ones). What comes back is a cache of suggestions for the
 * same review as everything else. Nothing here writes a fact or the script.
 *
 * A run waits in line, is counted against the writer's limit, is sent once, and
 * is settled at its real cost. Script text is put together when it is sent and is
 * never stored with the run or in a scheduled job.
 */
type Run = Doc<"aiRuns">;
const depth = v.union(v.literal("quick"), v.literal("deep"));
const documentId = v.id("writingDocuments");

export const TIMEOUT_MS: Record<Depth, number> = { quick: 3 * 60_000, deep: 8 * 60_000 };
/** Past this a run's action must have been cut off. */
const LOST_AFTER_MS = 10 * 60_000;
const DEVICE_LOST_AFTER_MS = 60 * 60_000;
const MAX_ATTEMPTS = 3;
const RETRY_MS = 20_000;
/**
 * Runs at once on this server, for everyone. Others wait. One writer has one at a
 * time. Convex's free plan runs 8 scheduled jobs at once, and reading the script
 * after a save needs some of them.
 */
const atOnce = () => Math.max(1, Number(process.env.AI_MAX_RUNNING) || 4);
/** An automatic reading waits this long after the last change. */
const SETTLED_MS = 3 * 60_000;

async function consentFor(ctx: QueryCtx, projectId: Id<"projects">, provider: string | undefined) {
  const latest = await ctx.db.query("aiConsents").withIndex("by_project", (q) => q.eq("projectId", projectId)).order("desc").first();
  return latest && latest.revokedAt === undefined && provider !== undefined && latest.provider === provider ? latest : null;
}

/** Scenes with no answer yet at this depth. Knows their sizes without fetching their text. */
async function unread(ctx: QueryCtx, document: Document, wanted: Depth, limit = BATCH_CHARS) {
  const { story, parts, aiRead } = await loadStory(ctx, document);
  const seen = (key: string) => aiRead.get(key) === "deep" || (wanted === "quick" && aiRead.has(key));
  const scenes = parts.filter((p) => p.heading && !seen(p.key)).map((p) => ({ ...p, size: p.size ?? 1_500 }))
    // One scene longer than a whole request is left to the rules.
    .filter((p) => p.size <= limit);
  return { story, scenes };
}

/** What a reading would send, and where. */
export const plan = query({
  args: { documentId, depth },
  handler: async (ctx, args) => {
    const { document, userId } = await openDocument(ctx, args.documentId);
    const destination = await destinationOf(ctx, userId);
    const consent = await consentFor(ctx, document.projectId, destination?.id);
    const { scenes } = await unread(ctx, document, args.depth);
    const groups = batches(scenes).slice(0, MAX_BATCHES);
    const next = groups.flat();
    const model = destination?.models[args.depth];
    // The instructions and memory add about 8,000 characters to each request. A scene's answer runs to some 300 tokens.
    const expected = model ? groups.reduce((n, g) => n + costOf(model, { input: (g.reduce((c, s) => c + s.size, 0) + 8_000) / 3.6, output: g.length * 300 + 400, cacheRead: 0 }), 0) : 0;
    return {
      service: destination && model ? { id: destination.id, kind: destination.kind, name: destination.name, model: model.name, dataNote: model.dataNote ?? destination.dataNote, costNote: destination.costNote ?? null } : null,
      allowedAt: consent?.grantedAt ?? null, automatic: consent?.automatic ?? false,
      waiting: scenes.length, next: { scenes: next.length, characters: next.reduce((n, s) => n + s.size, 0), micros: expected },
    };
  },
});

export const runs = query({
  args: { documentId },
  handler: async (ctx, args) => {
    const { document } = await openDocument(ctx, args.documentId);
    const rows = await ctx.db.query("aiRuns").withIndex("by_document", (q) => q.eq("documentId", document._id)).order("desc").take(20);
    return rows.map((r) => ({
      _id: r._id, status: r.status, error: r.error ?? null, notBefore: r.notBefore ?? null, revision: r.revision, model: r.servedBy ?? r.model, provider: r.provider ?? null,
      depth: r.depth ?? "quick", automatic: r.automatic ?? false, scenes: r.scenes.map((s) => s.heading), context: r.context, sentChars: r.sentChars, found: r.found ?? 0,
      dropped: r.dropped ?? 0, attempts: r.attempts ?? 0, inputTokens: r.inputTokens ?? null, outputTokens: r.outputTokens ?? null,
      costMicros: r.costMicros ?? null, costIsGuess: r.costIsGuess ?? false, createdAt: r.createdAt,
    }));
  },
});

export const setConsent = mutation({
  // `provider` is what the writer was shown. If the choice changed since, they are asked again.
  args: { projectId: v.id("projects"), allowed: v.boolean(), provider: v.optional(v.string()), automatic: v.optional(v.boolean()) },
  handler: async (ctx, { projectId, allowed, provider, automatic }) => {
    const { userId } = await openProject(ctx, projectId);
    const latest = await ctx.db.query("aiConsents").withIndex("by_project", (q) => q.eq("projectId", projectId)).order("desc").first();
    const current = latest?.revokedAt === undefined ? latest : null;
    if (!allowed) {
      if (current) await ctx.db.patch(current._id, { revokedAt: Date.now() });
      const documents = await ctx.db.query("writingDocuments").withIndex("by_project", (q) => q.eq("projectId", projectId)).collect();
      for (const document of documents) await stopRuns(ctx, await activeRuns(ctx, document._id), "AI reading was turned off.");
      return;
    }
    const destination = await destinationOf(ctx, userId);
    if (!destination || destination.id !== provider) throw new ConvexError("Your AI service changed. Look at it again before you allow it.");
    if (current?.provider === provider) {
      if (automatic !== undefined) await ctx.db.patch(current._id, { automatic });
      return;
    }
    if (current) await ctx.db.patch(current._id, { revokedAt: Date.now() });
    await ctx.db.insert("aiConsents", { projectId, byUserId: userId, provider, automatic: automatic ?? false, grantedAt: Date.now() });
  },
});

const active = (r: Run) => r.status === "queued" || r.status === "running";
const activeRuns = async (ctx: QueryCtx, document: Id<"writingDocuments">) =>
  (await ctx.db.query("aiRuns").withIndex("by_document", (q) => q.eq("documentId", document)).order("desc").take(40)).filter(active);

/** Puts the unread scenes in line. Returns how many requests that makes. */
async function enqueue(ctx: MutationCtx, document: Document, userId: Id<"users">, destination: Destination, input: { requestKey: string; depth: Depth; automatic?: boolean }) {
  const { scenes } = await unread(ctx, document, input.depth);
  const groups = batches(scenes).slice(0, MAX_BATCHES);
  for (const group of groups) {
    await ctx.db.insert("aiRuns", {
      projectId: document.projectId, documentId: document._id, revision: document.currentRevision, requestKey: input.requestKey,
      provider: destination.id, model: destination.models[input.depth].id, depth: input.depth, ...(input.automatic ? { automatic: true } : {}),
      readerVersion: AI_READER_VERSION, scenes: group.map(({ key, hash, heading }) => ({ key, hash, heading })),
      context: [], sentChars: 0, status: "queued", byUserId: userId, createdAt: Date.now(),
    });
  }
  await sendNext(ctx, userId);
  return groups.length;
}

export const request = mutation({
  // `requestKey` is made once per press, so a repeated call cannot send the script twice.
  args: { documentId, requestKey: v.string(), depth },
  handler: async (ctx, args) => {
    const { document, userId } = await openDocument(ctx, args.documentId);
    const known = await ctx.db.query("aiRuns").withIndex("by_request", (q) => q.eq("documentId", document._id).eq("requestKey", args.requestKey)).first();
    if (known) return { runs: 0 };
    const destination = await destinationOf(ctx, userId);
    if (!destination) throw new ConvexError("Choose an AI service in Settings first.");
    if (!(await consentFor(ctx, document.projectId, destination.id))) throw new ConvexError("Allow AI reading for this project first.");
    if ((await activeRuns(ctx, document._id)).length) throw new ConvexError("A reading is already under way.");
    await makeRevision(ctx, document._id, { reason: "auto", userId });
    return { runs: await enqueue(ctx, (await ctx.db.get(document._id))!, userId, destination, args) };
  },
});

/** Reads new scenes once writing has stopped for a while, if the writer allowed that for this project. */
export const readSettled = internalMutation({
  args: { documentId, revision: v.number() },
  handler: async (ctx, args) => {
    const document = await ctx.db.get(args.documentId);
    // Writing went on, and that change has its own check on the way.
    if (!document || document.deletedAt || document.currentRevision !== args.revision) return;
    const project = await ctx.db.get(document.projectId);
    if (!project?.ownerUserId) return;
    const destination = await destinationOf(ctx, project.ownerUserId);
    if (!destination || !(await consentFor(ctx, document.projectId, destination.id))?.automatic) return;
    if ((await activeRuns(ctx, document._id)).length) return;
    await enqueue(ctx, document, project.ownerUserId, destination, { requestKey: `auto-${args.revision}`, depth: "quick", automatic: true });
  },
});
/** Called after a scheduled reading of the script made a new revision. */
export async function planSettledReading(ctx: MutationCtx, id: Id<"writingDocuments">) {
  const document = (await ctx.db.get(id))!;
  const consent = await ctx.db.query("aiConsents").withIndex("by_project", (q) => q.eq("projectId", document.projectId)).order("desc").first();
  if (consent?.automatic && consent.revokedAt === undefined) await ctx.scheduler.runAfter(SETTLED_MS, internal.reader.readSettled, { documentId: id, revision: document.currentRevision });
}

/** Starts the writer's next run, unless one is already out. */
async function sendNext(ctx: MutationCtx, userId: Id<"users">) {
  const running = await ctx.db.query("aiRuns").withIndex("by_user_status", (q) => q.eq("byUserId", userId).eq("status", "running")).collect();
  if (running.some((r) => r.provider !== "device")) return;
  const queued = await ctx.db.query("aiRuns").withIndex("by_user_status", (q) => q.eq("byUserId", userId).eq("status", "queued")).take(50);
  const next = queued.sort((a, b) => (a.notBefore ?? 0) - (b.notBefore ?? 0) || a.createdAt - b.createdAt)[0];
  if (next) await ctx.scheduler.runAfter(Math.max(0, (next.notBefore ?? 0) - Date.now()), internal.readerAction.run, { runId: next._id });
}

/** Ends runs that are no longer wanted. One already sent is settled when its action hears of this. */
async function stopRuns(ctx: MutationCtx, rows: Run[], error: string) {
  const people = new Set<Id<"users">>();
  for (const run of rows) {
    await ctx.db.patch(run._id, { status: "cancelled", error, finishedAt: Date.now() });
    people.add(run.byUserId);
  }
  for (const person of people) await sendNext(ctx, person);
}
export const cancel = mutation({
  args: { documentId },
  handler: async (ctx, args) => {
    const { document } = await openDocument(ctx, args.documentId);
    await stopRuns(ctx, await activeRuns(ctx, document._id), "You stopped this reading.");
  },
});
/** Stops everything a writer has with one service, when its key is removed. */
export async function stopService(ctx: MutationCtx, userId: Id<"users">, provider: string) {
  const rows = await Promise.all((["queued", "running"] as const).map((s) => ctx.db.query("aiRuns").withIndex("by_user_status", (q) => q.eq("byUserId", userId).eq("status", s)).collect()));
  await stopRuns(ctx, rows.flat().filter((r) => r.provider === provider), "The key for this service was removed.");
}

/** The question for some scenes, with the approved facts, dismissed ideas, and nearby scenes that matter to them. */
async function question(ctx: QueryCtx, document: Document, scenes: Run["scenes"], maxContext?: number) {
  const { story } = await loadStory(ctx, document);
  const facts = await liveFacts(ctx, document.projectId);
  const rows = facts.map(toFactRow);
  const claims = claimsByKey(story.claims);
  const notes = new Map(rows.flatMap((row, i) => {
    const check = checkFact(row, (id) => (id === document._id ? claims : undefined), () => true, provenanceOf(facts[i]!).kept);
    if (check.status !== "differs") return [];
    const now = check.differences.map((d) => `${d.field}: ${d.script || "nothing"}`).join("; ");
    return [[row.objectKey, `${check.kept ? "The creator knows the script differs and keeps this fact" : "Not settled: the script now says otherwise"} (${now}).`]];
  }));
  const decided = await ctx.db.query("candidates").withIndex("by_project_claim", (q) => q.eq("projectId", document.projectId).gt("claimKey", "")).collect();
  // Dismissed ideas are included even when the current reading no longer shows them.
  const dismissed = decided.filter((c) => c.status === "rejected").map((c) => ({
    state: "rejected" as const,
    claim: {
      key: c.claimKey!, type: c.candidateType as never, title: String(c.proposedObject?.name ?? "Premise"), signature: "", fields: c.proposedObject,
      explanation: "", evidence: c.evidence, origin: c.origin, confidence: 0, uncertainty: [], reader: "",
    },
  }));
  const memory = buildMemory({ story, revision: document.currentRevision, facts: rows, claims: dismissed, notes });
  const context = contextFor(memory, story, scenes.map((s) => s.key), maxContext);
  const texts = await Promise.all(scenes.map(async (s) => ({ key: s.key, heading: s.heading, text: (await partText(ctx, document._id, s.hash)) ?? "" })));
  return { prompt: buildPrompt(texts.filter((s) => s.text), context), context: context.map((m) => m.id) };
}

const modelFor = (destination: Destination, run: Run): Model | undefined => modelOf(destination.id, run.model) ?? Object.values(destination.models).find((m) => m.id === run.model);

/**
 * Takes a queued run exactly once. Everything that could have changed since it
 * was asked for is checked again here, at the last moment before sending.
 */
export const begin = internalMutation({
  args: { runId: v.id("aiRuns") },
  handler: async (ctx, { runId }) => {
    const run = await ctx.db.get(runId);
    const now = Date.now();
    if (run?.status !== "queued" || (run.notBefore ?? 0) > now + 1_000) return null;
    const mine = await ctx.db.query("aiRuns").withIndex("by_user_status", (q) => q.eq("byUserId", run.byUserId).eq("status", "running")).collect();
    if (mine.some((r) => r.provider !== "device")) return null;
    const end = async (status: "failed" | "stale" | "cancelled", error: string) => {
      await ctx.db.patch(runId, { status, error, finishedAt: now });
      await sendNext(ctx, run.byUserId);
      return null;
    };
    const wait = async (until: number, error: string) => {
      await ctx.db.patch(runId, { notBefore: until, error });
      await sendNext(ctx, run.byUserId);
      return null;
    };
    const document = await ctx.db.get(run.documentId);
    if (!document || document.deletedAt) return end("stale", "The script was deleted before this was sent.");
    const destination = await destinationOf(ctx, run.byUserId);
    if (!destination || destination.id !== run.provider) return end("cancelled", "You changed the AI service before this was sent.");
    if (!(await consentFor(ctx, run.projectId, destination.id))) return end("cancelled", "AI reading was turned off before this was sent.");
    // Scenes that changed since are left for the next reading.
    const current = new Map((await revisionOf(ctx, document._id, document.currentRevision))?.parts.map((p) => [p.key, p.hash]));
    const scenes = run.scenes.filter((s) => current.get(s.key) === s.hash);
    if (!scenes.length) return end("stale", "These scenes changed before they were sent.");
    if ((await ctx.db.query("aiRuns").withIndex("by_status", (q) => q.eq("status", "running")).take(atOnce())).length >= atOnce()) {
      return wait(now + 10_000 + Math.floor(Math.random() * 5_000), "Waiting for a free place.");
    }

    const model = modelFor(destination, run);
    if (!model) return end("cancelled", "You changed the AI service before this was sent.");
    const { prompt, context } = await question(ctx, document, scenes);
    const most = mostItCanCost(model, SYSTEM.length + prompt.length, MAX_ANSWER_TOKENS);
    const room = await roomFor(ctx, run.byUserId, destination.id, most, now);
    if (room === "month") return end("failed", "This could go over your monthly limit, so it was not sent. You can raise the limit in Settings.");
    if (room === "day") return wait(nextDay(now), "The free amount for today is used up. This continues after midnight UTC, or you can stop it.");

    const attempt = (run.attempts ?? 0) + 1;
    await charge(ctx, { ...run, provider: destination.id }, now, { micros: most, runs: attempt === 1 ? 1 : 0, retries: attempt === 1 ? 0 : 1 });
    await ctx.db.patch(runId, {
      status: "running", startedAt: now, attempts: attempt, scenes, context, sentChars: SYSTEM.length + prompt.length, reservedMicros: most, error: undefined, notBefore: undefined,
    });
    await ctx.scheduler.runAfter(LOST_AFTER_MS, internal.reader.expire, { runId, attempt });
    const key = destination.kind === "own" ? await keyOf(ctx, run.byUserId, destination.id) : null;
    return {
      attempt, prompt, provider: destination.id, model: model.id, depth: run.depth ?? ("quick" as const), userId: run.byUserId,
      key: key ? { vaultKey: key.vaultKey, iv: key.iv, sealed: key.sealed, ...(key.account ? { account: key.account } : {}) } : null,
    };
  },
});

/** Asked while a model is answering, so a reading the writer stops is broken off. */
export const wanted = internalQuery({
  args: { runId: v.id("aiRuns"), attempt: v.number() },
  handler: async (ctx, { runId, attempt }) => {
    const run = await ctx.db.get(runId);
    return run?.status === "running" && run.attempts === attempt;
  },
});

const usage = v.object({ input: v.number(), output: v.number(), cacheRead: v.number() });

/** Replaces what was set aside with what it cost. Without the service's own count, the most it could be stands. */
async function settle(ctx: MutationCtx, run: Run, used: Usage | undefined, sent: boolean, servedBy?: string) {
  const provider = run.provider!;
  const most = run.reservedMicros ?? 0;
  const model = modelOf(provider === "shared" ? "cloudflare" : provider, servedBy ?? run.model) ?? modelOf(provider === "shared" ? "cloudflare" : provider, run.model);
  const cost = used && model ? costOf(model, used) : used || !sent ? 0 : most;
  await charge(ctx, { ...run, provider }, run.startedAt!, { micros: cost - most, ...(used ? { usage: used } : {}) });
  return {
    costMicros: (run.costMicros ?? 0) + cost, reservedMicros: undefined, ...(!used && sent && most ? { costIsGuess: true } : {}),
    ...(used ? { inputTokens: (run.inputTokens ?? 0) + used.input, outputTokens: (run.outputTokens ?? 0) + used.output, cacheReadTokens: (run.cacheReadTokens ?? 0) + used.cacheRead } : {}),
    ...(servedBy ? { servedBy } : {}),
  };
}

/** Checks an answer and keeps what passes, against the exact text that was read. */
async function keepAnswer(ctx: MutationCtx, run: Run, answer: unknown, servedBy: string) {
  const sent = await Promise.all(run.scenes.map(async (s) => ({ ...s, text: (await partText(ctx, run.documentId, s.hash)) ?? "" })));
  let accepted: ReturnType<typeof acceptAnswer>;
  try {
    accepted = acceptAnswer(answer, sent, servedBy);
  } catch {
    return null;
  }
  for (const scene of sent) {
    const reading = accepted.readings.get(scene.key);
    // If the scene has changed since, this is simply never shown.
    if (!reading || !scene.text) continue;
    const known = await ctx.db.query("sceneReadings").withIndex("by_hash", (q) => q.eq("documentId", run.documentId).eq("hash", scene.hash)).collect();
    for (const old of known) if (old.reader === "ai") await ctx.db.delete(old._id);
    await ctx.db.insert("sceneReadings", {
      documentId: run.documentId, hash: scene.hash, reader: "ai", version: run.readerVersion, reading, runId: run._id, ...(run.depth === "deep" ? { deep: true } : {}), createdAt: Date.now(),
    });
  }
  return { found: accepted.found, dropped: accepted.dropped };
}

export const finish = internalMutation({
  args: {
    runId: v.id("aiRuns"), attempt: v.number(), answer: v.optional(v.any()), failure: v.optional(v.string()),
    // False only when it is certain that the service did no work.
    sent: v.boolean(), servedBy: v.optional(v.string()), usage: v.optional(usage), retryAfterMs: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.runId);
    if (!run || run.attempts !== args.attempt || run.reservedMicros === undefined) return;
    const now = Date.now();
    const costs = await settle(ctx, run, args.usage, args.sent, args.servedBy);
    const done = async (patch: Partial<Run>) => {
      await ctx.db.patch(run._id, { ...costs, ...patch, finishedAt: now });
      await sendNext(ctx, run.byUserId);
    };
    // Stopped or given up on meanwhile. The cost still counts, the answer does not.
    if (run.status !== "running") {
      await ctx.db.patch(run._id, costs);
      return;
    }
    const failure = args.failure as Failure | undefined;
    const key = providerOf(run.provider!) ? await keyOf(ctx, run.byUserId, run.provider!) : null;
    if (key) await ctx.db.patch(key._id, failure === "key-refused" ? { state: "refused" } : failure ? {} : { state: "ok", lastUsedAt: now });
    if (failure === "daily-limit" || (failure && PASSES.includes(failure) && args.attempt < MAX_ATTEMPTS)) {
      const until = failure === "daily-limit" ? nextDay(now) : now + Math.max(args.retryAfterMs ?? 0, RETRY_MS * 3 ** (args.attempt - 1) * (0.8 + Math.random() * 0.4));
      const why = failure === "daily-limit" ? "The free amount for today is used up. This continues after midnight UTC, or you can stop it." : `${EXPLAIN[failure].split(". ")[0]!.replace(/\.$/, "")}. Trying again soon.`;
      await ctx.db.patch(run._id, { ...costs, status: "queued", notBefore: until, error: why, ...(failure === "daily-limit" ? { attempts: args.attempt - 1 } : {}) });
      await sendNext(ctx, run.byUserId);
      return;
    }
    if (failure) {
      await done({ status: "failed", error: EXPLAIN[failure] ?? EXPLAIN["service-problem"] });
      return;
    }
    const kept = await keepAnswer(ctx, run, args.answer, args.servedBy ?? run.model);
    await done(kept ? { status: "done", ...kept } : { status: "failed", error: EXPLAIN["bad-form"] });
  },
});

/** The action was cut off: a restart, or a crash. It may have been charged, so it is not sent again by itself. */
export const expire = internalMutation({
  args: { runId: v.id("aiRuns"), attempt: v.number() },
  handler: async (ctx, { runId, attempt }) => {
    const run = await ctx.db.get(runId);
    if (!run || run.attempts !== attempt || run.reservedMicros === undefined) return;
    const costs = await settle(ctx, run, undefined, true);
    if (run.status !== "running") {
      await ctx.db.patch(runId, costs);
      return;
    }
    await ctx.db.patch(runId, { ...costs, status: "failed", error: "The reading was cut off. Ask again to repeat it.", finishedAt: Date.now() });
    await sendNext(ctx, run.byUserId);
  },
});

// --- A model on the writer's own computer ----------------------------------
// The page asks for a question, puts it to the model itself, and hands back the
// answer, which passes the same checks. Nothing goes to any service, so there is
// no permission to give and nothing to pay.

export const prepare = mutation({
  args: { documentId, model: v.string() },
  handler: async (ctx, args) => {
    const opened = await openDocument(ctx, args.documentId);
    const { userId } = opened;
    const others = await activeRuns(ctx, opened.document._id);
    if (others.some((r) => r.provider !== "device")) throw new ConvexError("A reading is already under way.");
    // Left by a page that was closed.
    for (const run of others) await ctx.db.patch(run._id, { status: "cancelled", error: "The page was closed before this was finished.", finishedAt: Date.now() });
    await makeRevision(ctx, opened.document._id, { reason: "auto", userId });
    const document = (await ctx.db.get(opened.document._id))!;
    const { scenes: waiting } = await unread(ctx, document, "quick", BATCH_CHARS);
    const group = batches(waiting, DEVICE_BATCH_CHARS)[0];
    if (!group) return null;
    const scenes = group.map(({ key, hash, heading }) => ({ key, hash, heading }));
    const { prompt, context } = await question(ctx, document, scenes, DEVICE_CONTEXT_CHARS);
    const runId = await ctx.db.insert("aiRuns", {
      projectId: document.projectId, documentId: document._id, revision: document.currentRevision, requestKey: crypto.randomUUID(), provider: "device", model: args.model.slice(0, 80),
      depth: "quick", readerVersion: AI_READER_VERSION, scenes, context, sentChars: SYSTEM.length + prompt.length, status: "running", attempts: 1,
      byUserId: userId, createdAt: Date.now(), startedAt: Date.now(),
    });
    await ctx.scheduler.runAfter(DEVICE_LOST_AFTER_MS, internal.reader.expireDevice, { runId });
    return { runId, system: SYSTEM, schema: answerJsonSchema(), prompt, scenes: scenes.length, left: waiting.length - scenes.length };
  },
});
export const submit = mutation({
  args: { runId: v.id("aiRuns"), answer: v.optional(v.any()), failure: v.optional(v.string()), usage: v.optional(usage) },
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.runId);
    if (!run) throw new ConvexError("Forbidden.");
    await openDocument(ctx, run.documentId);
    if (run.provider !== "device") throw new ConvexError("Forbidden.");
    if (run.status !== "running") return false;
    if (JSON.stringify(args.answer ?? null).length > 200_000) throw new ConvexError("The answer was too long.");
    const kept = args.failure ? null : await keepAnswer(ctx, run, args.answer, run.model);
    const why = args.failure === "too-long" ? "The model ran out of room before it finished. Give it a context length of 16,384 or more in the program that runs it."
      : args.failure && Object.hasOwn(EXPLAIN, args.failure) ? EXPLAIN[args.failure as Failure] : EXPLAIN["bad-form"];
    await ctx.db.patch(run._id, {
      ...(kept ? { status: "done" as const, ...kept } : { status: "failed" as const, error: why }), finishedAt: Date.now(), costMicros: 0,
      ...(args.usage ? { inputTokens: args.usage.input, outputTokens: args.usage.output } : {}),
    });
    return kept !== null;
  },
});
export const expireDevice = internalMutation({
  args: { runId: v.id("aiRuns") },
  handler: async (ctx, { runId }) => {
    if ((await ctx.db.get(runId))?.status === "running") await ctx.db.patch(runId, { status: "cancelled", error: "The page was closed before this was finished.", finishedAt: Date.now() });
  },
});
