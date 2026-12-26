/**
 * Story memory: approved facts, decisions, and what each scene says, as short
 * items that always name their source. Used to search the story and to choose a
 * bounded set of context for a model. It is rebuilt from the saved script and
 * decisions each time, so it cannot remember something that is no longer true.
 */
import { nameKey } from "./reading";
import type { ClaimState, FactRow } from "./review";
import type { Claim, Story } from "./story";

export type MemoryKind = "fact" | "scene" | "claim" | "dismissed";
export interface MemoryItem {
  id: string;
  kind: MemoryKind;
  title: string;
  text: string;
  /** Where it comes from: an approved fact and its version, or a scene of a script revision. */
  source: { objectKey?: string; version?: number; sceneKey?: string; revision?: number };
  /** Where the script and an approved fact no longer agree. */
  note?: string;
}

const readable = (fields: Record<string, unknown>): string =>
  Object.entries(fields)
    .filter(([key, value]) => !["name", "headingName", "sceneIds", "characterNames", "act"].includes(key) && typeof value === "string" && value)
    .map(([key, value]) => (["text", "description", "statement", "currentState"].includes(key) ? String(value) : `${label(key)}: ${String(value)}`))
    .join(". ");

/** `consciousWant` → `Conscious want`. */
export const label = (field: string): string => {
  const known: Record<string, string> = { ageRange: "Age", physicalPresentation: "Look", headingName: "In headings", currentState: "Now", text: "Premise" };
  const words = field.replace(/([A-Z])/g, " $1").toLowerCase();
  return known[field] ?? words.charAt(0).toUpperCase() + words.slice(1);
};

export function buildMemory(input: {
  story: Story;
  revision: number;
  facts: readonly FactRow[];
  claims: readonly { claim: Claim; state: ClaimState }[];
  /** By fact: what the script says now instead. */
  notes?: ReadonlyMap<string, string>;
}): MemoryItem[] {
  const { story, revision } = input;
  return [
    ...input.facts.map((f): MemoryItem => ({
      id: `fact:${f.objectKey}`, kind: "fact", title: f.name, text: readable(f.fields) || f.kind, source: { objectKey: f.objectKey, version: f.version },
      ...(input.notes?.has(f.objectKey) ? { note: input.notes.get(f.objectKey)! } : {}),
    })),
    ...input.claims.filter((c) => c.state !== "accepted").map(({ claim, state }): MemoryItem => ({
      id: `${state}:${claim.key}`, kind: state === "rejected" ? "dismissed" : "claim", title: claim.title, text: readable(claim.fields) || claim.explanation,
      source: { sceneKey: claim.evidence[0]?.sceneKey, revision },
    })),
    ...story.scenes.map((s): MemoryItem => ({
      id: `scene:${s.key}`, kind: "scene", title: `${s.number}. ${s.heading}`, text: s.summary, source: { sceneKey: s.key, revision },
    })),
  ];
}

/** Every word must appear. Titles count more, then approved facts. */
export function searchMemory(items: readonly MemoryItem[], query: string, limit = 20): MemoryItem[] {
  const words = nameKey(query).split(" ").filter(Boolean);
  if (!words.length) return [];
  return items
    .flatMap((item) => {
      const [title, all] = [nameKey(item.title), nameKey(`${item.title} ${item.text}`)];
      if (!words.every((w) => all.includes(w))) return [];
      return [{ item, score: words.filter((w) => title.includes(w)).length * 2 + (item.kind === "fact" ? 1 : 0) }];
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((r) => r.item);
}

/**
 * The most useful memory for reading some scenes, within a size limit: facts
 * about who and where, then premise and world, then dismissed ideas (so they are
 * not offered again), then neighbouring scenes, then the story so far.
 */
export function contextFor(items: readonly MemoryItem[], story: Story, sceneKeys: readonly string[], maxChars = 12_000): MemoryItem[] {
  const chosen = new Set(sceneKeys);
  const here = story.scenes.filter((s) => chosen.has(s.key));
  const names = new Set(here.flatMap((s) => [...s.people, s.place ?? ""]).map(nameKey).filter(Boolean));
  const orders = here.map((s) => s.order);
  const orderOf = new Map(story.scenes.map((s) => [s.key, s.order]));
  const weight = (item: MemoryItem): number => {
    const mentions = [...names].some((n) => nameKey(item.title).includes(n));
    if (item.kind === "fact") return mentions ? 100 : 60;
    if (item.kind === "dismissed") return mentions ? 90 : 40;
    if (item.kind === "scene") {
      if (chosen.has(item.source.sceneKey!) || !item.text) return 0;
      const distance = Math.min(...orders.map((o) => Math.abs(o - orderOf.get(item.source.sceneKey!)!)));
      return distance <= 2 ? 80 - distance : 30 - distance / 1000;
    }
    return 0;
  };
  let left = maxChars;
  return items
    .map((item) => ({ item, w: weight(item) }))
    .filter((x) => x.w > 0)
    .sort((a, b) => b.w - a.w)
    .flatMap(({ item }) => {
      const size = item.title.length + item.text.length + item.id.length + 10;
      if (size > left) return [];
      left -= size;
      return [item];
    });
}
