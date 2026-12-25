import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import { ensureCurrentUser, requireAuthenticatedUser } from "./identity";
import { cleanTitle, createDocumentRow, openProject } from "./writingStore";

/** Opening a project by writing in it. No idea, premise, or beats are asked for first. */
export const start = mutation({
  args: {
    title: v.string(),
    kind: v.union(v.literal("screenplay"), v.literal("markdown")),
    documentTitle: v.optional(v.string()),
    text: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const user = await ensureCurrentUser(ctx as never);
    const userId = user._id as Id<"users">;
    const now = Date.now();
    const title = cleanTitle(args.title);
    const projectId = await ctx.db.insert("projects", { title, currentVersion: 1, ownerUserId: userId, createdAt: now, updatedAt: now });
    const documentId = await createDocumentRow(ctx, {
      projectId, userId, title: args.documentTitle ?? title, kind: args.kind, text: args.text ?? "",
    });
    return { projectId, documentId };
  },
});

export const updateProject = mutation({
  args: { projectId: v.id("projects"), title: v.optional(v.string()), format: v.optional(v.string()), genre: v.optional(v.string()) },
  handler: async (ctx, { projectId, title, format, genre }) => {
    await openProject(ctx, projectId);
    await ctx.db.patch(projectId, {
      updatedAt: Date.now(),
      ...(title !== undefined ? { title: cleanTitle(title) } : {}),
      ...(format !== undefined ? { format: format.trim().slice(0, 80) || undefined } : {}),
      ...(genre !== undefined ? { genre: genre.trim().slice(0, 80) || undefined } : {}),
    });
  },
});

export const home = query({
  args: {},
  handler: async (ctx) => {
    const user = await requireAuthenticatedUser(ctx as never);
    const projects = await ctx.db.query("projects").withIndex("by_owner", (q) => q.eq("ownerUserId", user._id as Id<"users">)).order("desc").take(100);
    return Promise.all(projects.map(async (p) => {
      const documents = (await ctx.db.query("writingDocuments").withIndex("by_project", (q) => q.eq("projectId", p._id)).collect()).filter((d) => !d.deletedAt);
      const latest = documents.toSorted((a, b) => b.updatedAt - a.updatedAt)[0];
      const main = documents.find((d) => d.isMain) ?? latest;
      return {
        _id: p._id, title: p.title, genre: p.genre ?? null, format: p.format ?? null,
        updatedAt: Math.max(p.updatedAt, latest?.updatedAt ?? 0), documents: documents.length,
        main: main ? { _id: main._id, title: main.title, kind: main.kind, pages: main.pages, words: main.words } : null,
      };
    }));
  },
});
