import { ConvexError } from "convex/values";
import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test";
import { applySplice } from "../convex/domain/writing/text";
import { DocumentSync, message } from "../src/writing/sync";
import type { Journal, JournalEntry, ServerDraft, Transport } from "../src/writing/sync";

/** A stand-in with the same rules as `saveDraft`. */
class Server {
  head: ServerDraft = { text: "one\n\ntwo\n\nthree", version: 1 };
  copies: string[] = [];
  sent: string[] = [];
  down = false;
  loseReply = false;
  private lastId = "";
  transport: Transport = {
    load: async () => ({ ...this.head }),
    save: async ({ baseVersion, changes, length, saveId }) => {
      if (this.down) throw new Error("Uncaught Error: Down");
      this.sent.push(...changes.map((c) => c.insert));
      if (saveId !== this.lastId) {
        if (baseVersion !== this.head.version) return { ok: false, ...this.head };
        const text = changes.reduce(applySplice, this.head.text);
        expect(text).toHaveLength(length);
        this.head = { text, version: this.head.version + 1 };
        this.lastId = saveId;
      }
      if (this.loseReply) {
        this.loseReply = false;
        throw new Error("lost");
      }
      return { ok: true, version: this.head.version };
    },
    keepCopy: async (text) => { this.copies.push(text); },
  };
}
class Device implements Journal {
  entry: JournalEntry | null = null;
  read = async () => (this.entry ? [this.entry] : []);
  write = (entry: JournalEntry) => { this.entry = entry; return true; };
  clear = () => { this.entry = null; };
  settle = () => {};
}
async function open(server: Server, device = new Device()) {
  const screen = { text: "" };
  const sync = new DocumentSync(server.transport, device, (text) => { screen.text = text; });
  await sync.start();
  const type = (from: string, to: string) => { screen.text = screen.text.replace(from, to); sync.edit(screen.text); };
  return { sync, screen, device, type };
}
const settle = async () => { for (let i = 0; i < 10; i++) { jest.advanceTimersByTime(5_000); for (let k = 0; k < 10; k++) await Promise.resolve(); } };
beforeEach(() => { jest.useFakeTimers(); });
afterEach(() => { jest.useRealTimers(); });

describe("DocumentSync", () => {
  test("saves after a pause and clears the safety copy", async () => {
    const server = new Server();
    const a = await open(server);
    a.type("two", "TWO");
    expect(a.sync.state.phase).toBe("unsaved");
    await settle();
    expect(server.head).toEqual({ text: "one\n\nTWO\n\nthree", version: 2 });
    expect(a.sync.state.phase).toBe("saved");
    expect(a.device.entry).toBeNull();
  });

  test("two devices editing different lines both keep their words", async () => {
    const server = new Server();
    const [a, b] = [await open(server), await open(server)];
    a.type("one", "ONE");
    b.type("three", "THREE");
    await settle();
    a.sync.noticeVersion(server.head.version);
    b.sync.noticeVersion(server.head.version);
    await settle();
    expect(server.head.text).toBe("ONE\n\ntwo\n\nTHREE");
    expect([a.screen.text, b.screen.text]).toEqual([server.head.text, server.head.text]);
  });

  for (const choice of ["mine", "theirs"] as const) {
    test(`the same line changed twice waits for the writer, who picks ${choice}`, async () => {
      const server = new Server();
      const [a, b] = [await open(server), await open(server)];
      a.type("two", "from a");
      await settle();
      b.type("two", "from b");
      b.type("three", "3");
      await settle();
      expect(b.sync.state.phase).toBe("conflict");
      expect(b.sync.state.conflicts).toEqual([{ mine: "from b", theirs: "from a" }]);
      expect(server.head.text).toContain("from a");
      await b.sync.resolve(choice);
      await settle();
      expect(server.head.text).toBe(`one\n\n${choice === "mine" ? "from b" : "from a"}\n\n3`);
      expect(server.copies.join()).toContain(choice === "mine" ? "from a" : "from b");
      expect(b.sync.state.phase).toBe("saved");
    });
  }

  test("words typed before a crash come back and merge with newer ones", async () => {
    const server = new Server();
    server.down = true;
    const a = await open(server);
    a.type("one", "ONE");
    await settle();
    expect(a.sync.state).toMatchObject({ phase: "failed", error: "Down" });
    server.down = false;
    a.sync.dispose = () => {};
    server.head = { text: "one\n\ntwo\n\nthree\n\nfour", version: 2 };
    const again = await open(server, Object.assign(new Device(), { entry: a.device.entry }));
    expect(again.screen.text).toBe("ONE\n\ntwo\n\nthree\n\nfour");
    expect(again.sync.state.recovered).toBe(true);
    await settle();
    expect(server.head.text).toBe("ONE\n\ntwo\n\nthree\n\nfour");
  });

  test("a lost reply does not save twice or raise a conflict", async () => {
    const server = new Server();
    const a = await open(server);
    server.loseReply = true;
    a.type("two", "2");
    await settle();
    expect(server.head.version).toBe(2);
    expect(a.sync.state.phase).toBe("saved");
  });

  test("typing on after a lost reply sends the first save again, then the rest, with no false conflict", async () => {
    const server = new Server();
    const a = await open(server);
    server.loseReply = true;
    a.type("two", "tw");
    jest.advanceTimersByTime(5_000);
    for (let k = 0; k < 10; k++) await Promise.resolve();
    expect([a.sync.state.phase, server.head.version]).toEqual(["failed", 2]);
    a.type("tw", "twenty");
    // Another device's notice arrives before the retry.
    a.sync.noticeVersion(2);
    await settle();
    expect(server.head).toEqual({ text: "one\n\ntwenty\n\nthree", version: 3 });
    expect(a.sync.state.phase).toBe("saved");
  });

  test("only what changed is sent, and the safety copy is written within a second of typing", async () => {
    const server = new Server();
    server.head.text = `${"A long scene.\n\n".repeat(5_000)}two`;
    const a = await open(server);
    a.type("two", "two 🎬");
    jest.advanceTimersByTime(1_000);
    expect(a.device.entry!.text).toEndWith("two 🎬");
    expect(server.sent).toEqual([]);
    await settle();
    // The clapperboard and the film camera share their first half; it must not be sent alone.
    a.type("🎬", "🎥");
    await settle();
    expect(server.sent).toEqual([" 🎬", "🎥"]);
    expect(server.head.text).toEndWith("two 🎥");
  });

  test("words typed while the last save was on its way are sent even if the page closes", async () => {
    const server = new Server();
    const a = await open(server);
    a.type("one", "ONE");
    void a.sync.flush();
    a.type("two", "TWO");
    a.sync.dispose();
    await settle();
    expect(server.head.text).toBe("ONE\n\nTWO\n\nthree");
    expect(a.device.entry).toBeNull();
  });

  test("unsaved words open without a connection, then merge when it returns", async () => {
    const server = new Server();
    let answer: (d: ServerDraft) => void = () => {};
    const offline = { ...server.transport, load: () => new Promise<ServerDraft>((r) => { answer = r; }) };
    const device = Object.assign(new Device(), { entry: { text: "1\n\ntwo\n\nthree", base: server.head.text, baseVersion: 1, at: 1 } });
    const shown: string[] = [];
    const sync = new DocumentSync(offline, device, (t) => shown.push(t));
    void sync.start();
    await settle();
    expect(shown.at(-1)).toBe("1\n\ntwo\n\nthree");
    server.head = { text: "one\n\ntwo\n\n3", version: 5 };
    answer(server.head);
    await settle();
    expect(server.head.text).toBe("1\n\ntwo\n\n3");
  });

  test("random typing on two devices never loses a line", async () => {
    let r = 11;
    const n = (k: number) => (r = (r * 16807) % 2147483647) % k;
    const server = new Server();
    server.head.text = Array.from({ length: 12 }, (_, i) => `p${i}`).join("\n\n");
    const devices = [await open(server), await open(server)];
    const typed: string[] = [];
    for (let i = 0; i < 80; i++) {
      const who = n(2);
      // Each device keeps to its own half, as two people on two scenes would.
      const word = `w${i}`;
      devices[who]!.type(`p${who * 6 + n(6)}`, `$& ${word}`);
      typed.push(word);
      if (n(3) === 0) await settle();
      if (n(3) === 0) devices[n(2)]!.sync.noticeVersion(server.head.version);
    }
    for (let i = 0; i < 4; i++) {
      await settle();
      for (const d of devices) d.sync.noticeVersion(server.head.version);
    }
    await settle();
    for (const word of typed) expect(server.head.text.split(/\s+/)).toContain(word);
    expect(devices.map((d) => d.screen.text)).toEqual([server.head.text, server.head.text]);
  });
});

test("people see what we wrote for them, and nothing technical", () => {
  expect(message(new ConvexError("Give it a title."))).toBe("Give it a title.");
  expect(message(new Error("[CONVEX M(x)] Server Error\nUncaught Error: Give it a title.\n  at x"))).toBe("Give it a title.");
  expect(message(new Error("[Request ID: 1] Server Error"))).toBe("Something went wrong on the server. Try again.");
});
