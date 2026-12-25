import { describe, expect, test } from "bun:test";
import { anyApi } from "convex/server";
import type { FunctionReference } from "convex/server";
import type { GenericId } from "convex/values";
import { convexTest } from "convex-test";
import { ALL_PROFILES } from "../convex/domain/compiler/profiles";
import schema from "../convex/schema";

/**
 * Regression: approved Canon must survive the trip into the compiler.
 *
 * 1. Interpreter proposals did not match the compiler's object types: any
 *    approved location threw during quality gates, world-rule text was dropped,
 *    and a theme produced a block with no text.
 * 2. The snapshot copied an object's free-form `data` over its authoritative
 *    row columns, so an unnamed character (`{ name: null }`) also threw, and
 *    creator edits could replace the id, project, version, or truth status.
 */

const api = anyApi as unknown as {
  projects: { saveProjectSnapshot: FunctionReference<"mutation"> };
  fragments: { captureFragment: FunctionReference<"mutation"> };
  interpret: {
    runInterpretation: FunctionReference<"mutation">;
    listCandidates: FunctionReference<"query">;
  };
  canon: { decideCandidate: FunctionReference<"mutation"> };
  snapshot: {
    createCanonSnapshot: FunctionReference<"mutation">;
    getCanonSnapshot: FunctionReference<"query">;
  };
  compilerPersistence: {
    compileSnapshot: FunctionReference<"mutation">;
    getCompiledDocument: FunctionReference<"query">;
  };
};

const modules: Record<string, () => Promise<unknown>> = {
  "./_generated/api.js": () => Promise.resolve({}),
  "./projects.js": () => import("../convex/projects"),
  "./fragments.js": () => import("../convex/fragments"),
  "./interpret.js": () => import("../convex/interpret"),
  "./canon.js": () => import("../convex/canon"),
  "./snapshot.js": () => import("../convex/snapshot"),
  "./compilerPersistence.js": () => import("../convex/compilerPersistence"),
  "./identity.js": () => import("../convex/identity"),
};

type Candidate = { _id: GenericId<"candidates">; candidateType: string };
type SnapshotObject = Record<string, unknown>;

/** The Develop page's own placeholder idea, which yields an unnamed character. */
const IDEA =
  "A deaf lighthouse keeper on a drowning coast realizes the tide is ringing messages through the wreck-bells.";
/** Adds a theme word, so every type the interpreter emits is approved. */
const IDEA_WITH_THEME = `${IDEA} It is a story about memory.`;

async function proposeFrom(text: string) {
  const as = convexTest(schema, modules).withIdentity({ subject: "owner-a" });
  const { projectId } = await as.mutation(api.projects.saveProjectSnapshot, {
    title: "Tidewrack",
    meta: {},
    objects: [],
  });
  const { fragmentId } = await as.mutation(api.fragments.captureFragment, {
    projectId,
    text,
    sourceType: "premise",
  });
  await as.mutation(api.interpret.runInterpretation, { fragmentId });
  const candidates = (await as.query(api.interpret.listCandidates, { projectId })) as Candidate[];
  const freeze = async () => {
    const { snapshotId } = await as.mutation(api.snapshot.createCanonSnapshot, { projectId });
    const snapshot = await as.query(api.snapshot.getCanonSnapshot, { snapshotId });
    return { snapshotId, objects: snapshot.objects as SnapshotObject[] };
  };
  return { as, projectId, candidates, freeze };
}

describe("canon snapshots keep server-recorded identity", () => {
  test("approving every proposal unedited still compiles every profile", async () => {
    const { as, candidates, freeze } = await proposeFrom(IDEA_WITH_THEME);
    expect(new Set(candidates.map((c) => c.candidateType))).toEqual(
      new Set(["premise", "character", "location", "theme", "world-rule"]),
    );
    for (const candidate of candidates) {
      await as.mutation(api.canon.decideCandidate, {
        candidateId: candidate._id,
        action: "approve",
      });
    }
    const { snapshotId, objects } = await freeze();
    expect(objects.find((object) => object.kind === "character")?.name).toBe(
      "deaf lighthouse keeper",
    );
    for (const profile of ALL_PROFILES) {
      const result = await as.mutation(api.compilerPersistence.compileSnapshot, {
        snapshotId,
        profileKey: profile.id,
      });
      const compiled = await as.query(api.compilerPersistence.getCompiledDocument, {
        documentId: result.documentId,
      });
      const blocks = (compiled.sections as { generatedProse: { text?: string }[] }[]).flatMap(
        (section) => section.generatedProse,
      );
      expect(blocks.filter((block) => !block.text)).toEqual([]);
      if (profile.id === "world-bible") {
        expect(blocks.some((block) => block.text?.includes("ringing messages"))).toBe(true);
      }
    }
  });

  test("edits cannot replace the id, project, kind, version, or truth status", async () => {
    const { as, projectId, candidates, freeze } = await proposeFrom(IDEA);
    const character = candidates.find((c) => c.candidateType === "character")!;
    const { resultingObjectKey } = await as.mutation(api.canon.decideCandidate, {
      candidateId: character._id,
      action: "edit-approve",
      edits: {
        name: "Nerin",
        id: "forged",
        projectId: "forged",
        kind: "premise",
        version: 99,
        truthStatus: "speculative",
        origin: "source-quotation",
      },
    });
    const { objects } = await freeze();
    expect(objects).toHaveLength(1);
    expect(objects[0]).toMatchObject({
      id: resultingObjectKey,
      projectId,
      kind: "character",
      version: 1,
      truthStatus: "canonical",
      origin: "user",
      name: "Nerin",
    });
  });
});
