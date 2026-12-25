/** Screenplay behaviour in the editor: what each line is, and what the keys do to it. */
import { startCompletion } from "@codemirror/autocomplete";
import { StateEffect, StateField } from "@codemirror/state";
import type { EditorState, Text } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { classify, clean, survey } from "@domain/writing/lines";
import type { LineType, Survey } from "@domain/writing/lines";

export const ELEMENT_NAMES: Record<LineType, string> = {
  title: "Title page", scene: "Scene", action: "Action", character: "Character", dialogue: "Dialogue", paren: "Aside",
  transition: "Transition", centered: "Centered", section: "Act or section", synopsis: "Synopsis", note: "Note", break: "Page break", blank: "Action",
};
export const FLOW: LineType[] = ["scene", "action", "character", "dialogue", "paren", "transition"];
export const SCENE_START = /^\s*(INT|EXT|EST|I\/E)[. /]/i;

interface Pin { at: number; type: LineType | null }
const pin = StateEffect.define<Pin>({ map: (v, m) => ({ ...v, at: m.mapPos(v.at, -1) }) });

export interface ScriptState extends Survey {
  lines: string[];
  types: LineType[];
  /** Lines whose element the writer chose before typing enough for the format to show it. */
  pins: { at: number; type: LineType }[];
}
function read(doc: Text, pins: ScriptState["pins"]): ScriptState {
  const lines = doc.toJSON();
  const types = classify(lines, new Map(pins.map((p) => [doc.lineAt(p.at).number - 1, p.type])));
  return { lines, types, pins, ...survey(lines, types) };
}
export const lineIndex = (state: EditorState): number => state.doc.lineAt(state.selection.main.head).number - 1;

export const scriptField = StateField.define<ScriptState>({
  create: (state) => read(state.doc, []),
  update(value, tr) {
    let pins = value.pins.map((p) => ({ ...p, at: tr.changes.mapPos(p.at, -1) }));
    let changed = tr.docChanged;
    for (const effect of tr.effects) {
      if (!effect.is(pin)) continue;
      const { at, type } = effect.value;
      pins = pins.filter((p) => p.at !== at);
      if (type) pins.push({ at, type });
      changed = true;
    }
    if (pins.length && (changed || tr.selection)) {
      const on = tr.newDoc.lineAt(tr.newSelection.main.head).number;
      const kept = pins.filter((p) => {
        const line = tr.newDoc.lineAt(p.at);
        return line.from === p.at && (line.number === on || (p.type === "character" && line.length > 0 && line.number + 1 === on));
      });
      changed ||= kept.length !== pins.length;
      pins = kept;
    }
    return changed ? read(tr.newDoc, pins) : value;
  },
});
export const scriptOf = (state: EditorState): ScriptState | undefined => state.field(scriptField, false);
export const typeAt = (state: EditorState, line = lineIndex(state)): LineType => {
  const type = state.field(scriptField).types[line]!;
  return type === "blank" ? "action" : type;
};

const UPPER = new Set<LineType>(["scene", "character", "transition"]);
/** Headings, names, and transitions are stored in capitals, whatever was typed. */
function capitals(state: EditorState, line: number) {
  const l = state.doc.line(line + 1);
  const upper = l.text.toLocaleUpperCase();
  const applies = UPPER.has(state.field(scriptField).types[line]!) && !/^\s*@/.test(l.text) && upper !== l.text && upper.length === l.length;
  return applies ? { from: l.from, to: l.to, insert: upper } : undefined;
}
/** Runs when the cursor leaves a line, so undo always matches what was typed. */
export const tidyOnLeave = EditorView.updateListener.of((u) => {
  if (!u.selectionSet || u.docChanged || u.state.readOnly || !scriptOf(u.state)) return;
  const line = lineIndex(u.startState);
  const fix = line === lineIndex(u.state) ? undefined : capitals(u.state, line);
  if (fix) queueMicrotask(() => { if (u.view.state === u.state) u.view.dispatch({ changes: fix, userEvent: "input" }); });
});

function insertThen(view: EditorView, gap: string, type: LineType | null): true {
  const fix = view.state.selection.main.empty ? capitals(view.state, lineIndex(view.state)) : undefined;
  if (fix) view.dispatch({ changes: fix, selection: { anchor: view.state.selection.main.head } });
  const range = view.state.selection.main;
  const at = range.from + gap.length;
  view.dispatch({
    changes: { from: range.from, to: range.to, insert: gap }, selection: { anchor: at },
    effects: type ? pin.of({ at, type }) : [], scrollIntoView: true, userEvent: "input",
  });
  return true;
}

export function enterKey(view: EditorView): boolean {
  const { state } = view;
  const range = state.selection.main;
  if (!range.empty) return false;
  const line = state.doc.lineAt(range.head);
  const type = state.field(scriptField).types[line.number - 1]!;
  if (type === "title") return insertThen(view, "\n", null);
  if (!line.text.trim()) {
    // An empty speech or name was not wanted: step back to action.
    if (type === "dialogue" || type === "paren" || type === "character") {
      view.dispatch({ changes: { from: line.from, to: line.to, insert: "\n" }, selection: { anchor: line.from + 1 }, scrollIntoView: true, userEvent: "input" });
      return true;
    }
    return startCompletion(view);
  }
  if (type === "paren" && line.text.slice(range.head - line.from).trim() === ")") {
    view.dispatch({ selection: { anchor: line.to } });
    return insertThen(view, "\n", "dialogue");
  }
  if (range.head < line.to) return insertThen(view, type === "dialogue" ? "\n" : "\n\n", null);
  if (type === "paren" && !line.text.trim().endsWith(")")) {
    view.dispatch({ changes: { from: line.to, insert: ")" }, selection: { anchor: line.to + 1 } });
  }
  return type === "character" || type === "paren"
    ? insertThen(view, "\n", "dialogue")
    : insertThen(view, "\n\n", type === "transition" ? "scene" : null);
}

/** Backspace on an empty line removes the whole gap Enter made. */
export function backspaceKey(view: EditorView): boolean {
  const { doc, selection } = view.state;
  const line = doc.lineAt(selection.main.head);
  if (!selection.main.empty || line.length || line.number < 3 || doc.line(line.number - 1).length) return false;
  const before = doc.line(line.number - 2);
  view.dispatch({ changes: { from: before.to, to: line.from }, selection: { anchor: before.to }, userEvent: "delete.backward", scrollIntoView: true });
  return true;
}

/** Turns the current line into another element, with the blank lines and marks the format needs. */
export function setElement(view: EditorView, type: LineType, say: (text: string) => void): boolean {
  const { state } = view;
  const { doc } = state;
  const s = state.field(scriptField);
  const index = lineIndex(state);
  const line = doc.line(index + 1);
  const was = s.types[index]!;
  if (was === "title") {
    say("That’s the title page. Click in the script first.");
    return false;
  }
  let text = line.text.trim() ? clean(was === "blank" ? "action" : was, line.text).trim() : "";
  if (was === "paren") text = text.replace(/^\(|\)$/g, "");
  const above = index > 0 ? doc.line(index) : null;
  const below = index + 2 <= doc.lines ? doc.line(index + 2) : null;
  let [from, before, after] = [line.from, "", ""];
  if (type === "dialogue" || type === "paren") {
    let k = index - 1;
    while (k >= 0 && !s.lines[k]!.trim()) k--;
    if (k < 0 || !["character", "dialogue", "paren"].includes(s.types[k]!)) {
      say("Add a character name first, then their dialogue.");
      return false;
    }
    from = doc.line(k + 1).to;
    before = "\n";
  } else {
    if (above?.text.trim()) before = "\n";
    if (type !== "character" && below?.text.trim() && was !== "action") after = "\n";
  }
  if (UPPER.has(type)) text = text.toLocaleUpperCase();
  let cursorBack = 0;
  switch (type) {
    case "scene": if (text && !SCENE_START.test(text)) text = `.${text}`; break;
    case "transition": if (text && !/^[A-Z0-9 .']+TO:$/.test(text)) text = `> ${text}`; break;
    case "paren": text = `(${text})`; cursorBack = 1; break;
    case "centered": text = `> ${text} <`; cursorBack = 2; break;
    case "note": text = `[[${text}]]`; cursorBack = 2; break;
    case "section": text = `# ${text}`; break;
    case "synopsis": text = `= ${text}`; break;
    case "break": text = "==="; after = "\n\n"; cursorBack = -2; break;
    case "action": if (text && (SCENE_START.test(text) || (/^[^a-z]+$/.test(text) && below?.text.trim()))) text = `!${text}`; break;
    default:
  }
  const at = from + before.length;
  view.dispatch({
    changes: { from, to: line.to, insert: before + text + after }, selection: { anchor: at + text.length - cursorBack },
    effects: pin.of({ at, type: FLOW.includes(type) && type !== "action" ? type : null }), scrollIntoView: true, userEvent: "input",
  });
  view.focus();
  if (!text && (type === "scene" || type === "character")) startCompletion(view);
  return true;
}

/** Tab moves a line through the elements it is likely to be, and fills in the next part of a heading or cue. */
export function tabKey(view: EditorView, direction: 1 | -1, say: (text: string) => void): boolean {
  const { state } = view;
  const line = state.doc.lineAt(state.selection.main.head);
  const type = typeAt(state);
  if (type === "title") return true;
  const atEnd = state.selection.main.head === line.to && line.text.trim() !== "" && line.text.trim() !== "()";
  if (atEnd && direction > 0) {
    if (type === "character") {
      insertThen(view, "\n()", null);
      const head = view.state.selection.main.head;
      view.dispatch({ selection: { anchor: head - 1 }, effects: pin.of({ at: view.state.doc.lineAt(head).from, type: "paren" }) });
      return true;
    }
    if (type === "scene" && !/ - /.test(line.text)) {
      view.dispatch({ changes: { from: line.to, insert: " - " }, selection: { anchor: line.to + 3 }, userEvent: "input" });
      startCompletion(view);
      return true;
    }
  }
  const ring: LineType[] = type === "dialogue" || type === "paren" ? ["dialogue", "paren", "action", "character"] : ["action", "character", "scene", "transition"];
  const next = ring[(Math.max(0, ring.indexOf(type)) + direction + ring.length) % ring.length]!;
  setElement(view, next, say);
  return true;
}

/** Writes each number into its heading (`#12#`), so numbers already sent out never move. Returns what it did. */
export function toggleNumberLock(view: EditorView): "locked" | "unlocked" | "none" {
  const s = view.state.field(scriptField);
  const changes = s.outline.filter((o) => !o.section).flatMap((o): { from: number; to?: number; insert?: string }[] => {
    const line = view.state.doc.line(o.line + 1);
    const own = line.text.match(/\s*#[^#]+#\s*$/);
    if (s.locked) return own ? [{ from: line.from + own.index!, to: line.to }] : [];
    return [{ from: line.to, insert: ` #${o.number}#` }];
  });
  if (!changes.length) return "none";
  view.dispatch({ changes, userEvent: "input" });
  return s.locked ? "unlocked" : "locked";
}

/** Fountain marks a second speaker beside the first with `^`. */
export function dualDialogue(view: EditorView, say: (text: string) => void): void {
  const s = view.state.field(scriptField);
  let line = lineIndex(view.state);
  while (line >= 0 && s.types[line] !== "character") line--;
  let first = line - 1;
  while (first >= 0 && s.types[first] !== "character" && s.types[first] !== "scene") first--;
  if (line < 0 || s.types[first] !== "character") {
    say("Put the cursor in the second of two speeches.");
    return;
  }
  const l = view.state.doc.line(line + 1);
  const mark = l.text.match(/\s*\^\s*$/);
  view.dispatch({ changes: mark ? { from: l.from + mark.index!, to: l.to } : { from: l.to, insert: " ^" }, userEvent: "input" });
}

/** The script with one scene moved past its neighbour, and the line it now starts on. */
export function moveScene(lines: readonly string[], outline: Survey["outline"], line: number, direction: 1 | -1): { text: string; line: number } | undefined {
  const scenes = outline.filter((o) => !o.section);
  const at = scenes.findIndex((o) => o.line === line);
  const other = scenes[at + direction];
  if (at < 0 || !other) return undefined;
  const end = (start: number) => outline.find((o) => o.line > start)?.line ?? lines.length;
  const [first, second] = direction > 0 ? [line, other.line] : [other.line, line];
  const block = (start: number) => {
    const rows = lines.slice(start, end(start));
    while (rows.length && !rows.at(-1)!.trim()) rows.pop();
    return [...rows, ""];
  };
  // An act heading between the two stays where it is.
  const between = lines.slice(end(first), second);
  const [a, b] = [block(first), block(second)];
  const text = [...lines.slice(0, first), ...b, ...between, ...a, ...lines.slice(end(second))].join("\n");
  return { text, line: direction > 0 ? first + b.length + between.length : first };
}
