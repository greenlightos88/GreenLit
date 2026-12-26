import { ConvexError, v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { internalMutation, internalQuery, mutation, query } from "./_generated/server";
import { destinationOf, keyOf, monthTotal, serverDestinations, settingsOf } from "./aiStore";
import { DEFAULT_LIMIT_MICROS, HIGHEST_LIMIT_MICROS, PROVIDERS, modelOf, monthOf, providerOf } from "./domain/inference/catalog";
import { currentVaultKey, vaultKeys } from "./domain/inference/vault";
import { ensureCurrentUser, requireAuthenticatedUser } from "./identity";
import { stopService } from "./reader";

/** A writer's own AI settings, keys, and use. Everything here is about the caller and nobody else. */
const canKeepKeys = () => {
  try {
    return currentVaultKey(vaultKeys(process.env.KEY_VAULT_KEYS)) !== undefined;
  } catch {
    return false;
  }
};

export const get = query({
  args: {},
  handler: async (ctx) => {
    const userId = (await requireAuthenticatedUser(ctx as never))._id as Id<"users">;
    const [settings, keys, month] = await Promise.all([
      settingsOf(ctx, userId), ctx.db.query("aiKeys").withIndex("by_user_provider", (q) => q.eq("userId", userId)).collect(), monthTotal(ctx, userId, Date.now()),
    ]);
    const projects = new Map<Id<"projects">, number>();
    for (const row of month.rows) projects.set(row.projectId, (projects.get(row.projectId) ?? 0) + (providerOf(row.provider) ? row.costMicros : 0));
    const sum = (field: "input" | "output" | "cacheRead" | "runs" | "retries") => month.rows.reduce((n, r) => n + r[field], 0);
    return {
      canKeepKeys: canKeepKeys(),
      services: Object.values(PROVIDERS).map((p) => {
        const key = keys.find((k) => k.provider === p.id);
        return {
          id: p.id, name: p.name, keyPage: p.keyPage, dataNote: p.dataNote, costNote: p.costNote ?? null, accountLabel: p.account?.label ?? null,
          models: p.models.map(({ id, name, input, output, dataNote }) => ({ id, name, input, output, dataNote: dataNote ?? null })), quick: p.quick, deep: p.deep,
          key: key ? { hint: key.hint, state: key.state, createdAt: key.createdAt, lastUsedAt: key.lastUsedAt ?? null } : null,
        };
      }),
      others: serverDestinations().map(({ id, name, dataNote, costNote, models }) => ({ id, name, dataNote, costNote: costNote ?? null, model: models.quick.name })),
      provider: settings?.provider ?? null, usable: (await destinationOf(ctx, userId)) !== null,
      quickModel: settings?.quickModel ?? null, deepModel: settings?.deepModel ?? null, limitMicros: settings?.limitMicros ?? DEFAULT_LIMIT_MICROS,
      month: {
        name: monthOf(Date.now()), micros: month.micros, runs: sum("runs"), retries: sum("retries"), input: sum("input"), output: sum("output"), cacheRead: sum("cacheRead"),
        projects: await Promise.all([...projects].map(async ([id, micros]) => ({ id, title: (await ctx.db.get(id))?.title ?? "Deleted project", micros }))),
      },
    };
  },
});

export const set = mutation({
  args: { provider: v.optional(v.union(v.string(), v.null())), quickModel: v.optional(v.string()), deepModel: v.optional(v.string()), limitMicros: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const userId = (await ensureCurrentUser(ctx as never))._id as Id<"users">;
    const row = await settingsOf(ctx, userId);
    const next = { provider: row?.provider, quickModel: row?.quickModel, deepModel: row?.deepModel, limitMicros: row?.limitMicros ?? DEFAULT_LIMIT_MICROS };
    if (args.provider !== undefined) {
      const id = args.provider ?? undefined;
      if (id !== undefined && !(providerOf(id) ? await keyOf(ctx, userId, id) : serverDestinations().some((d) => d.id === id))) throw new ConvexError("Add a key for that service first.");
      if (id !== next.provider) Object.assign(next, { provider: id, quickModel: undefined, deepModel: undefined });
    }
    for (const field of ["quickModel", "deepModel"] as const) {
      const id = args[field];
      if (id === undefined) continue;
      if (!next.provider || !modelOf(next.provider, id)) throw new ConvexError("Choose a model from the list.");
      next[field] = id;
    }
    if (args.limitMicros !== undefined) {
      if (!Number.isInteger(args.limitMicros) || args.limitMicros < 0 || args.limitMicros > HIGHEST_LIMIT_MICROS) throw new ConvexError("Choose a monthly limit from $0 to $200.");
      next.limitMicros = args.limitMicros;
    }
    if (row) await ctx.db.patch(row._id, next);
    else await ctx.db.insert("aiSettings", { userId, limitMicros: next.limitMicros, ...Object.fromEntries(Object.entries(next).filter(([, value]) => value !== undefined)) });
  },
});

/** Deletes the caller's key and stops whatever was using it. */
export const removeKey = mutation({
  args: { provider: v.string() },
  handler: async (ctx, { provider }) => {
    const userId = (await requireAuthenticatedUser(ctx as never))._id as Id<"users">;
    const key = await keyOf(ctx, userId, provider);
    if (key) await ctx.db.delete(key._id);
    const settings = await settingsOf(ctx, userId);
    if (settings?.provider === provider) await ctx.db.patch(settings._id, { provider: undefined, quickModel: undefined, deepModel: undefined });
    await stopService(ctx, userId, provider);
  },
});

export const keyOwner = internalMutation({
  args: {},
  handler: async (ctx) => (await ensureCurrentUser(ctx as never))._id as Id<"users">,
});
const sealed = { vaultKey: v.string(), iv: v.string(), sealed: v.string() };
export const storeKey = internalMutation({
  args: { userId: v.id("users"), provider: v.string(), account: v.optional(v.string()), ...sealed, hint: v.string(), state: v.union(v.literal("ok"), v.literal("unchecked")) },
  handler: async (ctx, args) => {
    const old = await keyOf(ctx, args.userId, args.provider);
    if (old) await ctx.db.delete(old._id);
    await ctx.db.insert("aiKeys", { ...args, createdAt: Date.now() });
    // The first key is the choice. Later ones wait to be chosen.
    const settings = await settingsOf(ctx, args.userId);
    if (!settings) await ctx.db.insert("aiSettings", { userId: args.userId, provider: args.provider, limitMicros: DEFAULT_LIMIT_MICROS });
    else if (!settings.provider) await ctx.db.patch(settings._id, { provider: args.provider });
  },
});

export const sealedKeys = internalQuery({
  args: { cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, { cursor }) => {
    const page = await ctx.db.query("aiKeys").paginate({ cursor, numItems: 100 });
    return { rows: page.page.map(({ _id, userId, provider, vaultKey, iv, sealed }) => ({ _id, userId, provider, vaultKey, iv, sealed })), next: page.isDone ? null : page.continueCursor };
  },
});
export const replaceSeal = internalMutation({
  args: { id: v.id("aiKeys"), was: v.string(), ...sealed },
  handler: async (ctx, { id, was, ...next }) => {
    // A key the writer changed meanwhile is already sealed with the new secret.
    if ((await ctx.db.get(id))?.sealed === was) await ctx.db.patch(id, next);
  },
});
