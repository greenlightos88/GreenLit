/** A test project that starts from a short script, shared by the workspace and AI tests. */
import { jest } from "bun:test";
import { convexTest } from "convex-test";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../convex/_generated/api";
import { spliceBetween } from "../../convex/domain/writing/text";
import schema from "../../convex/schema";

const modules: Record<string, () => Promise<unknown>> = {
  "./_generated/api.js": () => import("../../convex/_generated/api.js"),
  ...Object.fromEntries(
    ["projects", "canon", "interpret", "fragments", "snapshot", "compilerPersistence", "writing", "workspace", "story", "reader", "readerAction", "aiAccount", "keys", "preferences", "connector", "http"]
      .map((name) => [`./${name}.js`, () => import(`../../convex/${name}.ts`)]),
  ),
};

export const SCRIPT = `INT. LIGHTHOUSE - NIGHT

MARROW (60s, wool coat) trims the wick by touch.

MARROW
That isn't weather.

EXT. SHOALS - DAWN

TOBIN (30s, Marrow's brother) wades out.

TOBIN
Come back!
`;
export type Workspace = FunctionReturnType<typeof api.story.getWorkspace>;
type Action = "approve" | "reject" | "defer";

export const setup = () => convexTest(schema, modules);
/** `settle` runs what is scheduled. The default jumps to the end of every timer. */
export async function project(t: ReturnType<typeof setup>, text = SCRIPT, subject = "owner", settle = () => t.finishAllScheduledFunctions(jest.runAllTimers)) {
  const as = t.withIdentity({ subject });
  const ids = await as.mutation(api.workspace.start, { title: "Tidewrack", kind: "screenplay", text });
  const look = () => as.query(api.story.getWorkspace, { projectId: ids.projectId });
  const claimOf = (w: Workspace, key: string) => w.claims.find((c) => c.key === key);
  const decide = async (claimKey: string, action: Action, edits?: Record<string, string | number>) => {
    const claim = claimOf(await look(), claimKey)!;
    return as.mutation(api.story.decideClaims, { documentId: ids.documentId, items: [{ claimKey, signature: claim.signature, action, ...(edits ? { edits } : {}) }] });
  };
  let saves = 0;
  /** Saves and lets the scheduled reading run. */
  const write = async (next: string) => {
    const { version, text } = await as.query(api.writing.loadDraft, { documentId: ids.documentId });
    const saved = await as.mutation(api.writing.saveDraft, {
      documentId: ids.documentId, baseVersion: version, changes: [spliceBetween(text, next)], length: next.length, saveId: `w${++saves}`,
    });
    await settle();
    return saved;
  };
  const fact = async (name: string) => (await look()).facts.find((f) => f.name === name);
  return { as, ...ids, look, claimOf, decide, write, fact };
}
