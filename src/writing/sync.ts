/**
 * Keeps one open document in step with the server.
 *
 * Every change is written to this device within a second. What changed is sent
 * a few seconds later, and at once when the page is left, with the version it
 * was based on. If someone else saved in between, the two are merged. If both
 * changed the same lines, saving stops until the writer chooses, and the wording
 * they did not choose is kept as a revision. Nothing is ever overwritten.
 */
import { ConvexError } from "convex/values";
import { changesBetween, merge3 } from "@domain/writing/text";
import type { Splice } from "@domain/writing/text";

export interface ServerDraft { text: string; version: number }
/** Only what changed since `baseVersion`, and the length it should come to. */
export interface SaveInput { baseVersion: number; changes: Splice[]; length: number; saveId: string }
export interface Transport {
  load(): Promise<ServerDraft>;
  save(input: SaveInput): Promise<{ ok: true; version: number } | { ok: false; version: number; text: string }>;
  keepCopy(text: string, label: string): Promise<unknown>;
}
export interface JournalEntry { text: string; base: string; baseVersion: number; at: number }
export interface Journal {
  /** Unsaved work left by this tab or by one that is gone. */
  read(): Promise<JournalEntry[]>;
  /** False when the device refuses to store it. */
  write(entry: JournalEntry): boolean;
  clear(): void;
  /** Forgets what `read` returned, once it is part of the document. */
  settle(): void;
}
export interface Conflict { mine: string; theirs: string }
export interface SyncState {
  phase: "loading" | "saved" | "unsaved" | "conflict" | "failed";
  /** True when words from an interrupted session were put back. */
  recovered: boolean;
  /** False when this device cannot keep a safety copy. */
  journalled: boolean;
  conflicts: Conflict[];
  error?: string;
  savedAt?: number;
}

const COPY_WITHIN_MS = 1_000;
const SAVE_AFTER_MS = 5_000;
const SAVE_WITHIN_MS = 20_000;
const RETRY_MS = 5_000;
const OFFLINE_OPEN_MS = 3_000;

export class DocumentSync {
  state: SyncState = { phase: "loading", recovered: false, journalled: true, conflicts: [] };
  private text = "";
  private base: ServerDraft = { text: "", version: 0 };
  private newer?: ServerDraft;
  private opened = false;
  private remoteVersion = 0;
  private sending = false;
  private fetching = false;
  private disposed = false;
  /** A save whose reply has not come. It is repeated exactly before anything else is sent. */
  private pending?: { text: string; input: SaveInput };
  private copyTimer?: ReturnType<typeof setTimeout>;
  private timer?: ReturnType<typeof setTimeout>;
  private dirtySince = 0;
  private listeners = new Set<() => void>();

  constructor(
    private readonly transport: Transport,
    private readonly journal: Journal,
    /** Puts text that came from elsewhere into the editor. */
    private readonly show: (text: string, opening: boolean) => void,
  ) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  getState = (): SyncState => this.state;
  private set(change: Partial<SyncState>) {
    this.state = { ...this.state, ...change };
    for (const listener of this.listeners) listener();
  }
  get dirty(): boolean { return this.opened && this.text !== this.base.text; }

  async start(): Promise<void> {
    const left = (await this.journal.read()).sort((a, b) => a.at - b.at);
    const last = left.at(-1);
    // With no connection the unsaved words on this device are still worth opening.
    const offline = last && setTimeout(() => {
      if (this.opened || this.disposed) return;
      this.base = { text: last.base, version: last.baseVersion };
      this.open(last.text);
      this.set({ phase: "unsaved", recovered: true });
    }, OFFLINE_OPEN_MS);
    let draft: ServerDraft;
    try {
      draft = await this.transport.load();
    } catch (error) {
      if (!this.opened) this.set({ phase: "failed", error: message(error) });
      return;
    } finally {
      clearTimeout(offline);
    }
    if (this.disposed) return;
    if (this.opened) {
      this.receive(draft);
      return;
    }
    this.base = draft;
    this.remoteVersion = Math.max(this.remoteVersion, draft.version);
    let text = draft.text;
    for (const entry of left) {
      if (entry.text === entry.base || entry.text === text) continue;
      const merged = merge3(entry.base, entry.text, text);
      // The interrupted wording wins on screen; the other side is still on the server and becomes a kept copy.
      if (merged.conflicts.length) await this.transport.keepCopy(text, "Before recovered words were put back").catch(() => undefined);
      text = merged.text;
    }
    this.open(text);
    this.set({ phase: this.dirty ? "unsaved" : "saved", recovered: text !== draft.text });
    if (this.dirty) {
      this.write();
      this.schedule();
    }
    this.journal.settle();
  }

  private open(text: string) {
    this.text = text;
    this.opened = true;
    this.show(text, true);
  }

  /** The writer changed the text. */
  edit(text: string): void {
    if (!this.opened || text === this.text) return;
    this.text = text;
    if (!this.dirtySince) this.dirtySince = Date.now();
    if (this.state.phase === "saved") this.set({ phase: "unsaved" });
    this.copyTimer ??= setTimeout(() => {
      this.copyTimer = undefined;
      if (this.dirty) this.write();
    }, COPY_WITHIN_MS);
    this.schedule();
  }
  dismissRecovery(): void { this.set({ recovered: false }); }

  private write() {
    clearTimeout(this.copyTimer);
    this.copyTimer = undefined;
    const journalled = this.journal.write({ text: this.text, base: this.base.text, baseVersion: this.base.version, at: Date.now() });
    if (journalled !== this.state.journalled) this.set({ journalled });
  }

  private schedule(delay = SAVE_AFTER_MS) {
    clearTimeout(this.timer);
    if (this.disposed) return;
    const waited = this.dirtySince ? Date.now() - this.dirtySince : 0;
    this.timer = setTimeout(() => void this.flush(), Math.max(0, Math.min(delay, SAVE_WITHIN_MS - waited)));
  }

  /** Writes the safety copy now and sends what is unsaved. */
  async flush(): Promise<void> {
    clearTimeout(this.timer);
    if (!this.opened || !this.dirty) return;
    this.write();
    if (this.sending || this.newer) return;
    this.pending ??= {
      text: this.text,
      input: { baseVersion: this.base.version, changes: changesBetween(this.base.text, this.text), length: this.text.length, saveId: crypto.randomUUID() },
    };
    const { text, input } = this.pending;
    this.sending = true;
    this.dirtySince = 0;
    try {
      const reply = await this.transport.save(input);
      this.sending = false;
      this.pending = undefined;
      if (reply.ok) {
        this.base = { text, version: reply.version };
        // The page may have closed while this was on its way, with more typed since.
        if (this.dirty) void (this.disposed ? this.flush() : this.schedule());
        else {
          this.journal.clear();
          this.set({ phase: "saved", savedAt: Date.now(), error: undefined });
        }
      } else this.receive(reply);
    } catch (error) {
      this.sending = false;
      this.set({ phase: "failed", error: message(error) });
      this.dirtySince = 0;
      if (this.disposed) return;
      this.timer = setTimeout(() => void this.flush(), RETRY_MS);
    }
    void this.fetchNewer();
  }

  /** The live query reported this version on the server. */
  noticeVersion(version: number): void {
    this.remoteVersion = Math.max(this.remoteVersion, version);
    void this.fetchNewer();
  }
  private async fetchNewer() {
    if (!this.opened || this.disposed || this.sending || this.pending || this.fetching || this.remoteVersion <= (this.newer ?? this.base).version) return;
    this.fetching = true;
    try {
      this.receive(await this.transport.load());
    } catch {
      // The next save or version notice asks again.
    } finally {
      this.fetching = false;
    }
  }

  private receive(server: ServerDraft) {
    if (this.disposed || this.sending) return;
    if (server.version <= this.base.version) {
      if (this.dirty) this.schedule();
      return;
    }
    // Our own save arrived and only its reply was lost, so there is nothing to merge.
    if (this.pending?.text === server.text) this.base = { text: server.text, version: this.base.version };
    this.pending = undefined;
    const merged = merge3(this.base.text, this.text, server.text);
    if (merged.conflicts.length) {
      this.newer = server;
      this.set({ phase: "conflict", conflicts: merged.conflicts });
      return;
    }
    this.newer = undefined;
    this.adopt(server, merged.text);
  }
  private adopt(server: ServerDraft, text: string) {
    this.base = server;
    if (text !== this.text) {
      this.text = text;
      this.show(text, false);
    }
    this.set({ phase: this.dirty ? "unsaved" : "saved", conflicts: [], error: undefined });
    if (this.dirty) {
      this.write();
      this.schedule(0);
    } else this.journal.clear();
  }

  /** Settles lines both sides changed. The other wording is stored as a revision first. */
  async resolve(choice: "mine" | "theirs"): Promise<void> {
    const server = this.newer;
    if (!server) return;
    const mine = this.text;
    try {
      await this.transport.keepCopy(choice === "mine" ? server.text : mine, choice === "mine" ? "The other device’s wording" : "This device’s wording");
    } catch (error) {
      this.set({ error: message(error) });
      return;
    }
    this.newer = undefined;
    const text = choice === "mine" ? merge3(this.base.text, this.text, server.text).text : merge3(this.base.text, server.text, this.text).text;
    this.adopt(server, text);
  }

  dispose(): void {
    if (this.dirty) {
      this.write();
      void this.flush();
    }
    this.disposed = true;
    clearTimeout(this.timer);
    clearTimeout(this.copyTimer);
  }
}

/** What we wrote for people. A production server passes it on only as `ConvexError` data and hides the rest. */
export function message(error: unknown): string {
  if (error instanceof ConvexError && typeof error.data === "string") return error.data;
  const text = error instanceof Error ? error.message : String(error);
  if (/\bForbidden\b/.test(text)) return "It belongs to someone else, or it no longer exists.";
  return text.match(/Uncaught Error: (.+)/)?.[1] ?? (text.includes("Server Error") ? "Something went wrong on the server. Try again." : text.split("\n")[0]!);
}

/** Safety copies in this browser: one per open tab, so two tabs cannot write over each other. */
export function browserJournal(documentId: string, release: { current?: () => void }): Journal {
  const prefix = `greenlit.draft.${documentId}.`;
  let tab = sessionStorage.getItem("greenlit.tab") ?? crypto.randomUUID();
  let found: string[] = [];
  const lock = (name: string) => `greenlit.tab.${name}`;
  /** Holds a lock for as long as this document is open, which tells other tabs this one is alive. */
  const claim = (name: string) => new Promise<boolean>((done) => {
    if (!navigator.locks) {
      done(true);
      return;
    }
    void navigator.locks.request(lock(name + documentId), { ifAvailable: true }, (held) => {
      done(held !== null);
      return held ? new Promise<void>((end) => { release.current = end; }) : undefined;
    });
  });
  const alive = async (name: string) =>
    navigator.locks ? Boolean((await navigator.locks.query()).held?.some((l) => l.name === lock(name + documentId))) : false;
  return {
    async read() {
      // A duplicated tab copies the id, and its original still holds the lock.
      if (!(await claim(tab))) {
        tab = crypto.randomUUID();
        await claim(tab);
      }
      sessionStorage.setItem("greenlit.tab", tab);
      const entries: JournalEntry[] = [];
      for (const key of Object.keys(localStorage).filter((k) => k.startsWith(prefix))) {
        const owner = key.slice(prefix.length);
        if (owner !== tab && (await alive(owner))) continue;
        try {
          entries.push(JSON.parse(localStorage.getItem(key)!) as JournalEntry);
          found.push(key);
        } catch {
          localStorage.removeItem(key);
        }
      }
      return entries;
    },
    write(entry) {
      try {
        localStorage.setItem(prefix + tab, JSON.stringify(entry));
        return true;
      } catch {
        return false;
      }
    },
    clear: () => localStorage.removeItem(prefix + tab),
    settle() {
      for (const key of found) if (key !== prefix + tab) localStorage.removeItem(key);
      found = [];
    },
  };
}
