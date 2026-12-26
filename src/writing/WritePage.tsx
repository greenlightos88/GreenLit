import { Link, useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { useConvex, useConvexConnectionState, useMutation, useQuery } from "convex/react";
import { Fragment, useEffect, useEffectEvent, useRef, useState, useSyncExternalStore } from "react";
import type { ReactNode } from "react";
import { changedLines, hunks } from "@domain/writing/text";
import type { LineType } from "@domain/writing/lines";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { Icon } from "@/components/Icon";
import { setPreference, usePreferences } from "@/workspace/preferences";
import { attempt, Dialog, keyName, Menu, openPalette, plural, say, useDestinations, when } from "@/workspace/ui";
import { Editor } from "./editor";
import type { EditorStatus } from "./editor";
import { copyFormatted, download, FORMATS, pageHtml, printPage, readFile } from "./exports";
import { BLOCK_NAMES } from "./formatting";
import type { Block } from "./formatting";
import { Outline, SceneNotes } from "./Panels";
import { ELEMENT_NAMES, FLOW } from "./screenplay";
import { browserJournal, DocumentSync } from "./sync";
import type { SyncState } from "./sync";

type DocumentId = Id<"writingDocuments">;

export function WritePage() {
  const { projectId, documentId } = useParams({ strict: false }) as { projectId: Id<"projects">; documentId: DocumentId };
  return <Writer key={documentId} projectId={projectId} documentId={documentId} />;
}

const NARROW = "(max-width: 900px)";
const useNarrow = () => useSyncExternalStore((f) => { const m = matchMedia(NARROW); m.addEventListener("change", f); return () => m.removeEventListener("change", f); }, () => matchMedia(NARROW).matches);
const watchNetwork = (f: () => void) => { addEventListener("online", f); addEventListener("offline", f); return () => { removeEventListener("online", f); removeEventListener("offline", f); }; };
const LOADING: SyncState = { phase: "loading", recovered: false, journalled: true, conflicts: [] };

function Writer({ projectId, documentId }: { projectId: Id<"projects">; documentId: DocumentId }) {
  const convex = useConvex();
  const navigate = useNavigate();
  const doc = useQuery(api.writing.getDocument, { documentId });
  const facts = useQuery(api.canon.listCanonObjects, { projectId });
  const base = useQuery(api.writing.getRevision, doc?.marking ? { documentId, number: doc.marking.from } : "skip");
  const updateDocument = useMutation(api.writing.updateDocument);
  const nameRevision = useMutation(api.writing.nameRevision);
  const setMarking = useMutation(api.writing.setMarking);
  const createDocument = useMutation(api.writing.createDocument);
  const connected = useConvexConnectionState().isWebSocketConnected;
  const online = useSyncExternalStore(watchNetwork, () => navigator.onLine) && connected;
  const prefs = usePreferences((s) => s.values);
  const narrow = useNarrow();
  const root = useRef<HTMLDivElement>(null);
  const paper = useRef<HTMLDivElement>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [sync, setSync] = useState<DocumentSync | null>(null);
  const [status, setStatus] = useState<EditorStatus>();
  const [opened, setOpened] = useState(false);
  const [view, setView] = useState<"write" | "read" | { version: number }>("write");
  // On a small screen a panel covers the page, so it is opened for the moment and not remembered.
  const [cover, setCover] = useState<"outline" | "context" | null>(null);
  const [dialog, setDialog] = useState<"name" | "conflict" | "export" | null>(null);
  const saved = useSyncExternalStore(sync?.subscribe ?? (() => () => undefined), () => sync?.getState() ?? LOADING);
  const kind = doc?.kind;
  const script = kind === "screenplay";

  // --- The page itself -------------------------------------------------------
  const known = useEffectEvent(() => ({
    people: facts?.filter((f) => f.kind === "character").map((f) => String(f.name)) ?? [],
    places: facts?.filter((f) => f.kind === "location").map((f) => String(f.name)) ?? [],
  }));
  const openFile = useEffectEvent(async (file: File) => {
    const found = await readFile(file);
    if (typeof found === "string") {
      say(found);
      return;
    }
    const id = await attempt(createDocument({ projectId, title: found.title, kind: found.kind, text: found.text }));
    if (!id) return;
    say(`${found.title} was added to this project.`);
    void navigate({ to: "/p/$projectId/write/$documentId", params: { projectId, documentId: id } });
  });
  const typing = useEffectEvent(() => { if (usePreferences.getState().values.hideWhileTyping) root.current?.setAttribute("data-quiet", "true"); });
  const pageCount = useEffectEvent(() => (status?.survey?.pages ? { pages: status.survey.pages } : {}));
  const options = useEffectEvent(() => ({ spellcheck: prefs.spellcheck, numbers: prefs.numbers, typewriter: prefs.typewriter, smartQuotes: prefs.smartQuotes }));
  useEffect(() => {
    if (!kind || !paper.current) return;
    const release: { current?: () => void } = {};
    // Named so the editor and the sync can refer to each other.
    const page: Editor = new Editor(paper.current, kind, options(), {
      onEdit: (text) => link.edit(text), onView: setStatus, onTyping: () => typing(), onFile: (file) => void openFile(file), say, known: () => known(), keys: [],
    });
    const link: DocumentSync = new DocumentSync({
      load: () => convex.query(api.writing.loadDraft, { documentId }),
      save: (input) => convex.mutation(api.writing.saveDraft, { documentId, ...input, ...pageCount() }),
      keepCopy: (text, label) => convex.mutation(api.writing.keepCopy, { documentId, text, label }),
    }, browserJournal(documentId, release), (text, opening) => {
      page.setText(text, opening);
      if (opening) setOpened(true);
    });
    setEditor(page);
    setSync(link);
    void link.start();
    const leave = () => { if (document.visibilityState === "hidden") void link.flush(); };
    const close = (e: BeforeUnloadEvent) => {
      void link.flush();
      // Only when this device could not keep a safety copy is there anything to lose.
      if (link.dirty && !link.getState().journalled) e.preventDefault();
    };
    const pagehide = () => void link.flush();
    document.addEventListener("visibilitychange", leave);
    addEventListener("beforeunload", close);
    addEventListener("pagehide", pagehide);
    return () => {
      document.removeEventListener("visibilitychange", leave);
      removeEventListener("beforeunload", close);
      removeEventListener("pagehide", pagehide);
      link.dispose();
      release.current?.();
      page.destroy();
      setEditor(null);
      setSync(null);
      setOpened(false);
    };
  }, [kind, documentId, convex]);

  const head = doc?.headVersion ?? 0;
  useEffect(() => { if (sync && head) sync.noticeVersion(head); }, [sync, head]);
  useEffect(() => { editor?.setOptions({ spellcheck: prefs.spellcheck, numbers: prefs.numbers, typewriter: prefs.typewriter, smartQuotes: prefs.smartQuotes }); }, [editor, prefs.spellcheck, prefs.numbers, prefs.typewriter, prefs.smartQuotes]);
  const markedFrom = doc?.marking ? base?.text : null;
  useEffect(() => { if (opened && markedFrom !== undefined) editor?.setRevisionBase(markedFrom); }, [editor, opened, markedFrom]);
  useEffect(() => {
    if (!doc) return;
    document.title = `${doc.title} · GreenLit`;
    return () => { document.title = "GreenLit"; };
  }, [doc?.title]); // oxlint-disable-line react-hooks/exhaustive-deps

  // A link can lead to a scene, or to a passage in it.
  const search = useSearch({ strict: false }) as { scene?: number; quote?: string };
  const arrive = useEffectEvent(() => {
    if (!editor) return;
    const lines = editor.text;
    const scene = search.scene ? status?.survey?.outline.filter((o) => !o.section)[search.scene - 1] : undefined;
    if (search.quote && !lines.includes(search.quote)) say("Those words have changed since.");
    if (scene || search.quote) editor.jump(scene?.line ?? 0, search.quote);
    else if (!narrow) editor.focus();
  });
  const ready = opened && status !== undefined;
  useEffect(() => { if (ready) arrive(); }, [ready, search.scene, search.quote]);

  // --- Moving around ---------------------------------------------------------
  const trail = useRef<{ back: number[]; forward: number[] }>({ back: [], forward: [] });
  const go = (line: number, quote?: string) => {
    if (status) trail.current = { back: [...trail.current.back.slice(-50), status.line], forward: [] };
    setView("write");
    setCover(null);
    // The page must be visible before it can scroll.
    requestAnimationFrame(() => editor?.jump(line, quote));
  };
  const travel = (from: "back" | "forward") => {
    const line = trail.current[from].pop();
    if (line === undefined || !status) return;
    trail.current[from === "back" ? "forward" : "back"].push(status.line);
    editor?.jump(line);
  };
  const outlineOpen = narrow ? cover === "outline" : prefs.outline;
  const contextOpen = narrow ? cover === "context" : prefs.context;
  const toggleOutline = () => (narrow ? setCover(cover === "outline" ? null : "outline") : setPreference({ outline: !prefs.outline }));
  const toggleContext = () => (narrow ? setCover(cover === "context" ? null : "context") : setPreference({ context: !prefs.context }));
  const toggleRead = () => {
    setView(view === "write" ? "read" : "write");
    if (view !== "write") requestAnimationFrame(() => editor?.focus());
  };

  // --- What the menu can do --------------------------------------------------
  const title = doc?.title ?? "";
  const print = () => {
    if (!editor || !kind) return;
    const text = editor.text;
    const marks = script && markedFrom ? changedLines(markedFrom.split("\n"), text.split("\n")).lines : undefined;
    printPage(title, pageHtml(text, kind, { numbers: prefs.numbers, marks }), kind, doc?.marking ? `${doc.marking.name} revision ${new Date().toLocaleDateString()}` : undefined);
  };
  const lock = () => {
    const did = editor?.toggleNumberLock();
    say(did === "locked" ? "Scene numbers are locked. New scenes get numbers like 12A." : did === "unlocked" ? "Scene numbers are unlocked and follow the order again." : "There are no scenes to number yet.");
  };
  const mark = async () => {
    await sync?.flush();
    const on = !doc?.marking;
    const name = await attempt(setMarking({ documentId, on }));
    if (name !== undefined) say(on ? `${name} revision began. Changed lines get a star.` : "Stopped marking changes.");
  };
  const actions = [
    { id: "print", label: "Print or save as PDF", icon: "compile" as const, shortcut: "Mod-P", run: print },
    { id: "export", label: "Download or copy…", icon: "download" as const, run: () => setDialog("export") },
    { id: "name", label: "Save a named version…", icon: "facts" as const, shortcut: "Mod-S", run: () => setDialog("name") },
  ];
  const scriptActions = script ? [
    { id: "mark", label: doc?.marking ? `Mark changes (${doc.marking.name})` : "Mark changes from here", checked: Boolean(doc?.marking), run: () => void mark() },
    { id: "lock", label: "Lock scene numbers", checked: status?.survey?.locked ?? false, run: lock },
  ] : [];
  const titled = editor?.text.startsWith("Title:");
  useDestinations("writer", () => [
    ...(status?.survey?.outline ?? []).map((o) => ({ id: `line-${o.line}`, group: "Scenes", label: o.section ? o.text : `${o.number}. ${o.text}`, note: o.synopsis, run: () => go(o.line) })),
    ...(status?.headings ?? []).map((h) => ({ id: `line-${h.line}`, group: "Headings", label: h.text, run: () => go(h.line) })),
    ...(status?.survey?.speakers ?? []).map((s) => ({ id: `who-${s.name}`, group: "People", label: s.name, note: plural(s.cues, "speech", "speeches"), run: () => go(s.firstLine) })),
    { id: "project", group: "This document", label: `Open ${doc?.projectTitle ?? "the project"}`, run: () => void navigate({ to: "/p/$projectId", params: { projectId } }) },
    ...[...actions, ...scriptActions].map((a) => ({ id: a.id, group: "This document", label: a.label, ...("shortcut" in a ? { shortcut: a.shortcut } : {}), run: a.run })),
    ...(script ? [
      { id: "title", group: "This document", label: "Add a title page", run: () => editor?.addTitlePage(doc!.projectTitle) }, { id: "dual", group: "This document", label: "Two people speak at once", run: () => editor?.dual() },
      { id: "changed", group: "This document", label: "Next marked change", run: () => editor?.nextChange() },
    ] : []),
    { id: "read", group: "View", label: "Read the finished page", shortcut: "Mod-Shift-E", run: toggleRead },
    { id: "outline", group: "View", label: "Outline", shortcut: "Mod-\\", run: toggleOutline }, { id: "notes", group: "View", label: "Story notes", shortcut: "Mod-.", run: toggleContext },
    { id: "dim", group: "View", label: "Dim other paragraphs", shortcut: "Mod-Shift-F", run: () => setPreference({ dimOthers: !prefs.dimOthers }) },
    { id: "bar", group: "View", label: "Formatting buttons", run: () => setPreference({ toolbar: !prefs.toolbar }) }, { id: "find", group: "View", label: "Find and replace", shortcut: "Mod-F", run: () => editor?.find() },
  ]);

  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (e.key === "Escape" && !document.querySelector("dialog[open]")) {
      if (cover) setCover(null);
      else if (view !== "write") toggleRead();
      return;
    }
    if (!(e.metaKey || e.ctrlKey)) return;
    const name = `${e.shiftKey ? "Shift-" : ""}${e.altKey ? "Alt-" : ""}${e.key.length === 1 ? e.key.toLowerCase() : e.key}`;
    const run: Record<string, () => void> = {
      "\\": toggleOutline, ".": toggleContext, "Shift-e": toggleRead, "Shift-f": () => setPreference({ dimOthers: !prefs.dimOthers }), s: () => setDialog("name"), p: print,
      "Alt-ArrowDown": () => editor?.hop(1), "Alt-ArrowUp": () => editor?.hop(-1), "[": () => travel("back"), "]": () => travel("forward"), j: openPalette,
    };
    if (!run[name] || document.querySelector("dialog[open]")) return;
    e.preventDefault();
    e.stopPropagation();
    run[name]();
  });
  useEffect(() => {
    // Before the editor, which has its own use for some of these keys.
    const keys = (e: KeyboardEvent) => onKey(e);
    addEventListener("keydown", keys, true);
    let [x, y] = [0, 0];
    const show = (e: PointerEvent) => {
      if (Math.hypot(e.clientX - x, e.clientY - y) < 6) return;
      [x, y] = [e.clientX, e.clientY];
      root.current?.removeAttribute("data-quiet");
    };
    addEventListener("pointermove", show);
    // iOS keeps the page its full height behind the keyboard, so the bar is lifted above it.
    const viewport = window.visualViewport;
    const fit = () => root.current?.style.setProperty("--kb", `${Math.max(0, innerHeight - (viewport?.height ?? innerHeight) - (viewport?.offsetTop ?? 0))}px`);
    viewport?.addEventListener("resize", fit);
    return () => {
      removeEventListener("keydown", keys, true);
      removeEventListener("pointermove", show);
      viewport?.removeEventListener("resize", fit);
    };
  }, []);

  if (doc === undefined) return <div className="writer"><p className="w-none" role="status">Opening…</p></div>;
  const page = status?.survey?.pageAt[status.line];
  const elements: { id: LineType | Block; label: string; key: string }[] = script
    ? FLOW.map((t, i) => ({ id: t, label: ELEMENT_NAMES[t], key: `Mod-Alt-${i + 1}` }))
    : (["h1", "h2", "h3", "list", "task", "quote", "text"] as const).map((b, i) => ({ id: b, label: BLOCK_NAMES[b], key: `Mod-Alt-${b === "text" ? 0 : i + 1}` }));
  const styles = [["bold", "Bold", "Mod-B"], ["italic", "Italic", "Mod-I"], ["underline", "Underline", "Mod-U"]] as const;
  const current = status ? (script ? ELEMENT_NAMES[status.element as LineType] : BLOCK_NAMES[status.element as Block]) : "";

  return (
    <div
      ref={root} className="writer" data-kind={kind} data-outline={outlineOpen} data-context={contextOpen} data-dim={prefs.dimOthers} data-toolbar={prefs.toolbar} data-view={view === "write" ? "write" : "read"}
      style={{ "--size": prefs.textSize / 100 } as React.CSSProperties}
    >
      <header className="w-bar">
        <Link to="/p/$projectId" params={{ projectId }} className="g-icon" aria-label={`Back to ${doc.projectTitle}`} title={doc.projectTitle}><Icon name="back" /></Link>
        <button type="button" className="g-icon" aria-label="Outline" title={`Outline (${keyName("Mod-\\")})`} aria-pressed={outlineOpen} onClick={toggleOutline}><Icon name="panel-left" /></button>
        <input
          key={doc.title} className="w-title" aria-label="Document title" defaultValue={doc.title} maxLength={160} spellCheck={false}
          onKeyDown={(e) => { if (e.key === "Enter") { e.currentTarget.blur(); editor?.focus(); } }}
          onBlur={(e) => { const t = e.target.value.trim(); if (t && t !== doc.title) void attempt(updateDocument({ documentId, title: t })); else e.target.value = doc.title; }}
        />
        <SaveState state={saved} online={online} />
        <div className="g-top-right">
          <button type="button" className="g-icon w-wide" aria-label="Go to anything" title={`Go to (${keyName("Mod-K")})`} onClick={openPalette}><Icon name="search" /></button>
          <button type="button" className="g-button quiet" aria-pressed={view !== "write"} onClick={toggleRead}>{view === "write" ? "Read" : "Write"}</button>
          {script ? <button type="button" className="g-icon" aria-label="Story notes" title={`Story notes (${keyName("Mod-.")})`} aria-pressed={contextOpen} onClick={toggleContext}><Icon name="panel-right" /></button> : null}
          <Menu label="More" items={[
            ...actions, "-", ...scriptActions, script && !titled && { label: "Add a title page", run: () => editor?.addTitlePage(doc.projectTitle) }, script && "-",
            narrow && { label: "Go to anything", icon: "search" as const, run: openPalette }, { label: "Find and replace", icon: "search" as const, shortcut: "Mod-F", run: () => editor?.find() },
            { label: "Writing settings", icon: "settings" as const, run: () => void navigate({ to: "/settings", hash: "writing" }) },
          ]}><Icon name="more" /></Menu>
        </div>
      </header>
      <Alerts state={saved} onCompare={() => setDialog("conflict")} onDismiss={() => sync?.dismissRecovery()} />
      <div className="w-body">
        {outlineOpen ? <Outline status={status} documentId={documentId} script={script} onJump={go} onMove={(l, d) => editor?.moveScene(l, d)} onVersion={(version) => { setCover(null); setView({ version }); }} onClose={toggleOutline} /> : null}
        <div className="w-page" ref={paper} hidden={view !== "write"} />
        {view !== "write" ? (
          <div className="w-read">
            {view === "read" ? <article className={`paper ${kind}`} dangerouslySetInnerHTML={{ __html: editor && kind ? pageHtml(editor.text, kind, { numbers: prefs.numbers }) : "" }} />
              : <Version key={view.version} documentId={documentId} number={view.version} current={editor?.text ?? ""} script={script} numbers={prefs.numbers} flush={() => sync?.flush() ?? Promise.resolve()} head={head} onClose={() => setView("write")} />}
          </div>
        ) : null}
        {contextOpen && script ? <SceneNotes status={status} projectId={projectId} documentId={documentId} onClose={toggleContext} /> : null}
      </div>
      <footer className="w-foot">
        <Menu label={`Element: ${current}`} className="g-button quiet small w-element" up items={[
          ...elements.map((x) => ({ label: x.label, shortcut: x.key, checked: status?.element === x.id, run: () => { editor?.setElement(x.id); editor?.focus(); } })), "-" as const,
          ...styles.map(([s, label, shortcut]) => ({ label, shortcut, run: () => { editor?.style(s); editor?.focus(); } })),
        ]}>{current}<Icon name="down" /></Menu>
        <Toolbar editor={editor} status={status} elements={elements} />
        <span className="w-stat">{script && page ? `Page ${page} of ${status!.survey!.pages}` : plural(doc.words, "word")}</span>
      </footer>
      {dialog === "name" ? <NameVersion onClose={() => setDialog(null)} onSave={async (label) => { await sync?.flush(); if (await attempt(nameRevision({ documentId, label }))) say(`Saved as “${label}”.`); }} /> : null}
      {dialog === "conflict" && sync ? <Conflict state={saved} onChoose={(c) => { setDialog(null); void sync.resolve(c); }} onClose={() => setDialog(null)} /> : null}
      {dialog === "export" && editor && kind ? (
        <Dialog title="Download or copy" onClose={() => setDialog(null)}>
          <ul className="rows">
            {FORMATS[kind].map((f) => <li key={f.id}><span className="what"><strong>{f.label}</strong><small>{f.note}</small></span><button type="button" className="g-button small" onClick={() => download(f.id, title, editor.text, kind, prefs.numbers)}>Download</button></li>)}
            <li><span className="what"><strong>Formatted text</strong><small>For an email or a document</small></span><button type="button" className="g-button small" onClick={async () => { if (await attempt(copyFormatted(editor.text, kind).then(() => true))) say("Copied."); }}>Copy</button></li>
            <li><span className="what"><strong>PDF</strong><small>Choose “Save as PDF” in the print window</small></span><button type="button" className="g-button small" onClick={print}>Print</button></li>
          </ul>
        </Dialog>
      ) : null}
    </div>
  );
}

function SaveState({ state, online }: { state: SyncState; online: boolean }) {
  const { phase, journalled } = state;
  const text = phase === "loading" ? "" : phase === "conflict" ? "Not saved yet" : phase === "saved" ? "Saved"
    : online && phase === "unsaved" ? "Saving…" : journalled ? "Saved on this device" : "Not saved";
  return <span className="w-save" role="status" data-bad={phase === "conflict" || (!journalled && phase !== "saved")}>{text}</span>;
}

function Alerts({ state, onCompare, onDismiss }: { state: SyncState; onCompare: () => void; onDismiss: () => void }) {
  if (state.phase === "conflict") return <div className="w-alert" role="alert">Someone changed the same lines on another device. <button type="button" onClick={onCompare}>Compare and choose</button></div>;
  if (state.phase === "failed") return <div className="w-alert bad" role="alert">{state.error} {state.journalled ? "Your words are safe on this device, and we keep trying." : "Copy your words somewhere safe."}</div>;
  if (!state.journalled) return <div className="w-alert bad" role="alert">This browser is not letting us keep a safety copy. Stay online until it says Saved.</div>;
  if (state.recovered) return <div className="w-alert" role="status">Words from an interrupted session were put back. <button type="button" onClick={onDismiss}>OK</button></div>;
  return null;
}

function Toolbar({ editor, status, elements }: { editor: Editor | null; status?: EditorStatus; elements: { id: LineType | Block; label: string }[] }) {
  // Pressing a button must not take the cursor, or the phone keyboard, away from the page.
  const hold = (e: React.PointerEvent | React.MouseEvent) => e.preventDefault();
  const button = (label: string, run: () => void, face: ReactNode, off = false, on?: boolean) => (
    <button key={label} type="button" aria-label={label} title={label} disabled={off} aria-pressed={on} onMouseDown={hold} onClick={run}>{face}</button>
  );
  return (
    <div className="w-tools" role="toolbar" aria-label="Formatting">
      {button("Undo", () => editor?.undo(), <Icon name="undo" />, !status?.canUndo)}{button("Redo", () => editor?.redo(), <Icon name="redo" />, !status?.canRedo)}
      <i />
      {elements.map((x) => button(x.label, () => editor?.setElement(x.id), x.label, false, status?.element === x.id))}
      <i />
      {button("Bold", () => editor?.style("bold"), <b>B</b>)}{button("Italic", () => editor?.style("italic"), <em>I</em>)}{button("Underline", () => editor?.style("underline"), <u>U</u>)}
    </div>
  );
}

function NameVersion({ onSave, onClose }: { onSave: (label: string) => Promise<void>; onClose: () => void }) {
  const [label, setLabel] = useState("");
  return (
    <Dialog title="Save a named version" onClose={onClose}>
      <form style={{ display: "grid", gap: 14 }} onSubmit={(e) => { e.preventDefault(); if (label.trim()) void onSave(label.trim()).then(onClose); }}>
        <p className="dim">Every version is kept anyway. A name makes this one easy to find.</p>
        {/* The dialog exists only to fill in this one field. */}
        {/* oxlint-disable-next-line jsx-a11y/no-autofocus */}
        <label className="g-field"><span>Name</span><input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="First draft" autoFocus maxLength={120} /></label>
        <div className="g-actions"><button type="submit" className="g-button main" disabled={!label.trim()}>Save</button></div>
      </form>
    </Dialog>
  );
}

function Conflict({ state, onChoose, onClose }: { state: SyncState; onChoose: (choice: "mine" | "theirs") => void; onClose: () => void }) {
  return (
    <Dialog title="Which wording do you want?" onClose={onClose} wide>
      <p className="dim">Everything else was combined. The wording you don’t choose is kept in Versions.</p>
      {state.conflicts.map((c, i) => (
        <div className="versus" key={i}>
          <div><h4>This device</h4><p className="w-wording">{c.mine || <em>Removed</em>}</p></div><div><h4>The other device</h4><p className="w-wording">{c.theirs || <em>Removed</em>}</p></div>
        </div>
      ))}
      <div className="g-actions">
        <button type="button" className="g-button main" onClick={() => onChoose("mine")}>Keep this device’s</button>
        <button type="button" className="g-button main" onClick={() => onChoose("theirs")}>Keep the other device’s</button>
      </div>
    </Dialog>
  );
}

function Version({ documentId, number, current, script, numbers, flush, head, onClose }: {
  documentId: DocumentId; number: number; current: string; script: boolean; numbers: boolean; flush: () => Promise<void>; head: number; onClose: () => void;
}) {
  const revision = useQuery(api.writing.getRevision, { documentId, number });
  const restore = useMutation(api.writing.restoreRevision);
  const convex = useConvex();
  const [compare, setCompare] = useState(false);
  if (!revision) return <p className="w-none" role="status">{revision === null ? "That version was not found." : "Loading…"}</p>;
  const back = async (to: number, version: number) => attempt(restore({ documentId, number: to, baseVersion: version }));
  const bring = async () => {
    await flush();
    const latest = await attempt(convex.query(api.writing.getDocument, { documentId }));
    const done = await back(number, latest?.headVersion ?? head);
    if (!done) return;
    onClose();
    say(`Version ${number} is back. What you had is kept too.`, () => void back(done.before, done.version));
  };
  return (
    <>
      <div className="w-old">
        <span><strong>Version {number}</strong> {revision.label ? `${revision.label}, ` : ""}{when(revision.createdAt)}</span>
        <button type="button" className="g-button small" aria-pressed={compare} onClick={() => setCompare(!compare)}>{compare ? "Show the page" : "Compare with now"}</button>
        <button type="button" className="g-button small" disabled={revision.text === current} onClick={() => void bring()}>Go back to this</button>
        <button type="button" className="g-icon" aria-label="Close version" onClick={onClose}><Icon name="close" /></button>
      </div>
      {compare ? <Compare before={revision.text} after={current} /> : <article className={`paper ${script ? "screenplay" : "markdown"}`} dangerouslySetInnerHTML={{ __html: pageHtml(revision.text, script ? "screenplay" : "markdown", { numbers }) }} />}
    </>
  );
}
function Compare({ before, after }: { before: string; after: string }) {
  const [a, b] = [before.split("\n"), after.split("\n")];
  const changes = hunks(a, b);
  if (!changes.length) return <p className="w-none">Nothing has changed since this version.</p>;
  return (
    <div className="diff w-diff">
      {changes.map((h, i) => (
        <Fragment key={i}>
          <span className="gap">Line {h.bFrom + 1}</span>
          {h.bFrom > 0 && b[h.bFrom - 1]!.trim() ? <span>{b[h.bFrom - 1]}</span> : null}
          {a.slice(h.aFrom, h.aTo).map((l, k) => <del key={`a${k}`}>{l}</del>)}{b.slice(h.bFrom, h.bTo).map((l, k) => <ins key={`b${k}`}>{l}</ins>)}
        </Fragment>
      ))}
    </div>
  );
}
