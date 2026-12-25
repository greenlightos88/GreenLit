/** How the text looks while it is written: page breaks, scene numbers, quiet markup, and revision stars. */
import { syntaxTree } from "@codemirror/language";
import { StateEffect, StateField } from "@codemirror/state";
import type { Range } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, WidgetType } from "@codemirror/view";
import type { DecorationSet, ViewUpdate } from "@codemirror/view";
import type { SyntaxNodeRef } from "@lezer/common";
import { changedLines } from "@domain/writing/text";
import { scriptOf } from "./screenplay";

/** The text a revision began from. Lines that differ get a star. */
export const setRevisionBase = StateEffect.define<string | null>();
export const revisionBase = StateField.define<string[] | null>({
  create: () => null,
  update: (value, tr) => {
    for (const e of tr.effects) if (e.is(setRevisionBase)) return e.value === null ? null : e.value.split("\n");
    return value;
  },
});
/** Lines changed since then. Worked out once per document state. */
export const revisionMarks = StateField.define<{ lines: Set<number>; gone: number } | null>({
  create: () => null,
  update(value, tr) {
    const base = tr.state.field(revisionBase);
    if (!base) return null;
    if (value && !tr.docChanged && !tr.effects.some((e) => e.is(setRevisionBase))) return value;
    return changedLines(base, tr.newDoc.toJSON());
  },
});
export const showNumbers = StateEffect.define<boolean>();
const numbersShown = StateField.define<boolean>({
  create: () => true,
  update: (value, tr) => tr.effects.reduce((v, e) => (e.is(showNumbers) ? e.value : v), value),
});

class Checkbox extends WidgetType {
  constructor(readonly checked: boolean, readonly at: number) { super(); }
  eq(other: Checkbox) { return other.checked === this.checked && other.at === this.at; }
  toDOM(view: EditorView) {
    const box = document.createElement("input");
    box.type = "checkbox";
    box.className = "w-box";
    box.checked = this.checked;
    box.setAttribute("aria-label", "Done");
    box.onmousedown = (e) => e.preventDefault();
    box.onclick = (e) => {
      e.preventDefault();
      const at = view.posAtDOM(box);
      view.dispatch({ changes: { from: at + 1, to: at + 2, insert: this.checked ? " " : "x" }, userEvent: "input" });
    };
    return box;
  }
  ignoreEvent() { return false; }
}
class Mark extends WidgetType {
  constructor(readonly text: string, readonly name: string) { super(); }
  eq(other: Mark) { return other.name === this.name; }
  toDOM() {
    const el = document.createElement("span");
    el.className = this.name;
    el.textContent = this.text;
    el.setAttribute("aria-hidden", "true");
    return el;
  }
}
const star = Decoration.widget({ widget: new Mark("*", "w-star"), side: -1 });
const dot = Decoration.replace({ widget: new Mark("•", "w-dot") });
const hidden = Decoration.replace({});
const lineCache = new Map<string, Decoration>();
function line(name: string, attributes?: Record<string, string>): Decoration {
  if (attributes) return Decoration.line({ class: name, attributes });
  const known = lineCache.get(name) ?? Decoration.line({ class: name });
  lineCache.set(name, known);
  return known;
}
const mark = (name: string) => Decoration.mark({ class: name });

const EMPHASIS: [RegExp, string][] = [
  [/(\*\*\*)(?=\S)(.+?)(?<=\S)\1/g, "w-bold w-italic"],
  [/(?<!\*)(\*\*)(?=[^\s*])(.+?)(?<=[^\s*])\1(?!\*)/g, "w-bold"],
  [/(?<!\*)(\*)(?=[^\s*])([^*]+?)(?<=\S)\1(?!\*)/g, "w-italic"],
  [/(_)(?=\S)(.+?)(?<=\S)\1/g, "w-under"],
];
/** The symbol that forces an element. It shows only on the line being edited. */
const FORCED: Record<string, RegExp> = {
  scene: /^\s*\.(?!\.)/, transition: /^\s*>\s*/, centered: /^\s*>\s*/, character: /^\s*@/, action: /^\s*!/,
  section: /^\s*#+\s*/, synopsis: /^\s*=\s*/, note: /^\s*\[\[/,
};
const HINTS: Record<string, string> = { scene: "INT. or EXT.", character: "Character name", dialogue: "Dialogue", transition: "CUT TO:" };

function paint(view: EditorView): DecorationSet {
  const { state } = view;
  const out: Range<Decoration>[] = [];
  const near = (from: number, to: number) => view.hasFocus && state.selection.ranges.some((r) => r.to >= from && r.from <= to);
  const head = state.doc.lineAt(state.selection.main.head);
  // The paragraph being written, for the option that dims everything else.
  let [first, last] = [head.number, head.number];
  if (head.text.trim()) {
    while (first > 1 && state.doc.line(first - 1).text.trim()) first--;
    while (last < state.doc.lines && state.doc.line(last + 1).text.trim()) last++;
  }
  const script = scriptOf(state);
  const numbers = new Map(script && state.field(numbersShown) ? script.outline.map((o) => [o.line, o.number]) : []);
  const starred = state.field(revisionMarks)?.lines;
  /** Markup that shows only while its line is being edited. */
  const quiet = (from: number, to: number, shown: boolean) => {
    if (from < to) out.push((shown ? mark("w-mark") : hidden).range(from, to));
  };

  for (const visible of view.visibleRanges) {
    for (let at = visible.from; at <= visible.to;) {
      const l = state.doc.lineAt(at);
      at = l.to + 1;
      const index = l.number - 1;
      const on = l.number >= first && l.number <= last ? " w-on" : "";
      if (starred?.has(index)) out.push(star.range(l.from));
      if (!script) {
        if (on) out.push(line("w-on").range(l.from));
        continue;
      }
      const type = script.types[index]!;
      const attributes: Record<string, string> = {};
      let name = `sp sp-${type}${on}`;
      if (script.breaks.has(index)) {
        name += " sp-pb";
        attributes["data-page"] = `Page ${script.breaks.get(index)}`;
      }
      if (numbers.get(index)) attributes["data-n"] = numbers.get(index)!;
      if (/^\s*@/.test(l.text)) name += " sp-asis";
      if (l.number === head.number && !l.text.trim() && script.lines.length > 1) {
        attributes["data-hint"] = type === "blank" ? (matchMedia("(pointer:coarse)").matches ? "Action" : "Action. Tab changes the element.") : HINTS[type] ?? "";
      }
      out.push(line(name, Object.keys(attributes).length ? attributes : undefined).range(l.from));
      if (!l.length) continue;
      const editing = near(l.from, l.to);
      if (type === "title") {
        const key = l.text.match(/^[A-Za-z ]+:\s*/);
        if (key) out.push(mark("w-key").range(l.from, l.from + key[0].length));
        continue;
      }
      const forced = FORCED[type] && l.text.match(FORCED[type]);
      if (forced) quiet(l.from, l.from + forced[0].length, editing);
      const own = type === "scene" && l.text.match(/\s*#[^#]+#\s*$/);
      if (own) quiet(l.from + own.index!, l.to, editing);
      if (type === "centered") quiet(l.to - (l.text.match(/\s*<\s*$/)?.[0].length ?? 0), l.to, editing);
      if (type === "note") {
        if (l.text.endsWith("]]")) quiet(l.to - 2, l.to, editing);
      } else {
        for (const n of l.text.matchAll(/\[\[.*?\]\]/g)) out.push(mark("w-note").range(l.from + n.index, l.from + n.index + n[0].length));
      }
      if (!/[*_]/.test(l.text)) continue;
      for (const [pattern, style] of EMPHASIS) {
        for (const m of l.text.matchAll(pattern)) {
          const [from, width, to] = [l.from + m.index, m[1]!.length, l.from + m.index + m[0].length];
          out.push(mark(style).range(from + width, to - width));
          quiet(from, from + width, editing);
          quiet(to - width, to, editing);
        }
      }
    }
    if (!script) syntaxTree(state).iterate({ from: visible.from, to: visible.to, enter: (node) => markdownNode(view, node, visible, near, quiet, out) });
  }
  return Decoration.set(out, true);
}

function markdownNode(
  view: EditorView, node: SyntaxNodeRef, visible: { from: number; to: number },
  near: (from: number, to: number) => boolean, quiet: (from: number, to: number, shown: boolean) => void, out: Range<Decoration>[],
): false | undefined {
  const { state } = view;
  const { name, from, to } = node;
  const l = state.doc.lineAt(from);
  const editing = near(l.from, l.to);
  const parent = node.node.parent;
  const eachLine = (style: string) => {
    for (let at = from; at <= to;) {
      const row = state.doc.lineAt(at);
      if (row.to >= visible.from && row.from <= visible.to) out.push(line(style).range(row.from));
      at = row.to + 1;
    }
  };
  const inline = (style: string, a = from, b = to) => { if (a < b) out.push(mark(style).range(a, b)); };
  const heading = name.match(/^(?:ATX|Setext)Heading(\d)/);
  if (heading) {
    eachLine(`md-h${heading[1]}`);
    return;
  }
  switch (name) {
    case "HeaderMark": quiet(from, parent?.name.startsWith("Setext") ? to : Math.min(l.to, to + 1), editing); break;
    case "Blockquote": eachLine("md-quote"); break;
    case "QuoteMark": quiet(from, Math.min(l.to, to + (state.sliceDoc(to, to + 1) === " " ? 1 : 0)), editing); break;
    case "FencedCode": case "CodeBlock": eachLine("md-code"); break;
    case "Table": eachLine("md-table"); break;
    case "TableHeader": eachLine("md-th"); break;
    case "TableDelimiter": if (to - from > 2) inline("w-mark"); break;
    case "HorizontalRule": eachLine("md-rule"); quiet(from, to, editing); break;
    case "Emphasis": inline("w-italic"); break;
    case "StrongEmphasis": inline("w-bold"); break;
    case "Strikethrough": inline("w-strike"); break;
    case "InlineCode": inline("w-code"); break;
    case "EmphasisMark": case "StrikethroughMark": quiet(from, to, editing); break;
    case "CodeMark": if (parent?.name === "InlineCode") quiet(from, to, editing); else inline("w-mark"); break;
    case "CodeInfo": inline("w-mark"); break;
    case "URL": inline("w-link"); break;
    case "Link": {
      const marks = node.node.getChildren("LinkMark");
      if (node.node.getChild("URL") && marks.length > 1) {
        inline("w-link", marks[0]!.to, marks[1]!.from);
        quiet(marks[0]!.from, marks[0]!.to, editing);
        quiet(marks[1]!.from, to, editing);
      }
      return false;
    }
    case "ListItem": {
      const indent = l.text.match(/^\s*/)![0].length;
      out.push(line("md-item", { style: `--indent:${indent}` }).range(l.from));
      break;
    }
    case "ListMark":
      if (editing || !/[-*+]/.test(state.sliceDoc(from, to))) inline("w-mark w-listmark");
      else if (parent?.getChild("Task")) out.push(hidden.range(from, Math.min(to + 1, l.to)));
      else out.push(dot.range(from, to));
      break;
    case "TaskMarker": {
      const done = /x/i.test(state.sliceDoc(from, to));
      out.push(Decoration.replace({ widget: new Checkbox(done, from) }).range(from, to));
      if (done) inline("w-strike", Math.min(to + 1, l.to), l.to);
      break;
    }
    default:
  }
}

const painter = ViewPlugin.fromClass(class {
  decorations: DecorationSet;
  constructor(view: EditorView) { this.decorations = paint(view); }
  update(u: ViewUpdate) {
    if (u.docChanged || u.viewportChanged || u.selectionSet || u.focusChanged
      || u.transactions.some((t) => t.reconfigured || t.effects.length > 0) || syntaxTree(u.startState) !== syntaxTree(u.state)) {
      this.decorations = paint(u.view);
    }
  }
}, { decorations: (p) => p.decorations });

export const appearance = [revisionBase, revisionMarks, numbersShown, painter];
