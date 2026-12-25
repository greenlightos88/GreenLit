/** The writing surface. React owns everything around it and talks to it through `Editor`. */
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, redo, redoDepth, undo, undoDepth } from "@codemirror/commands";
import { deleteMarkupBackward, markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { indentUnit } from "@codemirror/language";
import { findNext, findPrevious, openSearchPanel, search } from "@codemirror/search";
import { Annotation, Compartment, EditorState, Prec, Transaction } from "@codemirror/state";
import type { Extension } from "@codemirror/state";
import { EditorView, dropCursor, keymap, placeholder } from "@codemirror/view";
import type { KeyBinding } from "@codemirror/view";
import type { LineType, Survey } from "@domain/writing/lines";
import type { DocumentKind } from "@domain/writing/scenes";
import { textChanges } from "@domain/writing/text";
import { appearance, revisionMarks, setRevisionBase, showNumbers } from "./appearance";
import { findPanel } from "./find";
import { blockOf, insertBelow, insertLink, insertNote, markdownEnter, markdownPaste, markdownTab, setBlock, toggleStyle, toggleTask } from "./formatting";
import type { Block, Style } from "./formatting";
import { backspaceKey, dualDialogue, enterKey, lineIndex, moveScene, scriptField, scriptOf, setElement, tabKey, tidyOnLeave, toggleNumberLock, typeAt } from "./screenplay";
import { suggest } from "./suggestions";
import type { KnownNames } from "./suggestions";

export interface EditorOptions { spellcheck: boolean; numbers: boolean; typewriter: boolean; smartQuotes: boolean }
export interface Heading { line: number; level: number; text: string }
/** What the controls around the page need to know. */
export interface EditorStatus {
  line: number;
  element: LineType | Block;
  canUndo: boolean;
  canRedo: boolean;
  selected: boolean;
  survey?: Survey;
  headings: Heading[];
  revision: { lines: number; gone: number } | null;
}
export interface Hooks {
  /** The writer changed the text. Not called for text put in by `setText`. */
  onEdit(text: string): void;
  onView(view: EditorStatus): void;
  onTyping(): void;
  onFile(file: File): void;
  say(text: string, undo?: () => void): void;
  known(): KnownNames;
  /** Shortcuts that belong to the page, not the text. */
  keys: KeyBinding[];
}

/** Marks text that came from the server, so it is not sent back or undone by mistake. */
const fromServer = Annotation.define<boolean>();

export class Editor {
  readonly view: EditorView;
  private readonly contentAttributes = new Compartment();
  private readonly behaviour = new Compartment();
  private readonly locked = new Compartment();
  private frame = 0;
  private headingsOf?: { doc: unknown; list: Heading[] };

  constructor(parent: HTMLElement, private readonly kind: DocumentKind, private options: EditorOptions, private readonly hooks: Hooks) {
    this.view = new EditorView({ parent, state: EditorState.create({ extensions: this.extensions() }) });
    this.view.dispatch({ effects: showNumbers.of(options.numbers) });
  }

  private extensions(): Extension {
    const { kind, hooks } = this;
    const say = hooks.say;
    const isScript = kind === "screenplay";
    const elements: [string, LineType, Block][] = [
      ["1", "scene", "h1"], ["2", "action", "h2"], ["3", "character", "h3"], ["4", "dialogue", "list"], ["5", "paren", "task"], ["6", "transition", "quote"], ["0", "action", "text"],
    ];
    const style = (s: Style) => () => toggleStyle(this.view, s);
    const keys: KeyBinding[] = [
      { key: "Mod-b", run: style("bold") }, { key: "Mod-i", run: style("italic") }, { key: "Mod-u", run: style("underline") }, { key: "Mod-Shift-x", run: style("strike") },
      { key: "Mod-Shift-m", run: (v) => isScript && insertNote(v) },
      { key: "Mod-k", run: (v) => !isScript && !v.state.selection.main.empty && insertLink(v) },
      { key: "Mod-f", run: openSearchPanel }, { key: "Mod-g", run: findNext, shift: findPrevious },
      { key: "Mod-Enter", run: (v) => !isScript && toggleTask(v) },
      ...elements.map(([key, element, block]) => ({ key: `Mod-Alt-${key}`, run: () => { this.setElement(isScript ? element : block); return true; } })),
      { key: "Tab", run: (v) => (isScript ? tabKey(v, 1, say) : markdownTab(v, 1)), shift: (v) => (isScript ? tabKey(v, -1, say) : markdownTab(v, -1)) },
      {
        key: "Enter", run: (v) => (isScript ? enterKey(v) : markdownEnter(v)),
        shift: (v) => { v.dispatch(v.state.replaceSelection("\n"), { scrollIntoView: true, userEvent: "input" }); return true; },
      },
      { key: "Backspace", run: (v) => (isScript ? backspaceKey(v) : deleteMarkupBackward(v)) },
    ];
    return [
      history(), Prec.high(keymap.of([...hooks.keys, ...keys])),
      keymap.of([...closeBracketsKeymap, ...completionKeymap, ...historyKeymap, ...defaultKeymap]),
      Prec.highest(autocompletion({ override: [suggest(hooks.known, say)], icons: false, maxRenderedOptions: 30, activateOnTypingDelay: 40 })),
      EditorState.languageData.of(() => [{ closeBrackets: { brackets: ["(", "["] } }]), closeBrackets(),
      search({ top: true, createPanel: findPanel(say) }), dropCursor(), EditorView.lineWrapping, indentUnit.of("    "), EditorState.allowMultipleSelections.of(true),
      isScript
        ? [scriptField, tidyOnLeave, placeholder("Start with INT. or EXT., or just describe what we see.")]
        : [markdown({ base: markdownLanguage, addKeymap: false }), markdownPaste, placeholder("Start writing. Type / for headings, lists, and more.")],
      appearance,
      this.locked.of(EditorState.readOnly.of(false)), this.contentAttributes.of(this.attributes()), this.behaviour.of(this.behaviours()),
      EditorView.domEventHandlers({
        drop: (event) => {
          const file = event.dataTransfer?.files[0];
          if (!file) return false;
          event.preventDefault();
          hooks.onFile(file);
          return true;
        },
      }),
      EditorView.updateListener.of((u) => {
        if (u.docChanged && !u.transactions.some((t) => t.annotation(fromServer))) hooks.onEdit(u.state.doc.toString());
        if (u.transactions.some((t) => t.isUserEvent("input") || t.isUserEvent("delete"))) hooks.onTyping();
        if (u.docChanged || u.selectionSet || u.focusChanged || u.transactions.length) this.report();
      }),
    ];
  }
  private attributes(): Extension {
    return EditorView.contentAttributes.of({
      "aria-label": `${this.kind === "screenplay" ? "Screenplay" : "Markdown document"}. Press Escape, then Tab, to leave the editor.`,
      spellcheck: String(this.options.spellcheck), autocorrect: this.options.spellcheck ? "on" : "off", autocapitalize: "sentences", "data-gramm": "false", tabindex: "0",
    });
  }
  private behaviours(): Extension {
    const { typewriter, smartQuotes } = this.options;
    return [
      typewriter ? EditorState.transactionExtender.of((t) => (t.docChanged || (t.isUserEvent("select") && !t.isUserEvent("select.pointer"))
        ? { effects: EditorView.scrollIntoView(t.newSelection.main.head, { y: "center" }) } : null)) : [],
      smartQuotes && this.kind === "markdown" ? EditorView.inputHandler.of((v, from, to, text) => {
        if (text !== '"' && text !== "'") return false;
        const before = v.state.sliceDoc(from - 1, from);
        const opening = !before || /[\s([{“‘—*_]/.test(before);
        v.dispatch({ changes: { from, to, insert: text === '"' ? (opening ? "“" : "”") : opening ? "‘" : "’" }, selection: { anchor: from + 1 }, userEvent: "input.type" });
        return true;
      }) : [],
    ];
  }

  private report() {
    cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(() => {
      const { state } = this.view;
      const script = scriptOf(state);
      const line = lineIndex(state);
      const marks = state.field(revisionMarks);
      this.hooks.onView({
        line, element: script ? typeAt(state, line) : blockOf(state.doc.line(line + 1).text), canUndo: undoDepth(state) > 0, canRedo: redoDepth(state) > 0,
        selected: !state.selection.main.empty, survey: script, headings: script ? [] : this.headings(), revision: marks && { lines: marks.lines.size, gone: marks.gone },
      });
    });
  }
  private headings(): Heading[] {
    const { doc } = this.view.state;
    if (this.headingsOf?.doc === doc) return this.headingsOf.list;
    let fenced = false;
    const list = doc.toJSON().flatMap((text, line) => {
      if (/^\s*(```|~~~)/.test(text)) fenced = !fenced;
      const m = fenced ? null : text.match(/^(#{1,4})\s+(.+?)\s*#*$/);
      return m ? [{ line, level: m[1]!.length, text: m[2]!.replace(/[*_`]/g, "") }] : [];
    });
    this.headingsOf = { doc, list };
    return list;
  }

  get text(): string { return this.view.state.doc.toString(); }
  /** Puts in text from the server, changing only the lines that differ, so the cursor and scroll stay put. */
  setText(text: string, opening = false): void {
    const { doc } = this.view.state;
    if (doc.toString() === text) return;
    const changes = opening ? { from: 0, to: doc.length, insert: text } : textChanges(doc.toString(), text);
    this.view.dispatch({ changes, annotations: [fromServer.of(true), Transaction.addToHistory.of(false)] });
    if (opening) this.view.dispatch({ selection: { anchor: 0 } });
  }
  setOptions(options: EditorOptions): void {
    this.options = options;
    this.view.dispatch({ effects: [this.contentAttributes.reconfigure(this.attributes()), this.behaviour.reconfigure(this.behaviours()), showNumbers.of(options.numbers)] });
  }
  setReadOnly(readOnly: boolean): void { this.view.dispatch({ effects: this.locked.reconfigure(EditorState.readOnly.of(readOnly)) }); }
  setRevisionBase(text: string | null): void { this.view.dispatch({ effects: setRevisionBase.of(text) }); }
  setElement(element: LineType | Block): void {
    if (this.kind === "screenplay") setElement(this.view, element as LineType, this.hooks.say);
    else setBlock(this.view, element as Block);
  }
  style(style: Style): void { toggleStyle(this.view, style); }
  link(): void { insertLink(this.view); }
  insert(text: string, cursorBack?: number): void { insertBelow(this.view, text, cursorBack); }
  dual(): void { dualDialogue(this.view, this.hooks.say); }
  toggleNumberLock(): ReturnType<typeof toggleNumberLock> { return toggleNumberLock(this.view); }
  addTitlePage(title: string): void {
    const text = `Title: ${title}\nCredit: written by\nAuthor: \nDraft date: ${new Date().toLocaleDateString()}\nContact: \n\n`;
    this.view.dispatch({ changes: { from: 0, insert: text }, selection: { anchor: text.indexOf("Author: ") + 8 }, scrollIntoView: true, userEvent: "input" });
    this.view.focus();
  }
  undo(): void { undo(this.view); }
  redo(): void { redo(this.view); }
  find(): void { openSearchPanel(this.view); }
  focus(): void { this.view.focus(); }

  /** Goes to a line, or to a passage inside the scene that starts there. */
  jump(line: number, quote?: string): void {
    const { doc } = this.view.state;
    const from = doc.line(Math.min(line + 1, doc.lines)).from;
    const at = quote ? doc.sliceString(from).indexOf(quote) : -1;
    const range = at >= 0 ? { anchor: from + at, head: from + at + quote!.length } : { anchor: from };
    this.view.dispatch({ selection: range, effects: EditorView.scrollIntoView(range.anchor, { y: at >= 0 ? "center" : "start", yMargin: 60 }) });
    this.view.focus();
  }
  /** Moves the scene that starts on a line past its neighbour. One undo takes it back. */
  moveScene(line: number, direction: 1 | -1): void {
    const script = scriptOf(this.view.state);
    const moved = script && moveScene(script.lines, script.outline, line, direction);
    if (!moved) return;
    this.view.dispatch({ changes: textChanges(this.text, moved.text), userEvent: "input.move" });
    const at = this.view.state.doc.line(moved.line + 1).from;
    this.view.dispatch({ selection: { anchor: at }, effects: EditorView.scrollIntoView(at, { y: "start", yMargin: 60 }) });
  }
  /** The next or previous scene, or heading in Markdown. */
  hop(direction: 1 | -1): void {
    const here = lineIndex(this.view.state);
    const lines = scriptOf(this.view.state)?.outline.filter((o) => !o.section).map((o) => o.line) ?? this.headings().map((h) => h.line);
    const next = direction > 0 ? lines.find((l) => l > here) : lines.findLast((l) => l < here);
    if (next === undefined) this.hooks.say(direction > 0 ? "That’s the last one." : "That’s the first one.");
    else this.jump(next);
  }
  nextChange(): void {
    const lines = [...(this.view.state.field(revisionMarks)?.lines ?? [])].sort((a, b) => a - b);
    const starts = lines.filter((l, i) => lines[i - 1] !== l - 1 && lines[i - 1] !== l - 2);
    const here = lineIndex(this.view.state);
    const next = starts.find((l) => l > here) ?? starts[0];
    if (next === undefined) this.hooks.say("Nothing has changed since this revision began.");
    else this.jump(next);
  }
  destroy(): void {
    cancelAnimationFrame(this.frame);
    this.view.destroy();
  }
}
