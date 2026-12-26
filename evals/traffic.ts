/**
 * What an hour of writing costs in Convex, as Convex counts it.
 *
 *   bun evals/traffic.ts --token-url <address that returns {"token"}> [--notes] [--minutes 60]
 *
 * Needs a running local deployment (`bunx convex dev`) and a stand-in sign-in.
 * A made-up writer types for an hour of pretend time through the app's own
 * `DocumentSync`, which decides when to save. The saves, readings, and views are
 * then replayed against the server in order, without the waiting. Readings that
 * would fall more than ten minutes apart therefore look closer together than
 * they are, so automatic revisions are thinned more than in real use.
 */
import { spawn } from "node:child_process";
import { parseArgs } from "node:util";
import { ConvexClient } from "convex/browser";
import { api } from "../convex/_generated/api";
import type { SaveInput } from "../src/writing/sync";

const { values: args } = parseArgs({ options: {
  "token-url": { type: "string" }, url: { type: "string", default: "http://127.0.0.1:3210" }, minutes: { type: "string", default: "60" },
  notes: { type: "boolean", default: false }, size: { type: "string", default: "165000" }, pause: { type: "string", default: "30" }, longest: { type: "string", default: "300" }, again: { type: "string", default: "60" },
} });
const HOUR = Number(args.minutes) * 60_000;

// --- An invented script and writer, the same on every run ---------------------
let seed = 7;
const rnd = (n: number) => (seed = (seed * 48_271) % 2_147_483_647) % n;
const WORDS = "rain bus window hand coin road night mother name seat driver water lamp door paper quiet turns waits looks holds counts leaves asks".split(" ");
const say = (n: number) => Array.from({ length: n }, () => WORDS[rnd(WORDS.length)]).join(" ");
let text = "Title: Meter\n\n";
for (let i = 1; text.length < Number(args.size); i++) {
  text += `INT. PLACE ${i % 40} - ${i % 2 ? "DAY" : "NIGHT"}\n\n${say(30)}.\n\n`;
  for (let k = 0; k < 14; k++) text += `${["ADA", "BELLO", "CHIDI", "DUPE"][(i + k) % 4]}\n${say(11)}.\n\n`;
}
const original = text;

// --- Pretend time -------------------------------------------------------------
let clock = 0;
let ids = 0;
const timers = new Map<number, { at: number; run: () => void }>();
const real = { setTimeout: globalThis.setTimeout, now: Date.now };
const started = real.now();
globalThis.setTimeout = ((run: () => void, ms = 0) => { timers.set(++ids, { at: clock + ms, run }); return ids; }) as never;
globalThis.clearTimeout = ((id: number) => { timers.delete(id); }) as never;
Date.now = () => started + clock;
async function until(at: number) {
  for (;;) {
    for (let k = 0; k < 8; k++) await Promise.resolve();
    const [id, timer] = [...timers].filter(([, t]) => t.at <= at).sort((a, b) => a[1].at - b[1].at)[0] ?? [];
    if (!timer) break;
    timers.delete(id!);
    clock = Math.max(clock, timer.at);
    timer.run();
  }
  clock = at;
}

const { DocumentSync } = await import("../src/writing/sync");
const saves: { at: number; input: SaveInput }[] = [];
let version = 1;
const sync = new DocumentSync(
  { load: async () => ({ text, version }), save: async (input) => { saves.push({ at: clock, input }); return { ok: true, version: ++version }; }, keepCopy: async () => undefined },
  { read: async () => [], write: () => true, clear() {}, settle() {} }, () => undefined,
);
await sync.start();
let at = Math.floor(text.length / 2);
let words = 0;
while (clock < HOUR) {
  // A stretch of typing at 40 words a minute, then a pause: mostly short, now and then a long one.
  if (rnd(10) === 0) at = text.indexOf("\n\n", rnd(text.length - 2_000)) + 2;
  if (rnd(12) === 0) { text = text.slice(0, at) + text.slice(Math.min(text.length, at + 60)); sync.edit(text); }
  const burst = 3 + rnd(14);
  for (let k = 0; k < burst && clock < HOUR; k++) {
    const word = rnd(25) === 0 ? "\n\nADA\n" : rnd(300) === 0 ? "\n\nEXT. NEW PLACE - DAY\n\n" : `${say(1)} `;
    text = text.slice(0, at) + word + text.slice(at);
    at += word.length;
    words++;
    sync.edit(text);
    await until(clock + 1_500);
  }
  const kind = rnd(10);
  await until(clock + (kind < 6 ? 1_000 + rnd(4_000) : kind < 9 ? 5_000 + rnd(20_000) : 40_000 + rnd(120_000)));
}
await until(clock + 60_000);
Object.assign(globalThis, { setTimeout: real.setTimeout });
Date.now = real.now;

// When the server would read the script: after a pause, or after the longest wait.
type Step = { at: number; run: "save" | "read" | "view"; input?: SaveInput };
const steps: Step[] = saves.map((s) => ({ at: s.at, run: "save", input: s.input }));
if (args.notes) for (let t = 0; t < HOUR; t += Number(args.again) * 1_000) steps.push({ at: t, run: "read" });
else {
  for (let k = 0; k < saves.length;) {
    const due = saves[k]!.at + Number(args.longest) * 1_000;
    while (k + 1 < saves.length && saves[k + 1]!.at - saves[k]!.at < Number(args.pause) * 1_000 && saves[k + 1]!.at < due) k++;
    steps.push({ at: Math.min(due, saves[k]!.at + Number(args.pause) * 1_000), run: "read" });
    k++;
  }
  steps.push({ at: HOUR / 3, run: "view" }, { at: (HOUR * 2) / 3, run: "view" });
}
steps.sort((a, b) => a.at - b.at);

// --- The same steps against the server ----------------------------------------
const wait = (ms: number) => new Promise((done) => real.setTimeout(done, ms));
const client = new ConvexClient(args.url);
const sub = `traffic-${process.pid}`;
client.setAuth(async () => ((await (await fetch(`${args["token-url"]}?sub=${sub}`)).json()) as { token: string }).token);
await wait(500);
const { projectId, documentId } = await client.mutation(api.workspace.start, { title: "Traffic", kind: "screenplay", text: original });
const logs = spawn("node_modules/.bin/convex", ["logs", "--jsonl", "--success"], { env: process.env });
let out = "";
logs.stdout.on("data", (d) => { out += d; });
await wait(2_500);
client.onUpdate(api.writing.getDocument, { documentId }, () => undefined);
client.onUpdate(api.canon.listCanonObjects, { projectId }, () => undefined);
if (args.notes) client.onUpdate(api.story.getWorkspace, { projectId }, () => undefined);
let base = (await client.query(api.writing.loadDraft, { documentId })).version;
for (const step of steps) {
  if (step.run === "save") {
    const reply = await client.mutation(api.writing.saveDraft, { documentId, ...step.input!, baseVersion: base });
    if (!reply.ok) throw new Error("A save was refused.");
    base = reply.version;
  } else if (step.run === "read") await client.mutation(api.writing.readNow, { projectId });
  else {
    const close = client.onUpdate(api.story.getWorkspace, { projectId }, () => undefined);
    await client.mutation(api.writing.readNow, { projectId });
    await wait(700);
    close();
  }
}
const same = (await client.query(api.writing.loadDraft, { documentId })).text === text;
await wait(1_500);
logs.kill();
const by = new Map<string, { calls: number; read: number; write: number }>();
for (const line of out.split("\n")) {
  if (!line.includes("Completion")) continue;
  const e = JSON.parse(line) as { identifier: string; usageStats?: { databaseReadBytes: number; databaseWriteBytes: number } };
  const row = by.get(e.identifier) ?? { calls: 0, read: 0, write: 0 };
  by.set(e.identifier, { calls: row.calls + 1, read: row.read + (e.usageStats?.databaseReadBytes ?? 0), write: row.write + (e.usageStats?.databaseWriteBytes ?? 0) });
}
console.log(`${args.minutes} minutes, ${words} words into ${original.length.toLocaleString()} characters. ${saves.length} saves, ${steps.filter((s) => s.run === "read").length} readings, notes ${args.notes ? "open" : "closed"}. Text on the server ${same ? "matches" : "DOES NOT MATCH"}.`);
let [bytes, calls] = [0, 0];
for (const [name, r] of [...by].sort((a, b) => b[1].read + b[1].write - a[1].read - a[1].write)) {
  bytes += r.read + r.write;
  calls += r.calls;
  console.log(`  ${name.padEnd(30)} ${String(r.calls).padStart(4)} calls  ${(r.read / 1e3 / r.calls).toFixed(2).padStart(8)} KB read ${(r.write / 1e3 / r.calls).toFixed(2).padStart(8)} KB written each  ${((r.read + r.write) / 1e6).toFixed(2).padStart(6)} MB`);
}
console.log(`Total ${(bytes / 1e6).toFixed(2)} MB, ${calls} calls`);
process.exit(0);
