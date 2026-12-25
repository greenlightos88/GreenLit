/** Find and replace. Replacing keeps capitals, so a renamed character's cues stay cues. */
import { SearchQuery, closeSearchPanel, findNext, findPrevious, getSearchQuery, setSearchQuery } from "@codemirror/search";
import { undo } from "@codemirror/commands";
import type { EditorView, Panel } from "@codemirror/view";

const matches = (view: EditorView) => {
  const query = getSearchQuery(view.state);
  if (!query.search) return [];
  const found: { from: number; to: number }[] = [];
  const cursor = query.getCursor(view.state);
  for (let next = cursor.next(); !next.done; next = cursor.next()) found.push(next.value);
  return found;
};
function replacement(view: EditorView, { from, to }: { from: number; to: number }) {
  const old = view.state.sliceDoc(from, to);
  const { replace } = getSearchQuery(view.state);
  const shouted = /\p{Lu}.*\p{Lu}/u.test(old) && old === old.toLocaleUpperCase();
  return { from, to, insert: shouted ? replace.toLocaleUpperCase() : replace };
}

export function findPanel(say: (text: string, undo?: () => void) => void) {
  return (view: EditorView): Panel => {
    const dom = document.createElement("form");
    dom.className = "w-find";
    dom.setAttribute("role", "search");
    dom.innerHTML = `
      <div><input name="find" aria-label="Find" placeholder="Find" autocomplete="off" spellcheck="false" main-field="true"><output aria-live="polite"></output>
        <button type="button" name="previous">Previous</button><button type="button" name="next">Next</button>
        <button type="button" name="case" aria-pressed="false" aria-label="Match capitals">Aa</button><button type="button" name="word" aria-pressed="false">Whole words</button>
        <button type="button" name="close">Close</button></div>
      <div><input name="replace" aria-label="Replace with" placeholder="Replace with" autocomplete="off"><button type="button" name="one">Replace</button><button type="button" name="all">Replace all</button></div>`;
    const field = (name: string) => dom.elements.namedItem(name) as HTMLInputElement;
    const button = (name: string) => dom.elements.namedItem(name) as HTMLButtonElement;
    const pressed = (name: string) => button(name).getAttribute("aria-pressed") === "true";
    const out = dom.querySelector("output")!;
    const [find, replace] = [field("find"), field("replace")];
    const initial = getSearchQuery(view.state);
    find.value = initial.search;
    replace.value = initial.replace;
    const commit = () => view.dispatch({
      effects: setSearchQuery.of(new SearchQuery({ search: find.value, replace: replace.value, caseSensitive: pressed("case"), wholeWord: pressed("word"), literal: true })),
    });
    const tally = () => {
      const all = matches(view);
      const { from, to } = view.state.selection.main;
      const at = all.findIndex((m) => m.from === from && m.to === to) + 1;
      out.textContent = !getSearchQuery(view.state).search ? "" : !all.length ? "None" : at ? `${at} of ${all.length}` : `${all.length} found`;
    };
    const close = () => { closeSearchPanel(view); view.focus(); };
    const one = () => {
      const { from, to } = view.state.selection.main;
      if (matches(view).some((m) => m.from === from && m.to === to)) {
        const change = replacement(view, { from, to });
        view.dispatch({ changes: change, selection: { anchor: from + change.insert.length }, userEvent: "input.replace" });
      }
      findNext(view);
    };
    const all = () => {
      const found = matches(view);
      if (!found.length) return;
      view.dispatch({ changes: found.map((m) => replacement(view, m)), userEvent: "input.replace.all" });
      say(`Replaced ${found.length}`, () => undo(view));
    };
    const toggle = (name: string) => { button(name).setAttribute("aria-pressed", String(!pressed(name))); commit(); };
    find.oninput = () => {
      commit();
      if (!find.value) return;
      view.dispatch({ selection: { anchor: view.state.selection.main.from } });
      findNext(view);
    };
    replace.oninput = commit;
    const actions: Record<string, () => void> = {
      previous: () => { findPrevious(view); }, next: () => { findNext(view); }, close, one, all, case: () => toggle("case"), word: () => toggle("word"),
    };
    dom.onclick = (e) => actions[(e.target as HTMLElement).closest("button")?.name ?? ""]?.();
    dom.onsubmit = (e) => e.preventDefault();
    dom.onkeydown = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        close();
      } else if (e.key === "Enter" && e.target instanceof HTMLInputElement) {
        e.preventDefault();
        if (e.target === replace) one();
        else (e.shiftKey ? findPrevious : findNext)(view);
      } else if ((e.metaKey || e.ctrlKey) && e.key === "f") {
        e.preventDefault();
        find.select();
      }
    };
    return { dom, top: true, mount() { find.focus(); find.select(); tally(); }, update(u) { if (u.docChanged || u.selectionSet || u.transactions.some((t) => t.effects.length)) tally(); } };
  };
}
