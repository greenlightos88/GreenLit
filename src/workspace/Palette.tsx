import { useDeferredValue, useEffect, useRef, useState } from "react";
import { keyName, usePalette } from "./ui";
import type { Destination } from "./ui";

/** Words can be typed in any order, and out-of-order letters still find a title. */
function score(item: Destination, words: string[]): number {
  const label = item.label.toLowerCase();
  const all = `${label} ${item.note?.toLowerCase() ?? ""} ${item.group.toLowerCase()}`;
  if (!words.every((w) => all.includes(w))) return 0;
  return 1 + words.reduce((n, w) => n + (label.startsWith(w) ? 4 : label.includes(` ${w}`) ? 3 : label.includes(w) ? 2 : 0), 0);
}

export function Palette() {
  const open = usePalette((s) => s.open);
  return open ? <PaletteDialog /> : null;
}
function PaletteDialog() {
  const sources = usePalette((s) => s.sources);
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState(0);
  const text = useDeferredValue(query).trim().toLowerCase();
  const dialog = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => { if (!dialog.current!.open) dialog.current!.showModal(); }, []);

  const words = text.split(/\s+/).filter(Boolean);
  const all = Object.values(sources).flatMap((source) => source(text));
  const found = words.length
    ? all.map((item) => ({ item, s: score(item, words) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s).slice(0, 40).map((x) => x.item)
    : all.filter((item, i) => all.slice(0, i).filter((o) => o.group === item.group).length < 8);
  // Groups stay together, in the order their best match came.
  const groups = [...new Set(found.map((f) => f.group))];
  const items = groups.flatMap((g) => found.filter((f) => f.group === g));
  const at = Math.min(chosen, items.length - 1);
  useEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" }); }, [at, items.length]);

  const run = (item?: Destination) => {
    if (!item) return;
    dialog.current?.close();
    item.run();
  };
  return (
    // oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions
    <dialog ref={dialog} className="g-palette" aria-label="Go to anything" onClose={() => usePalette.setState({ open: false })} onClick={(e) => { if (e.target === dialog.current) dialog.current.close(); }}>
      <input
        role="combobox" aria-expanded="true" aria-controls="g-palette-list" aria-activedescendant={at >= 0 ? `g-go-${at}` : undefined} aria-label="Search scenes, people, facts, and actions"
        placeholder="Scene, person, fact, page, or action" value={query} autoComplete="off" spellCheck={false}
        onChange={(e) => { setQuery(e.target.value); setChosen(0); }}
        onKeyDown={(e) => {
          const next = { ArrowDown: at + 1, ArrowUp: at - 1 }[e.key];
          if (next !== undefined) {
            e.preventDefault();
            setChosen((next + items.length) % Math.max(1, items.length));
          } else if (e.key === "Enter") {
            e.preventDefault();
            run(items[at]);
          }
        }}
      />
      <div id="g-palette-list" role="listbox" aria-label="Results" ref={list}>
        {items.map((item, i) => (
          <div key={`${item.group}-${item.id}`}>
            {item.group !== items[i - 1]?.group ? <h3 aria-hidden="true">{item.group}</h3> : null}
            {/* The input keeps focus and handles the keys, as a combobox does. */}
            {/* oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/interactive-supports-focus */}
            <div role="option" id={`g-go-${i}`} aria-selected={i === at} onPointerMove={() => setChosen(i)} onClick={() => run(item)}>
              <span>{item.label}{item.note ? <small>{item.note}</small> : null}</span>{item.shortcut ? <kbd>{keyName(item.shortcut)}</kbd> : null}
            </div>
          </div>
        ))}
        {!items.length ? <p>Nothing matches “{query}”.</p> : null}
      </div>
    </dialog>
  );
}
