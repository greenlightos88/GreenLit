/**
 * Compares what the script says now with what the creator has decided.
 * Reports only. It never changes a decision or a fact.
 */
import { nameKey } from "./reading";
import type { Claim } from "./story";

export interface Decision {
  claimKey: string;
  status: "proposed" | "approved" | "edited-approved" | "rejected" | "deferred" | "superseded";
  candidateId: string;
  decidedAt: number;
}
export type ClaimState = "pending" | "deferred" | "rejected" | "accepted";

/** What the script said when a fact was approved. Stored with the fact. */
export interface ScriptBasis {
  documentId: string;
  revision: number;
  claimKey: string;
  signature: string;
  fields: Record<string, unknown>;
  sceneKey: string;
  quote: string;
  reader: string;
}
export interface FactRow {
  objectKey: string;
  kind: string;
  name: string;
  version: number;
  fields: Record<string, unknown>;
  /** One entry per approved claim. A fact can gather details from several scenes. */
  bases: ScriptBasis[];
}
export interface FactCheck {
  status: "supported" | "differs" | "absent" | "author";
  /** Field by field: the approved wording and the script's wording now. */
  differences: { field: string; fact: string; script: string }[];
  claim?: Claim;
  /** Identifies this exact disagreement, so "keep my fact" silences it and nothing else. */
  signature: string;
  kept: boolean;
}

export const keysOf = (claim: Pick<Claim, "key" | "aliases">): string[] => [claim.key, ...(claim.aliases ?? [])];
export const claimsByKey = (claims: readonly Claim[]): Map<string, Claim> => new Map([...claims].reverse().flatMap((c) => keysOf(c).map((k) => [k, c] as const)));

/** The latest decision about each claim. A dismissed claim stays dismissed however the script changes. */
export function claimStates(claims: readonly Claim[], decisions: readonly Decision[], facts: readonly FactRow[]) {
  const latest = new Map<string, Decision>();
  for (const d of decisions) {
    const known = latest.get(d.claimKey);
    if (!known || d.decidedAt >= known.decidedAt) latest.set(d.claimKey, d);
  }
  const live = new Set(facts.flatMap((f) => f.bases.map((b) => b.claimKey)));
  const named = new Set(facts.map((f) => `${f.kind}:${nameKey(f.name)}`));
  return new Map(claims.map((claim): [string, { state: ClaimState; candidateId?: string; decidedKey?: string }] => {
    const d = keysOf(claim).flatMap((k) => latest.get(k) ?? []).sort((a, b) => b.decidedAt - a.decidedAt)[0];
    const at = d ? { candidateId: d.candidateId, decidedKey: d.claimKey } : {};
    if (d?.status === "rejected") return [claim.key, { state: "rejected", ...at }];
    if (d?.status === "deferred") return [claim.key, { state: "deferred", ...at }];
    if (d?.status === "approved" || d?.status === "edited-approved") return [claim.key, { state: "accepted", ...at }];
    // A fact the creator wrote directly already covers this.
    if (!claim.detailOf && (keysOf(claim).some((k) => live.has(k)) || named.has(`${claim.type}:${nameKey(claim.title)}`))) return [claim.key, { state: "accepted" }];
    return [claim.key, { state: "pending" }];
  }));
}

const shown = (value: unknown): string => (value === undefined || value === null ? "" : String(value));

/**
 * `claimsOf` gives the current claims of a document, or undefined if it is gone.
 * `stillQuoted` says whether a model's quote is still in its scene: a model is not
 * asked again after every edit, so its findings are checked by their quote instead.
 */
export function checkFact(
  fact: FactRow,
  claimsOf: (documentId: string) => ReadonlyMap<string, Claim> | undefined,
  stillQuoted: (basis: ScriptBasis) => boolean,
  kept?: string,
): FactCheck {
  const differences: FactCheck["differences"] = [];
  const signatures: string[] = [];
  let absent = false;
  let claim: Claim | undefined;
  for (const basis of fact.bases) {
    const now = claimsOf(basis.documentId)?.get(basis.claimKey);
    if (basis.reader !== "rules") {
      if (!stillQuoted(basis)) {
        absent = true;
        signatures.push(`gone:${basis.claimKey}`);
      }
      continue;
    }
    if (!now) {
      absent = true;
      signatures.push(`gone:${basis.claimKey}`);
      continue;
    }
    claim ??= now;
    for (const field of new Set([...Object.keys(basis.fields), ...Object.keys(now.fields)])) {
      const [then, current, approved] = [basis.fields[field], now.fields[field], fact.fields[field]];
      if (Array.isArray(then) || Array.isArray(current)) continue;
      // Only a change in the script counts. The creator's own edit is not a disagreement.
      if (shown(then) === shown(current) || shown(approved) === shown(current)) continue;
      differences.push({ field, fact: shown(approved), script: shown(current) });
      // Both sides, so "keep my fact" stops applying once either one changes.
      signatures.push(`${field}=${shown(approved)}>${shown(current)}`);
    }
  }
  const signature = signatures.join("|");
  return {
    status: !fact.bases.length ? "author" : differences.length ? "differs" : absent ? "absent" : "supported",
    differences, signature, kept: signature !== "" && kept === signature, ...(claim ? { claim } : {}),
  };
}

export interface ReadinessItem { id: string; label: string; done: boolean; count: number; hint: string }

/** What the pitch document needs, counted from approved facts only. */
export function pitchReadiness(facts: readonly FactRow[], checks: readonly FactCheck[]): ReadinessItem[] {
  const count = (kind: string) => facts.filter((f) => f.kind === kind).length;
  const open = checks.filter((c) => (c.status === "differs" || c.status === "absent") && !c.kept).length;
  const item = (id: string, label: string, kind: string, need: number, hint: string): ReadinessItem =>
    ({ id, label, count: count(kind), done: count(kind) >= need, hint });
  return [
    item("premise", "Premise", "premise", 1, "Write it here, or put [[Premise: …]] in the script."),
    item("characters", "Characters", "character", 1, "Approve the people your script introduces."),
    item("beats", "Story beats", "story-beat", 3, "Approve beats drawn from your scenes. A pitch reads well with three or more."),
    item("themes", "Theme", "theme", 1, "Write it here, or put [[Theme: …]] in the script."),
    { id: "conflicts", label: "Facts match the script", count: open, done: open === 0, hint: "Settle each fact the script now disagrees with." },
  ];
}
