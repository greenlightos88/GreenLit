/** Shared steps for approved facts. Every write leaves an immutable version behind. No public functions here. */
import { ConvexError } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { nameKey } from "./domain/writing/reading";
import type { FactRow, ScriptBasis } from "./domain/writing/review";

export type Fact = Doc<"projectObjects">;
interface Provenance { script?: ScriptBasis[]; kept?: string; [key: string]: unknown }

export const provenanceOf = (fact: Pick<Fact, "data">): Provenance => (fact.data?.__provenance ?? {}) as Provenance;
export function fieldsOf(fact: Pick<Fact, "data">): Record<string, unknown> {
  const { __provenance: _, ...fields } = (fact.data ?? {}) as Record<string, unknown>;
  return fields;
}
export const toFactRow = (f: Fact): FactRow => ({
  objectKey: f.objectKey, kind: f.kind, name: f.name, version: f.version, fields: fieldsOf(f), bases: provenanceOf(f).script ?? [],
});

export const liveFacts = async (ctx: QueryCtx, projectId: Id<"projects">): Promise<Fact[]> =>
  (await ctx.db.query("projectObjects").withIndex("by_project", (q) => q.eq("projectId", projectId)).collect())
    .filter((f) => f.truthStatus === "canonical");

export async function factByKey(ctx: QueryCtx, projectId: Id<"projects">, objectKey: string): Promise<Fact> {
  const fact = await ctx.db.query("projectObjects")
    .withIndex("by_project_key", (q) => q.eq("projectId", projectId).eq("objectKey", objectKey)).unique();
  if (!fact) throw new ConvexError("Fact not found.");
  return fact;
}

async function keepVersion(ctx: MutationCtx, fact: Fact, byUserId?: Id<"users">) {
  const known = await ctx.db.query("projectObjectVersions")
    .withIndex("by_object", (q) => q.eq("projectId", fact.projectId).eq("objectKey", fact.objectKey).eq("version", fact.version)).first();
  if (known) return;
  await ctx.db.insert("projectObjectVersions", {
    projectId: fact.projectId, objectKey: fact.objectKey, version: fact.version, name: fact.name, kind: fact.kind,
    truthStatus: fact.truthStatus, origin: fact.origin, data: fact.data, ...(byUserId ? { byUserId } : {}), createdAt: fact.updatedAt,
  });
}

export async function insertFact(
  ctx: MutationCtx,
  input: Pick<Fact, "projectId" | "objectKey" | "kind" | "name" | "origin" | "data" | "sourceObjectKeys"> & { userId: Id<"users"> },
): Promise<Fact> {
  const { userId, ...row } = input;
  const now = Date.now();
  const id = await ctx.db.insert("projectObjects", { ...row, version: 1, truthStatus: "canonical", confidential: false, createdAt: now, updatedAt: now });
  const fact = (await ctx.db.get(id))!;
  await keepVersion(ctx, fact, userId);
  return fact;
}

/** Makes the next version. The version it replaces is saved first, including one from before versions were kept. */
export async function nextVersion(
  ctx: MutationCtx, fact: Fact, change: Partial<Pick<Fact, "name" | "data" | "origin" | "truthStatus">>, userId: Id<"users">,
): Promise<Fact> {
  await keepVersion(ctx, fact);
  await ctx.db.patch(fact._id, { ...change, version: fact.version + 1, updatedAt: Date.now() });
  const next = (await ctx.db.get(fact._id))!;
  await keepVersion(ctx, next, userId);
  return next;
}

export const sameName = (facts: readonly Fact[], kind: string, name: string): Fact | undefined =>
  facts.find((f) => f.kind === kind && nameKey(f.name) === nameKey(name));

/** Wording typed by the creator. Only plain text and numbers under plain field names get through. */
export function cleanFields(fields: Record<string, string | number>): Record<string, string | number> {
  const entries = Object.entries(fields);
  if (entries.length > 40) throw new ConvexError("Too many fields.");
  return Object.fromEntries(entries.map(([key, value]) => {
    if (!/^[a-z][A-Za-z]{0,40}$/.test(key)) throw new ConvexError(`Unknown field: ${key}`);
    if (typeof value === "number") {
      if (!Number.isFinite(value)) throw new ConvexError(`${key} must be a number.`);
      return [key, value];
    }
    const text = value.trim();
    if (text.length > 6_000) throw new ConvexError("That text is too long for one fact.");
    return [key, text];
  }));
}
