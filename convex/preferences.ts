import { ConvexError, v } from "convex/values";
import { mutation, query } from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import { requireAuthenticatedUser } from "./identity";

const value = v.union(v.string(), v.number(), v.boolean());

export const get = query({
  args: {},
  handler: async (ctx) => {
    const user = await requireAuthenticatedUser(ctx as never);
    const row = await ctx.db.query("workspacePreferences").withIndex("by_user", (q) => q.eq("userId", user._id as Id<"users">)).unique();
    return (row?.values ?? {}) as Record<string, string | number | boolean>;
  },
});

/** Changes only the settings it is given, so two devices do not undo each other. */
export const set = mutation({
  args: { values: v.record(v.string(), value) },
  handler: async (ctx, { values }) => {
    const user = await requireAuthenticatedUser(ctx as never);
    const userId = user._id as Id<"users">;
    if (Object.keys(values).length > 40 || JSON.stringify(values).length > 8_000) throw new ConvexError("Too many settings.");
    const row = await ctx.db.query("workspacePreferences").withIndex("by_user", (q) => q.eq("userId", userId)).unique();
    const next = { ...(row?.values ?? {}), ...values };
    if (Object.keys(next).length > 80) throw new ConvexError("Too many settings.");
    if (row) await ctx.db.patch(row._id, { values: next, updatedAt: Date.now() });
    else await ctx.db.insert("workspacePreferences", { userId, values: next, updatedAt: Date.now() });
  },
});
