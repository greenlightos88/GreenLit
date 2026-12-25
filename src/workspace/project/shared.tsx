/** What every section of the project page uses: the live data, names for things, and links back to the script. */
import { Link } from "@tanstack/react-router";
import type { FunctionReturnType } from "convex/server";
import { createContext, useContext, useState } from "react";
import type { ReactNode } from "react";
import { label } from "@domain/writing/memory";
import { nameKey } from "@domain/writing/reading";
import type { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { Icon } from "@/components/Icon";
import type { IconName } from "@/components/Icon";
import { plural } from "../ui";

export type Workspace = FunctionReturnType<typeof api.story.getWorkspace>;
export type ClaimRow = Workspace["claims"][number];
export type FactItem = Workspace["facts"][number];
export type Kind = ClaimRow["type"];
export type Fields = Record<string, unknown>;

const Data = createContext<Workspace | null>(null);
export const ProjectData = Data.Provider;
export const useProject = (): Workspace => useContext(Data)!;

/** In the order they are shown. `fields` are the ones worth asking about; the first is the name. */
export const KINDS: Record<Kind, { one: string; many: string; icon: IconName; fields: string[] }> = {
  premise: { one: "Premise", many: "Premise", icon: "pencil", fields: ["text"] },
  character: { one: "Character", many: "Characters", icon: "users", fields: ["name", "role", "ageRange", "physicalPresentation", "consciousWant", "unconsciousNeed", "fear", "secret", "emotionalArc"] },
  relationship: { one: "Relationship", many: "Relationships", icon: "pair", fields: ["name", "currentState", "history", "hiddenTension", "arc"] },
  location: { one: "Place", many: "Places", icon: "place", fields: ["name", "description", "emotionalPurpose", "practicalRequirements"] },
  "story-beat": { one: "Beat", many: "Beats", icon: "beats", fields: ["name", "description", "act"] },
  theme: { one: "Theme", many: "Themes", icon: "facts", fields: ["name", "statement"] },
  "world-rule": { one: "World rule", many: "World rules", icon: "link", fields: ["name", "statement"] },
  "production-note": { one: "Production note", many: "Production notes", icon: "script", fields: ["name", "body"] },
};
export const kindOf = (kind: string) => KINDS[kind as Kind] ?? { one: label(kind), many: label(kind), icon: "facts" as const, fields: ["name"] };

const LONG = new Set(["text", "description", "statement", "body", "physicalPresentation", "history", "currentState", "hiddenTension", "arc", "emotionalArc", "consciousWant", "unconsciousNeed", "practicalRequirements"]);
/** Fields people read. The rest links records together. */
export const readable = (fields: Fields): [string, string][] =>
  Object.entries(fields).filter(([k, v]) => !["name", "headingName", "sceneIds", "characterNames", "characterIds"].includes(k) && (typeof v === "string" ? v.trim() : typeof v === "number")).map(([k, v]) => [k, String(v)]);

export function FieldList({ fields }: { fields: Fields }) {
  const rows = readable(fields);
  if (!rows.length) return null;
  const [only] = rows;
  if (rows.length === 1 && ["text", "statement", "description", "currentState", "body"].includes(only![0])) return <p>{only![1]}</p>;
  return <dl className="fields">{rows.map(([k, v]) => <div key={k}><dt>{label(k)}</dt><dd>{v}</dd></div>)}</dl>;
}

/** Collects wording. Returns only what differs from `initial`. */
export function FieldForm({ kind, initial, action, onSave, onCancel }: {
  kind: string; initial: Fields; action: string; onSave: (changed: Record<string, string | number>) => Promise<unknown>; onCancel: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const known = kindOf(kind).fields;
  const names = [...known, ...readable(initial).map(([k]) => k).filter((k) => !known.includes(k))];
  const [more, setMore] = useState(false);
  const shown = names.filter((n, i) => more || i < 3 || (initial[n] !== undefined && initial[n] !== ""));
  return (
    <form
      className="g-dialog-form" style={{ display: "grid", gap: 14 }}
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        const changed: Record<string, string | number> = {};
        for (const name of shown) {
          const value = String(data.get(name) ?? "").trim();
          if (value === String(initial[name] ?? "")) continue;
          changed[name] = name === "act" && Number(value) ? Number(value) : value;
        }
        setBusy(true);
        void onSave(changed).finally(() => setBusy(false));
      }}
    >
      {shown.map((name) => (
        <label className="g-field" key={name}>
          <span>{label(name)}</span>
          {LONG.has(name) ? <textarea name={name} defaultValue={String(initial[name] ?? "")} rows={2} /> : <input name={name} defaultValue={String(initial[name] ?? "")} autoComplete="off" inputMode={name === "act" ? "numeric" : undefined} />}
        </label>
      ))}
      <div className="g-actions">
        <button type="submit" className="g-button main" disabled={busy}>{action}</button>
        <button type="button" className="g-button quiet" onClick={onCancel}>Cancel</button>
        {shown.length < names.length ? <button type="button" className="g-button quiet" onClick={() => setMore(true)}>More details</button> : null}
      </div>
    </form>
  );
}

/** Opens the script at the words themselves. */
export function ToScript({ sceneKey, documentId, quote, className, children }: { sceneKey?: string; documentId?: string; quote?: string; className?: string; children: ReactNode }) {
  const { project, main, story } = useProject();
  const id = documentId ?? main?._id;
  if (!id) return <span className={className}>{children}</span>;
  const scene = id === main?._id ? story?.scenes.find((s) => s.key === sceneKey)?.order : undefined;
  return (
    <Link
      className={className} to="/p/$projectId/write/$documentId" params={{ projectId: project._id, documentId: id as Id<"writingDocuments"> }}
      search={{ ...(scene ? { scene } : {}), ...(quote ? { quote } : {}) }}
    >{children}</Link>
  );
}
export interface Source { documentId: string; sceneKey: string; quote: string; revision: number; reader: string }
/** The words behind something, and exactly where they are. */
export function Quote({ source, repeated }: { source: Source; repeated?: boolean }) {
  const { documents, main, story } = useProject();
  const scene = source.documentId === main?._id ? story?.scenes.find((s) => s.key === source.sceneKey) : undefined;
  const place = scene ? `Scene ${scene.number}` : source.documentId === main?._id ? (source.revision === main.revision ? "Outside any scene" : "A scene since removed") : documents.find((d) => d._id === source.documentId)?.title ?? "A deleted document";
  return (
    <div className="quote">
      {repeated ? null : <p><mark>{source.quote}</mark></p>}
      <ToScript sceneKey={source.sceneKey} documentId={source.documentId} quote={source.quote.split("\n")[0]}>
        {place} · revision {source.revision}{source.reader === "rules" ? "" : ` · read by ${source.reader}`}
      </ToScript>
    </div>
  );
}

/** The first few, then the rest when asked. */
export function useSome<T>(items: readonly T[], limit = 6): { some: readonly T[]; more: ReactNode } {
  const [all, setAll] = useState(false);
  const hidden = items.length - limit;
  return {
    some: all ? items : items.slice(0, limit),
    more: hidden > 0 ? <button type="button" className="g-button quiet small more" onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show ${hidden} more`}</button> : null,
  };
}
export const factNamed = (facts: readonly FactItem[], kind: string, name: string): FactItem | undefined =>
  facts.find((f) => f.kind === kind && nameKey(f.name) === nameKey(name));
export const needsYou = (f: FactItem): boolean => (f.check.status === "differs" || f.check.status === "absent") && !f.check.kept;

export function Tag({ fact }: { fact: FactItem }) {
  if (needsYou(fact)) return <span className="tag warn"><Icon name="alert" />{fact.check.status === "differs" ? "Script differs" : "Not in the script"}</span>;
  if (fact.check.kept) return <span className="tag">Kept, script differs</span>;
  return <span className="tag">{fact.check.status === "author" ? "Written by you" : plural(fact.bases.length, "source")}</span>;
}
