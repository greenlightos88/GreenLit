/** Shared steps for AI services: which one a writer uses, and what it has cost. No public functions here. */
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { DEFAULT_LIMIT_MICROS, PROVIDERS, dayOf, modelOf, monthOf, providerOf } from "./domain/inference/catalog";
import type { Model, Usage } from "./domain/inference/catalog";

export type Depth = "quick" | "deep";
/**
 * Where a writer's scenes would go. "own" uses their key. "server" is a model
 * this deployment runs for itself. "shared" is a capped free amount this
 * deployment offers. The last two exist only when whoever runs it sets them up.
 */
export interface Destination {
  id: string;
  kind: "own" | "server" | "shared";
  name: string;
  dataNote: string;
  costNote?: string;
  models: Record<Depth, Model>;
}

const SHARED_DAY_MICROS = 80_000;
const SHARED_PERSON_MICROS = 10_000;
const amount = (setting: string | undefined, otherwise: number): number => (setting && /^\d+$/.test(setting) ? Number(setting) : otherwise);
export const sharedLimits = () => ({
  day: amount(process.env.AI_SHARED_DAY_MICROS, SHARED_DAY_MICROS), person: amount(process.env.AI_SHARED_PERSON_MICROS, SHARED_PERSON_MICROS),
});

export function serverDestinations(): Destination[] {
  const out: Destination[] = [];
  const { AI_SERVER_URL: url, AI_SERVER_MODEL: model, AI_SHARED_ACCOUNT: account, AI_SHARED_TOKEN: token } = process.env;
  if (url && model) {
    const own: Model = { id: model, name: model, input: 0, output: 0, cacheRead: 0 };
    out.push({
      id: "server", kind: "server", name: "This server’s own model", models: { quick: own, deep: own },
      dataNote: "The scenes go to a model that the people who run this server host themselves, not to an AI company.",
    });
  }
  if (account && token) {
    const provider = PROVIDERS.cloudflare;
    const chosen = modelOf("cloudflare", process.env.AI_SHARED_MODEL ?? provider.quick) ?? modelOf("cloudflare", provider.quick)!;
    out.push({
      id: "shared", kind: "shared", name: "Free daily amount", models: { quick: chosen, deep: chosen },
      dataNote: `Runs on Cloudflare. ${provider.dataNote}`,
      costNote: "Free, and limited each day for everyone together. When it is used up, readings wait until the next day. Nothing is charged.",
    });
  }
  return out;
}

export const settingsOf = (ctx: QueryCtx, userId: Id<"users">) => ctx.db.query("aiSettings").withIndex("by_user", (q) => q.eq("userId", userId)).unique();
export const keyOf = (ctx: QueryCtx, userId: Id<"users">, provider: string) =>
  ctx.db.query("aiKeys").withIndex("by_user_provider", (q) => q.eq("userId", userId).eq("provider", provider)).unique();

/** The service this writer chose, if it can be used now. */
export async function destinationOf(ctx: QueryCtx, userId: Id<"users">): Promise<Destination | null> {
  const settings = await settingsOf(ctx, userId);
  if (!settings?.provider) return null;
  const provider = providerOf(settings.provider);
  if (!provider) return serverDestinations().find((d) => d.id === settings.provider) ?? null;
  if (!(await keyOf(ctx, userId, provider.id))) return null;
  const model = (id: string | undefined, otherwise: string) => modelOf(provider.id, id ?? otherwise) ?? modelOf(provider.id, otherwise)!;
  return {
    id: provider.id, kind: "own", name: provider.name, dataNote: provider.dataNote, ...(provider.costNote ? { costNote: provider.costNote } : {}),
    models: { quick: model(settings.quickModel, provider.quick), deep: model(settings.deepModel, provider.deep) },
  };
}

export async function monthTotal(ctx: QueryCtx, userId: Id<"users">, at: number) {
  const rows = await ctx.db.query("aiUsage").withIndex("by_user_month", (q) => q.eq("userId", userId).eq("month", monthOf(at))).collect();
  return { rows, micros: rows.filter((r) => providerOf(r.provider)).reduce((n, r) => n + r.costMicros, 0) };
}
const sharedDay = (ctx: QueryCtx, day: string, userId?: Id<"users">) =>
  ctx.db.query("aiSharedDays").withIndex("by_day", (q) => q.eq("day", day).eq("userId", userId)).unique();

/** Whether `micros` more would still be inside the writer's limit, or inside what is left of the shared amount. */
export async function roomFor(ctx: QueryCtx, userId: Id<"users">, provider: string, micros: number, at: number): Promise<"yes" | "month" | "day"> {
  if (provider === "server") return "yes";
  if (provider === "shared") {
    const [limits, day] = [sharedLimits(), dayOf(at)];
    const [all, mine] = await Promise.all([sharedDay(ctx, day), sharedDay(ctx, day, userId)]);
    return (all?.costMicros ?? 0) + micros <= limits.day && (mine?.costMicros ?? 0) + micros <= limits.person ? "yes" : "day";
  }
  const limit = (await settingsOf(ctx, userId))?.limitMicros ?? DEFAULT_LIMIT_MICROS;
  return (await monthTotal(ctx, userId, at)).micros + micros <= limit ? "yes" : "month";
}

/**
 * Adds to what has been used. A run is counted at its highest possible cost
 * before it is sent and corrected afterwards, so two at once cannot slip past a
 * limit. `at` is when it was sent, so both land in the same month and day.
 */
export async function charge(
  ctx: MutationCtx, run: Pick<Doc<"aiRuns">, "byUserId" | "projectId"> & { provider: string },
  at: number, change: { micros: number; usage?: Usage; runs?: number; retries?: number },
) {
  const where = { userId: run.byUserId, month: monthOf(at), provider: run.provider, projectId: run.projectId };
  const row = await ctx.db.query("aiUsage")
    .withIndex("by_user_month", (q) => q.eq("userId", where.userId).eq("month", where.month).eq("provider", where.provider).eq("projectId", where.projectId)).unique();
  const next = {
    costMicros: Math.max(0, (row?.costMicros ?? 0) + change.micros), input: (row?.input ?? 0) + (change.usage?.input ?? 0), output: (row?.output ?? 0) + (change.usage?.output ?? 0),
    cacheRead: (row?.cacheRead ?? 0) + (change.usage?.cacheRead ?? 0), runs: (row?.runs ?? 0) + (change.runs ?? 0), retries: (row?.retries ?? 0) + (change.retries ?? 0),
  };
  if (row) await ctx.db.patch(row._id, next);
  else await ctx.db.insert("aiUsage", { ...where, ...next });
  if (run.provider !== "shared" || !change.micros) return;
  for (const userId of [undefined, run.byUserId]) {
    const day = await sharedDay(ctx, dayOf(at), userId);
    if (day) await ctx.db.patch(day._id, { costMicros: Math.max(0, day.costMicros + change.micros) });
    else await ctx.db.insert("aiSharedDays", { day: dayOf(at), ...(userId ? { userId } : {}), costMicros: change.micros });
  }
}
