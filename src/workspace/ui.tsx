/** Small shared pieces: messages, dialogs, menus, and the "Go to" registry. */
import { useEffect, useId, useRef, useState } from "react";
import type { ReactNode, RefObject } from "react";
import { create } from "zustand";
import { Icon } from "@/components/Icon";
import type { IconName } from "@/components/Icon";
import { message } from "@/writing/sync";

const isMac = /Mac|iP(hone|ad)/.test(navigator.platform);
/** `Mod-Shift-e` as this computer writes it. */
export const keyName = (key: string): string =>
  key.split("-").map((k) => ({ Mod: isMac ? "⌘" : "Ctrl", Alt: isMac ? "⌥" : "Alt", Shift: isMac ? "⇧" : "Shift", ArrowDown: "↓", ArrowUp: "↑" })[k] ?? k.toUpperCase()).join(isMac ? "" : "+");

interface Toast { id: number; text: string; undo?: () => void; bad?: boolean }
const useToast = create<{ toast: Toast | null }>(() => ({ toast: null }));
let count = 0;
export function say(text: string, undo?: () => void): void {
  useToast.setState({ toast: { id: ++count, text, ...(undo ? { undo } : {}) } });
}
/** Runs a server action. A failure is shown in the server's own plain words. */
export async function attempt<T>(action: Promise<T>): Promise<T | undefined> {
  try {
    return await action;
  } catch (error) {
    useToast.setState({ toast: { id: ++count, text: message(error), bad: true } });
    return undefined;
  }
}
export function Toasts() {
  const toast = useToast((s) => s.toast);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => useToast.setState({ toast: null }), toast.undo || toast.bad ? 9_000 : 4_000);
    return () => clearTimeout(timer);
  }, [toast]);
  return (
    <div className="g-toasts" role="status">
      {toast ? (
        <div key={toast.id} className={toast.bad ? "g-toast bad" : "g-toast"}>
          <span>{toast.text}</span>
          {toast.undo ? <button type="button" onClick={() => { toast.undo!(); useToast.setState({ toast: null }); }}>Undo</button> : null}
          <button type="button" aria-label="Dismiss" onClick={() => useToast.setState({ toast: null })}><Icon name="close" /></button>
        </div>
      ) : null}
    </div>
  );
}

export function Dialog({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const dialog = ref.current!;
    if (!dialog.open) dialog.showModal();
  }, []);
  return (
    // Closing by the backdrop is a shortcut for the Close button and Escape.
    // oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions
    <dialog ref={ref} className={wide ? "g-dialog wide" : "g-dialog"} aria-labelledby={id} onClose={onClose} onClick={(e) => { if (e.target === ref.current) ref.current.close(); }}>
      <div className="g-dialog-body">
        <header><h2 id={id}>{title}</h2><button type="button" className="g-icon" aria-label="Close" onClick={() => ref.current?.close()}><Icon name="close" /></button></header>
        {children}
      </div>
    </dialog>
  );
}

export interface MenuItem { label: string; note?: string; icon?: IconName; shortcut?: string; checked?: boolean; run: () => void }
/** A button that opens a list of actions. `null` items are skipped and `"-"` draws a line. */
export function Menu({ label, children, items, className = "g-icon", up }: { label: string; children: ReactNode; items: (MenuItem | "-" | null | false)[]; className?: string; up?: boolean }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const buttons = () => [...(list.current?.querySelectorAll("button") ?? [])];
  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) root.current?.querySelector("button")?.focus();
  };
  useEffect(() => {
    if (!open) return;
    buttons()[0]?.focus({ preventScroll: true });
    const outside = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);
  useFitOnScreen(list, open);
  const shown = items.filter((x) => x !== null && x !== false);
  return (
    <div className="g-menu" ref={root}>
      <button type="button" className={className} aria-label={label} title={label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>{children}</button>
      {open ? (
        <div
          ref={list} role="menu" tabIndex={-1} aria-label={label} className={up ? "g-menu-list up" : "g-menu-list"}
          onKeyDown={(e) => {
            const all = buttons();
            const at = all.indexOf(document.activeElement as HTMLButtonElement);
            const next = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: all.length - 1 }[e.key];
            if (next !== undefined) {
              e.preventDefault();
              all[(next + all.length) % all.length]?.focus();
            } else if (e.key === "Escape") {
              e.stopPropagation();
              close(true);
            } else if (e.key === "Tab") close(false);
          }}
        >
          {shown.map((item, i) => (item === "-" ? <hr key={`line-${i}`} /> : (
            <button
              key={item.label} type="button" tabIndex={-1} role={item.checked === undefined ? "menuitem" : "menuitemcheckbox"} aria-checked={item.checked}
              onClick={() => { close(true); item.run(); }}
            >
              {item.checked !== undefined ? <i className="g-check">{item.checked ? <Icon name="check" /> : null}</i> : item.icon ? <Icon name={item.icon} /> : null}
              <span>{item.label}{item.note ? <small>{item.note}</small> : null}</span>
              {item.shortcut ? <kbd>{keyName(item.shortcut)}</kbd> : null}
            </button>
          )))}
        </div>
      ) : null}
    </div>
  );
}
/** Moves an open list sideways when the button sits near the edge of the screen. */
function useFitOnScreen(ref: RefObject<HTMLElement | null>, open: boolean) {
  useEffect(() => {
    const el = ref.current;
    if (!open || !el) return;
    el.style.translate = "";
    const box = el.getBoundingClientRect();
    const shift = box.right > innerWidth - 8 ? innerWidth - 8 - box.right : box.left < 8 ? 8 - box.left : 0;
    if (shift) el.style.translate = `${shift}px 0`;
  }, [ref, open]);
}

// --- "Go to" ---------------------------------------------------------------

export interface Destination { id: string; group: string; label: string; note?: string; shortcut?: string; run: () => void }
/** Everything the current screens offer. Each screen adds its own list and removes it when it closes. */
export const usePalette = create<{ open: boolean; sources: Record<string, (query: string) => Destination[]> }>(() => ({ open: false, sources: {} }));
export const openPalette = (): void => usePalette.setState({ open: true });
export function useDestinations(name: string, source: (query: string) => Destination[]): void {
  const latest = useRef(source);
  useEffect(() => { latest.current = source; });
  useEffect(() => {
    usePalette.setState((s) => ({ sources: { ...s.sources, [name]: (query) => latest.current(query) } }));
    return () => usePalette.setState((s) => ({ sources: Object.fromEntries(Object.entries(s.sources).filter(([k]) => k !== name)) }));
  }, [name]);
}

export function groupBy<T, K>(items: readonly T[], key: (item: T) => K): Map<K, T[]> {
  const out = new Map<K, T[]>();
  for (const item of items) out.set(key(item), [...(out.get(key(item)) ?? []), item]);
  return out;
}
/** Millionths of a dollar as people write them. */
export const money = (micros: number): string => (micros > 0 && micros < 10_000 ? "less than $0.01" : `$${(micros / 1e6).toFixed(2)}`);
export const plural = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString()} ${n === 1 ? one : many}`;
export function when(time: number): string {
  const [d, now] = [new Date(time), new Date()];
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return d.toLocaleDateString([], { day: "numeric", month: "short", ...(d.getFullYear() === now.getFullYear() ? { hour: "numeric", minute: "2-digit" } : { year: "numeric" }) });
}
