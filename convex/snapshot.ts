import { mutationGeneric as mutation, queryGeneric as query } from "convex/server";
import { v } from "convex/values";
import type { GenericId } from "convex/values";
import type { Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { nameKey } from "./domain/writing/reading";
import { assertProjectAccess } from "./identity";
import { revisionOf } from "./writingStore";
import { toCompilerFields } from "./domain/interpret/canonize";

/**
 * Immutable Canon Snapshot creation (Phase 7). Freezes the approved canonical
 * objects into the shape the existing compiler consumes: the approved premise
 * populates snapshot meta (logline/short synopsis); the other approved objects
 * become snapshot.objects. Snapshots are frozen inputs — compilers never read
 * mutable live state.
 */

type Row = Record<string, unknown>;

function toSnapshotObject(o: Row): Row {
  const data = (o.data ?? {}) as Record<string, unknown>;
  const { __provenance, ...stored } = data;
  const fields = toCompilerFields(String(o.kind), String(o.name), stored);
  return {
    // Free-form fields first: the row columns below are authoritative, so
    // proposal data and creator edits can never replace them.
    ...fields,
    id: String(o.objectKey),
    kind: String(o.kind),
    projectId: String(o.projectId),
    version: Number(o.version),
    truthStatus: String(o.truthStatus),
    origin: String(o.origin),
    sources: Array.isArray(fields.sources) ? fields.sources : [],
    createdAt: Number(o.createdAt),
    updatedAt: Number(o.updatedAt),
    name: String(o.name),
    __provenance,
  };
}

/** Where a beat falls in the main script now. Beats without a scene keep their place at the end. */
async function sceneOrder(ctx: QueryCtx, projectId: Id<"projects">): Promise<(beat: Row) => number> {
  const documents = await ctx.db.query("writingDocuments").withIndex("by_project", (q) => q.eq("projectId", projectId)).collect();
  const main = documents.find((d) => d.isMain && !d.deletedAt);
  const revision = main?.currentRevision ? await revisionOf(ctx, main._id, main.currentRevision) : null;
  const position = new Map(revision?.parts.map((p, i) => [p.key, i]));
  return (beat) => position.get(String((beat.sceneIds as string[] | undefined)?.[0])) ?? Number.MAX_SAFE_INTEGER;
}

/** The compiler reads people by id. A relationship approved from the script knows them by name. */
function linkRelationships(objects: Row[]) {
  const ids = new Map(objects.filter((o) => o.kind === "character").map((o) => [nameKey(String(o.name)), o.id]));
  for (const o of objects) {
    if (o.kind !== "relationship" || Array.isArray(o.characterIds)) continue;
    const names = Array.isArray(o.characterNames) ? o.characterNames.map(String) : [];
    o.characterIds = names.map((name) => ids.get(nameKey(name)) ?? "");
  }
}

export const createCanonSnapshot = mutation({
  args: { projectId: v.id("projects"), label: v.optional(v.string()) },
  handler: async (ctx, { projectId, label }) => {
    const { project } = await assertProjectAccess(ctx, projectId);
    const objects = await ctx.db
      .query("projectObjects")
      .withIndex("by_project", (q) => q.eq("projectId", projectId))
      .collect();
    const canonical = objects.filter((o) => o.truthStatus === "canonical");
    const premise = canonical.find((o) => o.kind === "premise");
    const premiseText = premise
      ? String(((premise.data ?? {}) as Record<string, unknown>).text ?? "")
      : undefined;
    const order = await sceneOrder(ctx as unknown as QueryCtx, projectId as Id<"projects">);
    const rows = canonical.filter((o) => o.kind !== "premise").map((o) => toSnapshotObject(o as Row));
    const graphObjects = [
      ...rows.filter((o) => o.kind !== "story-beat"),
      // Beats follow the script, whatever order they were approved in.
      ...rows.filter((o) => o.kind === "story-beat").sort((a, b) => order(a) - order(b)),
    ];
    linkRelationships(graphObjects);

    const meta: Record<string, unknown> = {
      id: String(projectId),
      title: String(project.title),
      ...(project.format ? { format: project.format } : {}),
      ...(project.genre ? { genre: project.genre } : {}),
      ...(premiseText ? { logline: premiseText, shortSynopsis: premiseText } : {}),
    };

    const now = Date.now();
    const snapshotId = await ctx.db.insert("canonSnapshots", {
      projectId,
      projectVersion: Number(project.currentVersion ?? 1),
      ...(label !== undefined ? { label } : {}),
      meta,
      objects: graphObjects,
      createdAt: now,
    });
    return { snapshotId, objectCount: graphObjects.length, hasPremise: premiseText !== undefined };
  },
});

export const getCanonSnapshot = query({
  args: { snapshotId: v.id("canonSnapshots") },
  handler: async (ctx, { snapshotId }) => {
    const snap = await ctx.db.get(snapshotId);
    if (!snap) return null;
    await assertProjectAccess(ctx, snap.projectId as GenericId<"projects">);
    return snap;
  },
});
