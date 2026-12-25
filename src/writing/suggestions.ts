/** Suggestions while typing: names, places, and times already in the script, and approved facts. */
import { startCompletion } from "@codemirror/autocomplete";
import type { Completion, CompletionContext, CompletionResult } from "@codemirror/autocomplete";
import type { EditorView } from "@codemirror/view";
import { speaker } from "@domain/writing/lines";
import type { LineType } from "@domain/writing/lines";
import { ELEMENT_NAMES, scriptOf, setElement } from "./screenplay";

export interface KnownNames { people: string[]; places: string[] }

const unique = (names: string[]) => [...new Set(names.filter(Boolean))];
const write = (insert: string, { back = 0, more = false } = {}): Completion["apply"] => (view: EditorView, _c, from, to) => {
  view.dispatch({ changes: { from, to, insert }, selection: { anchor: from + insert.length - back }, userEvent: "input" });
  if (more) startCompletion(view);
};

const BLOCKS: [string, string, string, number?][] = [
  ["Heading 1", "#", "# "], ["Heading 2", "##", "## "], ["Heading 3", "###", "### "], ["List", "-", "- "], ["Numbered list", "1.", "1. "],
  ["Checklist", "[ ]", "- [ ] "], ["Quote", ">", "> "], ["Table", "| |", "| Column | Column |\n| --- | --- |\n|  |  |\n", 7],
  ["Divider", "---", "---\n\n"], ["Code", "```", "```\n\n```", 4],
];
const TIMES = ["DAY", "NIGHT", "MORNING", "EVENING", "DAWN", "DUSK", "CONTINUOUS", "LATER", "MOMENTS LATER", "SAME TIME"];
const TRANSITIONS = ["CUT TO:", "SMASH CUT TO:", "MATCH CUT TO:", "DISSOLVE TO:", "FADE TO:"];
const PLACES = ["INT. ", "EXT. ", "INT./EXT. "];
const INSERTS: LineType[] = ["scene", "action", "character", "transition", "centered", "note", "section", "synopsis", "break"];

export function suggest(known: () => KnownNames, say: (text: string) => void) {
  return (context: CompletionContext): CompletionResult | null => {
    const { state, pos } = context;
    const line = state.doc.lineAt(pos);
    const typed = line.text.slice(0, pos - line.from);
    const upper = typed.toLocaleUpperCase();
    const offer = (from: number, list: (string | Completion)[]): CompletionResult | null => {
      const query = state.sliceDoc(from, pos).toLocaleUpperCase();
      const options = list.map((o): Completion => (typeof o === "string" ? { label: o } : o))
        .filter(({ label }) => label.toLocaleUpperCase().startsWith(query) && label.toLocaleUpperCase() !== query);
      return options.length ? { from, filter: false, options } : null;
    };
    const script = scriptOf(state);
    const facts = known();
    if (!script) {
      const slash = typed.match(/^\s*\/(\w*)$/);
      if (slash) {
        const options = BLOCKS.filter(([label]) => label.toLowerCase().includes(slash[1]!.toLowerCase()))
          .map(([label, detail, insert, back]) => ({ label, detail, apply: write(insert, { back }) }));
        return options.length ? { from: pos - slash[1]!.length - 1, filter: false, options } : null;
      }
      const at = typed.match(/(?:^|\s)@([\p{L}\p{M}]*)$/u);
      if (!at) return null;
      const options = unique([...facts.people, ...facts.places]).filter((n) => n.toLowerCase().startsWith(at[1]!.toLowerCase()))
        .map((label) => ({ label, detail: "Story fact" }));
      return options.length ? { from: pos - at[1]!.length - 1, filter: false, options } : null;
    }

    const index = line.number - 1;
    const type = script.types[index];
    const blank = !line.text.trim();
    const places = PLACES.map((label) => ({ label, apply: write(label, { more: true }) }));
    if (type === "scene") {
      const start = upper.match(/^\.?\s*(INT\.?\/EXT|EXT\.?\/INT|INT|EXT|EST|I\/E)\.?\s+/);
      if (!start) return offer(line.from, places);
      const dash = upper.lastIndexOf(" - ");
      if (dash > 0) return offer(line.from + dash + 3, TIMES);
      const used = script.outline.filter((o) => !o.section && o.line !== index).map((o) => o.text.replace(/^\S+\s+/, "").replace(/ - [^-]*$/, ""));
      return offer(line.from + start[0].length, unique([...used, ...facts.places.map((p) => p.toLocaleUpperCase())]));
    }
    if (type === "character") {
      const extension = upper.match(/^(.*\S)\s*\(([^)]*)$/);
      if (extension) return offer(pos - extension[2]!.length - 1, ["(V.O.)", "(O.S.)", "(O.C.)", "(CONT'D)"]);
      // In a conversation the next speaker is usually the one before last.
      const recent: string[] = [];
      for (let k = index - 1; k >= 0 && script.types[k] !== "scene"; k--) {
        if (script.types[k] === "character") recent.push(speaker(script.lines[k]!));
      }
      const seen = unique(recent);
      const turn = seen.length > 1 ? [seen[1]!, seen[0]!, ...seen.slice(2)] : seen;
      const inScript = new Map(script.speakers.map((p) => [p.name, p.cues]));
      const names = unique([...turn, ...inScript.keys(), ...facts.people.map((p) => p.toLocaleUpperCase()).filter((p) => ![...inScript.keys()].some((n) => p.startsWith(`${n} `) || p.endsWith(` ${n}`)))])
        // The half-typed name on this line is itself a cue. It is not worth suggesting.
        .filter((n) => n !== upper.trim() || (inScript.get(n) ?? 0) > 1);
      return offer(line.from, names.flatMap((n): Completion[] => (n === recent[0]
        ? [{ label: `${n} (CONT'D)` }, { label: n }]
        : [{ label: n, ...(inScript.has(n) ? {} : { detail: "Story fact" }) }])));
    }
    if (type === "transition") return offer(line.from + (typed.match(/^>\s*/)?.[0].length ?? 0), TRANSITIONS);
    if (blank && context.explicit) {
      return { from: pos, filter: false, options: INSERTS.map((t) => ({ label: ELEMENT_NAMES[t], apply: (view) => { setElement(view, t, say); } })) };
    }
    if (/^(I|IN|E|EX)$/i.test(typed) && (index === 0 || script.types[index - 1] === "blank")) return offer(line.from, places);
    return null;
  };
}
