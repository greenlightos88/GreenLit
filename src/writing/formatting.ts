/** Formatting commands shared by both kinds of document, and Markdown's own keys. */
import { indentLess, indentMore } from "@codemirror/commands";
import { insertNewlineContinueMarkup } from "@codemirror/lang-markdown";
import { EditorSelection } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { scriptOf } from "./screenplay";

export type Style = "bold" | "italic" | "underline" | "strike";
const MARKS: Record<Style, string> = { bold: "**", italic: "*", underline: "_", strike: "~~" };

/** Adds or removes a style around the selection or the word at the cursor. */
export function toggleStyle(view: EditorView, style: Style): true {
  const { state } = view;
  const isScript = scriptOf(state) !== undefined;
  if ((style === "underline" && !isScript) || (style === "strike" && isScript)) return true;
  const mark = MARKS[style];
  const size = mark.length;
  view.dispatch(state.changeByRange((range) => {
    let { from, to } = range;
    if (range.empty) {
      const word = state.wordAt(range.head);
      if (word && word.from < range.head && word.to > range.head) ({ from, to } = word);
    }
    const text = state.sliceDoc(from, to);
    from += text.match(/^\s*/)![0].length;
    if (text.trim()) to -= text.match(/\s*$/)![0].length;
    // A single * beside another * belongs to bold, unless there are three.
    const isMark = (a: number, b: number) => state.sliceDoc(a, b) === mark && (mark !== "*"
      || (state.sliceDoc(a - 1, a) !== "*" && state.sliceDoc(b, b + 1) !== "*")
      || state.sliceDoc(a - 2, a + 1) === "***" || state.sliceDoc(a, b + 2) === "***");
    if (isMark(from - size, from) && isMark(to, to + size)) {
      return {
        changes: [{ from: from - size, to: from }, { from: to, to: to + size }],
        range: range.empty ? EditorSelection.cursor(range.head - size) : EditorSelection.range(from - size, to - size),
      };
    }
    // At the end of styled text the same key steps out of it, so typing carries on plain.
    if (range.empty && state.sliceDoc(range.head, range.head + size) === mark
      && state.sliceDoc(state.doc.lineAt(range.head).from, range.head).split(mark).length % 2 === 0) {
      return { range: EditorSelection.cursor(range.head + size) };
    }
    if (to - from >= 2 * size && state.sliceDoc(from, from + size) === mark && state.sliceDoc(to - size, to) === mark) {
      return { changes: [{ from, to: from + size }, { from: to - size, to }], range: EditorSelection.range(from, to - 2 * size) };
    }
    return {
      changes: [{ from, insert: mark }, { from: to, insert: mark }],
      range: range.empty ? EditorSelection.cursor(range.head + size) : EditorSelection.range(from + size, to + size),
    };
  }), { userEvent: "input", scrollIntoView: true });
  view.focus();
  return true;
}

export type Block = "text" | "h1" | "h2" | "h3" | "list" | "number" | "task" | "quote";
export const BLOCK_NAMES: Record<Block, string> = {
  text: "Text", h1: "Title", h2: "Heading", h3: "Subheading", list: "List", number: "Numbered list", task: "Checklist", quote: "Quote",
};
const BLOCK = /^(\s*)(#{1,6}\s+|>\s?|[-*+]\s+\[[ xX]\]\s+|[-*+]\s+|\d+[.)]\s+)?/;
const PREFIX: Record<Block, string> = { text: "", h1: "# ", h2: "## ", h3: "### ", quote: "> ", list: "- ", number: "1. ", task: "- [ ] " };

export function blockOf(text: string): Block {
  const prefix = text.match(BLOCK)![2] ?? "";
  if (prefix.startsWith("#")) return `h${Math.min(3, prefix.trim().length)}` as Block;
  if (prefix.startsWith(">")) return "quote";
  if (prefix.includes("[")) return "task";
  if (/^\d/.test(prefix)) return "number";
  return prefix ? "list" : "text";
}
export function setBlock(view: EditorView, block: Block): true {
  const { state } = view;
  const range = state.selection.main;
  const [first, last] = [state.doc.lineAt(range.from).number, state.doc.lineAt(range.to).number];
  const all = Array.from({ length: last - first + 1 }, (_, i) => state.doc.line(first + i));
  const lines = all.length > 1 ? all.filter((l) => l.text.trim()) : all;
  const off = lines.every((l) => blockOf(l.text) === block);
  const changes = state.changes(lines.map((l, i) => {
    const m = l.text.match(BLOCK)!;
    return { from: l.from + m[1]!.length, to: l.from + m[0].length, insert: off ? "" : block === "number" ? `${i + 1}. ` : PREFIX[block] };
  }));
  view.dispatch({
    changes, userEvent: "input", scrollIntoView: true,
    selection: range.empty ? { anchor: changes.mapPos(range.head, 1) } : { anchor: changes.mapPos(range.from, -1), head: changes.mapPos(range.to, 1) },
  });
  view.focus();
  return true;
}

export function insertLink(view: EditorView): true {
  const range = view.state.selection.main;
  const text = view.state.sliceDoc(range.from, range.to);
  const isUrl = /^https?:\/\/\S+$/.test(text);
  const link = isUrl ? `[](${text})` : `[${text}](https://)`;
  view.dispatch({
    changes: { from: range.from, to: range.to, insert: link }, userEvent: "input",
    selection: isUrl || !text ? { anchor: range.from + 1 } : { anchor: range.from + text.length + 3, head: range.from + link.length - 1 },
  });
  view.focus();
  return true;
}
/** Puts text on its own lines after the current one. */
export function insertBelow(view: EditorView, text: string, cursorBack = 0): void {
  const line = view.state.doc.lineAt(view.state.selection.main.head);
  const gap = line.text.trim() ? "\n\n" : "";
  view.dispatch({
    changes: { from: line.to, insert: gap + text }, selection: { anchor: line.to + gap.length + text.length - cursorBack }, userEvent: "input", scrollIntoView: true,
  });
  view.focus();
}
export function insertNote(view: EditorView): true {
  const range = view.state.selection.main;
  const text = view.state.sliceDoc(range.from, range.to);
  view.dispatch({
    changes: { from: range.from, to: range.to, insert: `[[${text}]]` },
    selection: { anchor: range.from + 2, head: range.from + 2 + text.length }, userEvent: "input",
  });
  view.focus();
  return true;
}

/** Enter in Markdown carries a list on. On an empty item it steps out one level, then leaves the list. */
export function markdownEnter(view: EditorView): boolean {
  const { state } = view;
  const line = state.doc.lineAt(state.selection.main.head);
  const empty = state.selection.main.empty && line.text.match(/^(\s*)(?:[-*+]|\d+[.)]|>)(?:\s+\[[ xX]\])?\s*$/);
  if (!empty) return insertNewlineContinueMarkup(view);
  if (empty[1] && indentLess(view)) return true;
  const gap = line.number > 1 && state.doc.line(line.number - 1).text.trim() ? "\n" : "";
  view.dispatch({ changes: { from: line.from, to: line.to, insert: gap }, selection: { anchor: line.from + gap.length }, userEvent: "input", scrollIntoView: true });
  return true;
}
export function markdownTab(view: EditorView, direction: 1 | -1): true {
  const line = view.state.doc.lineAt(view.state.selection.main.head).text;
  if (/^\s*([-*+]|\d+[.)])\s/.test(line)) (direction > 0 ? indentMore : indentLess)(view);
  return true;
}
export function toggleTask(view: EditorView): true {
  const line = view.state.doc.lineAt(view.state.selection.main.head);
  const box = line.text.match(/^(\s*[-*+]\s+\[)([ xX])\]/);
  if (!box) return setBlock(view, "task");
  const at = line.from + box[1]!.length;
  view.dispatch({ changes: { from: at, to: at + 1, insert: box[2] === " " ? "x" : " " }, userEvent: "input" });
  return true;
}

/** Keeps headings, lists, links, and emphasis when text is pasted from a word processor. */
export function htmlToMarkdown(html: string): string {
  const wrap = (mark: string, s: string) => (s.trim() ? s.replace(/^(\s*)([\s\S]*?)(\s*)$/, `$1${mark}$2${mark}$3`) : s);
  const walk = (node: Node, depth: number): string => {
    if (node.nodeType === 3) return (node.nodeValue ?? "").replace(/\s+/g, " ");
    if (node.nodeType !== 1) return "";
    const el = node as HTMLElement;
    const tag = el.tagName;
    if (/^(STYLE|SCRIPT|META|TITLE)$/.test(tag)) return "";
    const inner = (d = depth) => [...el.childNodes].map((c) => walk(c, d)).join("");
    if (/^H[1-6]$/.test(tag)) return `\n\n${"#".repeat(Number(tag[1]))} ${inner().replace(/\*\*/g, "").trim()}\n\n`;
    if (tag === "BR") return "\n";
    if (tag === "LI") return `\n${"    ".repeat(Math.max(0, depth - 1))}${el.parentElement?.tagName === "OL" ? "1." : "-"} ${inner().trim()}`;
    if (tag === "UL" || tag === "OL") return `${depth ? "" : "\n\n"}${inner(depth + 1)}${depth ? "" : "\n\n"}`;
    if (tag === "BLOCKQUOTE") return `\n\n> ${inner().trim().replace(/\n+/g, "\n> ")}\n\n`;
    const href = tag === "A" ? el.getAttribute("href") : null;
    if (href && /^https?:/.test(href)) return `[${inner().trim()}](${href})`;
    if (/^(P|DIV|TR)$/.test(tag)) return `\n\n${inner()}\n\n`;
    if ((/^(B|STRONG)$/.test(tag) && el.style.fontWeight !== "normal") || Number(el.style.fontWeight) >= 600) return wrap("**", inner());
    if (/^(I|EM)$/.test(tag) || el.style.fontStyle === "italic") return wrap("*", inner());
    return inner();
  };
  const body = new DOMParser().parseFromString(html, "text/html").body;
  return walk(body, 0).replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

export const markdownPaste = EditorView.domEventHandlers({
  paste(event, view) {
    const text = event.clipboardData?.getData("text/plain").trim() ?? "";
    const html = event.clipboardData?.getData("text/html") ?? "";
    const range = view.state.selection.main;
    if (!range.empty && /^https?:\/\/\S+$/.test(text)) {
      event.preventDefault();
      const label = view.state.sliceDoc(range.from, range.to);
      view.dispatch({
        changes: { from: range.from, to: range.to, insert: `[${label}](${text})` },
        selection: { anchor: range.from + label.length + text.length + 4 }, userEvent: "input.paste",
      });
      return true;
    }
    if (!/<(h[1-6]|b|strong|i|em|li|a|blockquote)\b/i.test(html)) return false;
    const markdown = htmlToMarkdown(html);
    if (!markdown) return false;
    event.preventDefault();
    view.dispatch(view.state.replaceSelection(markdown), { userEvent: "input.paste", scrollIntoView: true });
    return true;
  },
});
