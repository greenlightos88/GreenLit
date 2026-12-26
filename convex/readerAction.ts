"use node";
import { v } from "convex/values";
import { askAnthropic } from "./anthropic";
import type { FunctionReturnType } from "convex/server";
import { internal } from "./_generated/api";
import { internalAction } from "./_generated/server";
import { addressOf, providerOf } from "./domain/inference/catalog";
import { askChat } from "./domain/inference/chat";
import type { Reply } from "./domain/inference/chat";
import { open, ownerOf, vaultKeys } from "./domain/inference/vault";
import { MAX_ANSWER_TOKENS, SYSTEM, answerJsonSchema } from "./domain/writing/extraction";
import { TIMEOUT_MS } from "./reader";

type Job = NonNullable<FunctionReturnType<typeof internal.reader.begin>>;
const ASK_IF_WANTED_MS = 5_000;

/** Sends one batch of scenes. The key is opened here and goes only to its own service. Nothing here is logged. */
export const run = internalAction({
  args: { runId: v.id("aiRuns") },
  handler: async (ctx, { runId }) => {
    const job = await ctx.runMutation(internal.reader.begin, { runId });
    if (!job) return;
    const stop = new AbortController();
    const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(TIMEOUT_MS[job.depth])]);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const watch = async (): Promise<void> => {
      if (signal.aborted) return;
      if (!(await ctx.runQuery(internal.reader.wanted, { runId, attempt: job.attempt }).catch(() => true))) stop.abort();
      else timer = setTimeout(() => void watch(), ASK_IF_WANTED_MS);
    };
    timer = setTimeout(() => void watch(), ASK_IF_WANTED_MS);
    let reply: Reply;
    try {
      reply = await send(job, signal);
    } catch {
      reply = { ok: false, failure: "service-problem", sent: true };
    } finally {
      clearTimeout(timer);
      // So a check already on its way does not start another.
      stop.abort();
    }
    await ctx.runMutation(internal.reader.finish, {
      runId, attempt: job.attempt,
      ...(reply.ok
        ? { answer: reply.answer, servedBy: reply.model, sent: true, usage: reply.usage }
        : { failure: reply.failure, sent: reply.sent, ...(reply.usage ? { usage: reply.usage } : {}), ...(reply.retryAfterMs ? { retryAfterMs: reply.retryAfterMs } : {}) }),
    });
  },
});

async function send(job: Job, signal: AbortSignal): Promise<Reply> {
  const ask = { model: job.model, system: SYSTEM, prompt: job.prompt, schema: answerJsonSchema(), maxTokens: MAX_ANSWER_TOKENS };
  const { AI_SERVER_URL, AI_SERVER_KEY, AI_SHARED_ACCOUNT, AI_SHARED_TOKEN } = process.env;
  if (job.provider === "server") return askChat({ baseUrl: AI_SERVER_URL!.replace(/\/+$/, ""), signal, ...(AI_SERVER_KEY ? { key: AI_SERVER_KEY } : {}) }, ask);
  const provider = providerOf(job.provider === "shared" ? "cloudflare" : job.provider)!;
  let key: string;
  if (job.provider === "shared") key = AI_SHARED_TOKEN!;
  else {
    try {
      key = await open(vaultKeys(process.env.KEY_VAULT_KEYS), ownerOf(job.userId, provider.id), job.key!);
    } catch {
      return { ok: false, failure: "key-lost", sent: false };
    }
  }
  if (provider.api === "anthropic") return askAnthropic(key, { ...ask, effort: job.depth === "deep" ? "medium" : "low" }, signal);
  const extra = { reasoning_effort: job.depth === "deep" ? "medium" : "low", ...(provider.id === "openai" ? { store: false } : {}) };
  return askChat({ baseUrl: addressOf(provider, job.provider === "shared" ? AI_SHARED_ACCOUNT : job.key?.account), key, signal, extra }, ask);
}
