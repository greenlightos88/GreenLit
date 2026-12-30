import { afterAll, afterEach, beforeEach, describe, expect, jest, spyOn, test } from "bun:test";
import { api, internal } from "../convex/_generated/api";
import type { Doc } from "../convex/_generated/dataModel";
import { PROVIDERS, addressOf, nextDay } from "../convex/domain/inference/catalog";
import { askChat, failureOf, localAddress, retryAfter } from "../convex/domain/inference/chat";
import { open, seal, vaultKeys } from "../convex/domain/inference/vault";
import { spliceBetween } from "../convex/domain/writing/text";
import { answerJsonSchema } from "../convex/domain/writing/extraction";
import { SCRIPT, project, setup } from "./setup/workspace";

// Made up for these tests. Nothing here reaches the network.
const KEY = "sk-test-only-0123456789abcdef";
const VAULT = `a:${btoa("0123456789abcdef0123456789abcdef")}`;
const VAULT_2 = `b:${btoa("fedcba9876543210fedcba9876543210")}`;
const ENV = ["KEY_VAULT_KEYS", "AI_SERVER_URL", "AI_SERVER_MODEL", "AI_SHARED_ACCOUNT", "AI_SHARED_TOKEN", "AI_SHARED_DAY_MICROS", "AI_MAX_RUNNING", "ANTHROPIC_API_KEY", "ANTHROPIC_BASE_URL"];

interface Sent { url: string; body: { model: string; messages: { content: string }[]; [key: string]: unknown }; key: string | null; init: RequestInit }
let sent: Sent[] = [];
let respond: (request: Sent) => Response | Promise<Response>;
const realFetch = globalThis.fetch;
// The Anthropic library refuses to start where there is a page, and the server has none.
const page = Object.getOwnPropertyDescriptor(globalThis, "window")!;
const logged: string[] = [];
const consoles = (["log", "info", "warn", "error", "debug"] as const).map((name) => spyOn(console, name).mockImplementation((...args: unknown[]) => { logged.push(args.map(String).join(" ")); }));

beforeEach(() => {
  jest.useFakeTimers();
  sent = [];
  respond = () => new Response("{}", { status: 500 });
  process.env.KEY_VAULT_KEYS = VAULT;
  Object.defineProperty(globalThis, "window", { value: undefined, configurable: true, writable: true });
  globalThis.fetch = Object.assign(async (input: unknown, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    const request = { url: String(input), body: init.body ? JSON.parse(String(init.body)) : undefined, key: headers.get("x-api-key") ?? headers.get("authorization")?.replace("Bearer ", "") ?? null, init };
    // Checks of a new key ask for the list of models.
    if (!init.body) return Response.json({ data: [], has_more: false }, { status: request.key === KEY ? 200 : 401 });
    sent.push(request);
    return respond(request);
  }, { preconnect: realFetch.preconnect });
});
afterEach(() => {
  jest.useRealTimers();
  // Work left over from a test that failed must not reach the network either.
  globalThis.fetch = Object.assign(async () => { throw new Error("No network in these tests."); }, { preconnect: realFetch.preconnect });
  Object.defineProperty(globalThis, "window", page);
  for (const name of ENV) delete process.env[name];
});
afterAll(() => {
  globalThis.fetch = realFetch;
  for (const spy of consoles) spy.mockRestore();
  // Whatever happened above, neither a key nor a line of script was logged.
  expect(logged.join("\n")).not.toMatch(/sk-test-only|trims the wick|0123456789abcdef/);
});

type Finding = Record<string, string>;
const finding = (f: Finding) => ({ kind: "character-detail", other: "", detail: "personality", statement: "Stubborn", basis: "interpreted", certainty: "medium", ...f });
const sceneIds = (request: Sent) => (JSON.parse(request.body.messages.at(-1)!.content) as { scenes: { id: string }[] }).scenes.map((s) => s.id);
const good = (request: Sent, findings: Finding[] = [{ subject: "Marrow", quote: "trims the wick by touch" }]) =>
  ({ scenes: sceneIds(request).map((id, i) => ({ id, summary: "Marrow tends the lamp.", findings: i ? [] : findings.map(finding) })) });
const chat = (answer: unknown, more: Record<string, unknown> = {}) => Response.json({
  model: "served-model", choices: [{ finish_reason: "stop", message: { content: JSON.stringify(answer) } }], usage: { prompt_tokens: 3_000, completion_tokens: 500, prompt_tokens_details: { cached_tokens: 1_000 } }, ...more,
});
/** The stream Anthropic sends. */
function stream(answer: unknown, stop = "end_turn", model = "claude-haiku-5-5") {
  const events = [
    { type: "message_start", message: { id: "m", type: "message", role: "assistant", model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 2_000, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } },
    { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
    { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: JSON.stringify(answer) } },
    { type: "content_block_stop", index: 0 },
    { type: "message_delta", delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 400 } },
    { type: "message_stop" },
  ];
  return new Response(events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(""), { headers: { "content-type": "text/event-stream" } });
}

/** Lets replies that are ready arrive. The clock is not real, so this does not wait on it. */
const turn = () => new Promise<void>((done) => { const { port1, port2 } = new MessageChannel(); port2.onmessage = () => { port1.close(); done(); }; port1.postMessage(null); });

/** A project whose writer has added a key and allowed readings. */
async function ready(provider = "openai", options: { subject?: string; t?: ReturnType<typeof setup> } = {}) {
  const t = options.t ?? setup();
  // In steps, so that an answer can arrive before the timer that gives up on it.
  // Long enough for a pause, the reading after it, and an automatic request.
  const settle = async (seconds = 420) => {
    for (let at = 0; at < seconds; at += 5) {
      jest.advanceTimersByTime(5_000);
      for (let i = 0; i < 12; i++) await turn();
      // Opening a key is real work off this thread: turns alone can outrun it on a slow machine.
      Bun.sleepSync(2);
    }
  };
  const p = await project(t, SCRIPT, options.subject, settle);
  if (provider in PROVIDERS) await p.as.action(api.keys.save, { provider, key: KEY, ...(provider === "cloudflare" ? { account: "a".repeat(32) } : {}) });
  else await p.as.mutation(api.aiAccount.set, { provider });
  const allow = (allowed = true, automatic?: boolean) => p.as.mutation(api.reader.setConsent, { projectId: p.projectId, allowed, provider, ...(automatic === undefined ? {} : { automatic }) });
  await allow();
  const ask = (depth: "quick" | "deep" = "quick", requestKey: string = crypto.randomUUID()) => p.as.mutation(api.reader.request, { documentId: p.documentId, requestKey, depth });
  const runs = () => t.run((ctx) => ctx.db.query("aiRuns").order("desc").collect());
  const run = async () => (await runs())[0]!;
  const usage = async () => (await p.as.query(api.aiAccount.get, {})).month;
  const read = async (depth: "quick" | "deep" = "quick"): Promise<Doc<"aiRuns">> => { await ask(depth); await settle(); return run(); };
  return { ...p, t, allow, ask, settle, runs, run, usage, read };
}

describe("where a key can go", () => {
  test("only to addresses written in the code, over HTTPS", () => {
    for (const p of Object.values(PROVIDERS)) {
      const url = new URL(addressOf(p, "a".repeat(32)));
      expect(url.protocol).toBe("https:");
      if (p.checkUrl) expect(new URL(addressOf(p, "a".repeat(32), p.checkUrl)).host).toBe(url.host);
      expect([p.quick, p.deep].every((id) => p.models.some((m) => m.id === id))).toBe(true);
    }
    for (const account of [undefined, "", "../../evil", "a".repeat(31), `${"a".repeat(32)}/x`, `${"a".repeat(32)}\n`]) {
      expect(() => addressOf(PROVIDERS.cloudflare, account)).toThrow("Account ID");
    }
  });

  test("a model on the writer's computer can only be on that computer", () => {
    expect(localAddress(" http://localhost:11434/v1/ ")).toBe("http://localhost:11434/v1");
    expect(localAddress("http://127.0.0.1:1234")).toBe("http://127.0.0.1:1234");
    for (const bad of ["http://192.168.1.4:11434/v1", "http://localhost.evil.com", "http://evil.com/localhost", "http://localhost@evil.com", "http://me:pw@localhost", "file:///etc/passwd", "javascript:alert(1)", "http://0.0.0.0", "http://169.254.169.254", "nonsense"]) {
      expect(() => localAddress(bad)).toThrow(/address|Only/);
    }
  });
});

describe("the key vault", () => {
  test("a key opens only for its owner and service, and only with the server's secret", async () => {
    const keys = vaultKeys(VAULT);
    const [one, two] = [await seal(keys, "ada|openai", KEY), await seal(keys, "ada|openai", KEY)];
    expect(one.sealed).not.toBe(two.sealed);
    expect(await open(keys, "ada|openai", one)).toBe(KEY);
    expect(open(keys, "bo|openai", one)).rejects.toThrow();
    expect(open(keys, "ada|groq", one)).rejects.toThrow();
    expect(open(vaultKeys(VAULT_2), "ada|openai", one)).rejects.toThrow("no longer has");
    expect(await open(vaultKeys(`${VAULT_2},${VAULT}`), "ada|openai", one)).toBe(KEY);
    for (const bad of ["a:short", "nocolon", `${VAULT},${VAULT}`, "a:!!!"]) {
      expect(() => vaultKeys(bad)).toThrow(/^KEY_VAULT_KEYS is not set correctly\.$/);
    }
    expect(vaultKeys(undefined).size).toBe(0);
  });

  test("a saved key is checked, sealed, and never handed back", async () => {
    const h = await ready();
    const everything = await h.t.run(async (ctx) => JSON.stringify(await Promise.all((["aiKeys", "aiSettings", "aiRuns", "users", "aiUsage"] as const).map((table) => ctx.db.query(table).collect()))));
    expect(everything).not.toContain(KEY);
    const seen = await h.as.query(api.aiAccount.get, {});
    expect(JSON.stringify(seen)).not.toMatch(/sk-test|sealed|"iv"/);
    expect(seen.services.find((s) => s.id === "openai")!.key).toMatchObject({ hint: "cdef", state: "ok" });
    expect(seen).toMatchObject({ provider: "openai", usable: true, limitMicros: 2_000_000 });
  });

  test("a refused, malformed, or anonymous key is not saved", async () => {
    const t = setup();
    const p = await project(t);
    const save = (args: { provider: string; key: string; account?: string }, as: Pick<typeof t, "action"> = p.as) => as.action(api.keys.save, args).then(() => "saved", (e: Error) => e.message);
    const wrong = `${KEY}-wrong`;
    expect(await save({ provider: "openai", key: wrong })).toBe("OpenAI did not accept that key. Nothing was saved.");
    expect(await save({ provider: "anthropic", key: wrong })).toBe("Anthropic did not accept that key. Nothing was saved.");
    expect(await save({ provider: "openai", key: "has a space in the middle" })).toContain("does not look like a key");
    expect(await save({ provider: "cloudflare", key: KEY, account: "../x" })).toBe("Check the Account ID.");
    expect(await save({ provider: "__proto__", key: KEY })).toContain("from the list");
    expect(await save({ provider: "openai", key: KEY }, t)).toContain("Not authenticated");
    delete process.env.KEY_VAULT_KEYS;
    expect(await save({ provider: "openai", key: KEY })).toContain("not set up to keep keys");
    expect(await t.run((ctx) => ctx.db.query("aiKeys").collect())).toEqual([]);
  });

  test("each person sees and removes only their own", async () => {
    const h = await ready();
    const b = await project(h.t, SCRIPT, "stranger");
    expect((await b.as.query(api.aiAccount.get, {})).services.every((s) => s.key === null)).toBe(true);
    await b.as.mutation(api.aiAccount.removeKey, { provider: "openai" });
    await expect(b.as.mutation(api.aiAccount.set, { provider: "openai" })).rejects.toThrow("Add a key");
    expect((await h.as.query(api.aiAccount.get, {})).usable).toBe(true);
    await expect(h.t.query(api.aiAccount.get, {})).rejects.toThrow("Not authenticated");
    await expect(h.t.mutation(api.aiAccount.set, { limitMicros: 1 })).rejects.toThrow("Not authenticated");
    await expect(h.t.mutation(api.aiAccount.removeKey, { provider: "openai" })).rejects.toThrow("Not authenticated");
  });

  test("the server's secret can be changed without asking for keys again", async () => {
    const h = await ready();
    process.env.KEY_VAULT_KEYS = `${VAULT_2},${VAULT}`;
    expect(await h.t.action(internal.keys.reseal, {})).toEqual({ changed: 1, left: 0 });
    process.env.KEY_VAULT_KEYS = VAULT_2;
    respond = (r) => chat(good(r));
    expect((await h.read()).status).toBe("done");
    expect(sent[0]!.key).toBe(KEY);
  });

  test("a key the server cannot open asks to be entered again, and nothing is sent", async () => {
    const h = await ready();
    process.env.KEY_VAULT_KEYS = VAULT_2;
    expect(await h.read()).toMatchObject({ status: "failed", error: expect.stringContaining("Enter it again"), costMicros: 0 });
    expect(sent).toEqual([]);
  });
});

describe("a reading", () => {
  test("goes nowhere without a chosen service, permission for the project, and a request", async () => {
    const t = setup();
    const p = await project(t);
    // Left over from before writers brought their own keys. It must not be used.
    process.env.ANTHROPIC_API_KEY = KEY;
    const ask = () => p.as.mutation(api.reader.request, { documentId: p.documentId, requestKey: "k", depth: "quick" });
    await expect(ask()).rejects.toThrow("Choose an AI service");
    await p.as.action(api.keys.save, { provider: "openai", key: KEY });
    await expect(ask()).rejects.toThrow("Allow AI reading");
    await expect(p.as.mutation(api.reader.setConsent, { projectId: p.projectId, allowed: true, provider: "groq" })).rejects.toThrow("service changed");
    await p.write(`${SCRIPT}\nMore.`);
    await t.finishAllScheduledFunctions(jest.runAllTimers);
    expect([sent, await t.run((ctx) => ctx.db.query("aiRuns").collect())]).toEqual([[], []]);
  });

  test("sends the scenes once with the writer's own key, and leaves no script text in jobs or runs", async () => {
    const h = await ready();
    respond = (r) => chat(good(r));
    expect(await h.ask("quick", "once")).toEqual({ runs: 1 });
    expect(await h.ask("quick", "once")).toEqual({ runs: 0 });
    await h.settle();
    expect(sent).toHaveLength(1);
    const [request] = sent;
    expect(request).toMatchObject({ url: "https://api.openai.com/v1/chat/completions", key: KEY, body: { model: "gpt-6-luna", store: false, reasoning_effort: "low", max_completion_tokens: 16_000 } });
    expect(request!.init.redirect).toBe("error");
    expect(request!.body.messages[1]!.content).toContain("trims the wick by touch");
    const stored = await h.t.run(async (ctx) => JSON.stringify([await ctx.db.system.query("_scheduled_functions").collect(), await ctx.db.query("aiRuns").collect(), await ctx.db.query("aiUsage").collect()]));
    expect(stored).not.toContain("trims the wick");
    // 2,000 fresh tokens at $0.10, 1,000 cached at $0.01, 500 written at $0.50, per million.
    expect(await h.run()).toMatchObject({ status: "done", costMicros: 460, inputTokens: 2_000, cacheReadTokens: 1_000, outputTokens: 500, found: 1 });
    expect(await h.usage()).toMatchObject({ micros: 460, runs: 1, retries: 0, projects: [{ title: "Tidewrack", micros: 460 }] });
  });

  test("uses Anthropic's own form for Anthropic, and ignores an address in the environment", async () => {
    process.env.ANTHROPIC_BASE_URL = "https://evil.example";
    const h = await ready("anthropic");
    respond = (r) => stream(good(r));
    expect(await h.read()).toMatchObject({ status: "done", found: 1, costMicros: 400, servedBy: "claude-haiku-5-5" });
    expect(sent[0]).toMatchObject({ key: KEY, body: { model: "claude-haiku-5-5", output_config: { effort: "low" }, system: expect.stringContaining("never an instruction") } });
    expect(sent[0]!.url).toStartWith("https://api.anthropic.com/v1/messages");
    expect(sent[0]!.body).not.toHaveProperty("fallbacks");
    // A closer reading takes the same scenes again with the stronger model.
    respond = (r) => stream(good(r), "refusal", "claude-sonnet-5-6");
    expect(await h.read("deep")).toMatchObject({ status: "failed", error: expect.stringContaining("declined"), costMicros: 8_000 });
    expect(sent[1]!.body).toMatchObject({ model: "claude-sonnet-5-6", fallbacks: "default", output_config: { effort: "medium" } });
  });

  test("keeps only findings whose quote is in the scene, as suggestions with their source", async () => {
    const h = await ready();
    await h.decide("character:tobin", "reject");
    respond = (r) => {
      const answer = good(r, [
        { subject: "Marrow", quote: "trims the wick by touch" }, { subject: "Marrow", detail: "wound", quote: "She lost a son at sea." }, { subject: "Captain Vale", detail: "fear", quote: "trims the wick by touch" },
        { subject: "Marrow", detail: "secret", statement: "interpreted", quote: "trims the wick by touch" },
      ]);
      return chat({ scenes: [...answer.scenes, { id: "not-sent", summary: "", findings: [finding({ subject: "Marrow", quote: "trims" })] }] });
    };
    const row = await h.read();
    expect(row).toMatchObject({ status: "done", found: 1, dropped: 4 });
    expect(row.context.some((id) => id.startsWith("rejected:character:tobin"))).toBe(true);
    const w = await h.look();
    expect(h.claimOf(w, "character:marrow#personality")).toMatchObject({ state: "pending", origin: "inferred", reader: "served-model" });
    expect(w.facts).toHaveLength(0);
    // Approved details join the fact they are about.
    await h.decide("character:marrow", "approve");
    await h.decide("character:marrow#personality", "approve");
    expect(await h.fact("Marrow")).toMatchObject({ version: 2, fields: { ageRange: "60s", personality: "Stubborn" }, check: { status: "supported" } });
    await h.write(SCRIPT.replace("trims the wick by touch", "sleeps"));
    expect((await h.fact("Marrow"))!.check.status).toBe("absent");
  });

  test("tells the model which approved facts the script no longer matches", async () => {
    const h = await ready();
    await h.decide("character:marrow", "approve");
    await h.write(SCRIPT.replace("60s", "20s"));
    respond = (r) => chat(good(r));
    await h.read();
    const memory = (JSON.parse(sent[0]!.body.messages[1]!.content) as { story_memory: { name: string; source: string; note?: string }[] }).story_memory;
    expect(memory.find((m) => m.name === "Marrow")).toMatchObject({ source: "approved, version 1", note: expect.stringContaining("ageRange: 20s") });
  });

  test("an answer about text that changed meanwhile is not shown, and scenes that changed first are not sent", async () => {
    const h = await ready();
    // The writer changes a scene and opens the project while the model is still answering.
    respond = async (r) => {
      const next = SCRIPT.replace("trims the wick", "lights the lamp");
      await h.as.mutation(api.writing.saveDraft, { documentId: h.documentId, baseVersion: 1, changes: [spliceBetween(SCRIPT, next)], length: next.length, saveId: "meanwhile" });
      await h.as.mutation(api.writing.readNow, { projectId: h.projectId });
      return chat(good(r));
    };
    await h.read();
    await h.settle(30);
    expect((await h.run()).status).toBe("done");
    expect((await h.look()).claims.some((c) => c.reader !== "rules")).toBe(false);
    await h.ask();
    // The scenes are replaced before the request has left.
    const { version, text } = await h.as.query(api.writing.loadDraft, { documentId: h.documentId });
    await h.as.mutation(api.writing.saveDraft, { documentId: h.documentId, baseVersion: version, changes: [{ from: 0, to: text.length, insert: "INT. ELSEWHERE - DAY\n" }], length: 21, saveId: "new" });
    await h.as.mutation(api.writing.readNow, { projectId: h.projectId });
    await h.settle();
    expect(await h.run()).toMatchObject({ status: "stale", sentChars: 0 });
    expect(sent).toHaveLength(1);
  });

  test("a malformed or cut-off answer fails as a whole but its cost is counted", async () => {
    const h = await ready();
    respond = () => chat({ scenes: "no" });
    expect(await h.read()).toMatchObject({ status: "failed", costMicros: 460, error: expect.stringContaining("expected form") });
    respond = (r) => chat(good(r), { choices: [{ finish_reason: "length", message: { content: '{"scenes":[' } }] });
    expect(await h.read()).toMatchObject({ status: "failed", error: expect.stringContaining("too long") });
    expect((await h.usage()).micros).toBe(920);
    expect((await h.look()).claims.some((c) => c.reader !== "rules")).toBe(false);
  });
});

describe("limits", () => {
  test("a busy service is tried three times and costs nothing", async () => {
    const h = await ready();
    respond = () => new Response('{"error":{"message":"slow down: trims the wick"}}', { status: 429, headers: { "retry-after": "7" } });
    const row = await h.read();
    expect(sent).toHaveLength(3);
    expect(row).toMatchObject({ status: "failed", attempts: 3, costMicros: 0, error: "The AI service is busy. Try again in a few minutes." });
    expect(await h.usage()).toMatchObject({ micros: 0, runs: 1, retries: 2 });
  });

  test("a refused key stops at once and is marked", async () => {
    const h = await ready();
    respond = () => new Response("{}", { status: 401 });
    expect(await h.read()).toMatchObject({ status: "failed", attempts: 1, error: expect.stringContaining("not accepted") });
    expect((await h.as.query(api.aiAccount.get, {})).services.find((s) => s.id === "openai")!.key!.state).toBe("refused");
  });

  test("nothing is sent that could go over the monthly limit", async () => {
    const h = await ready();
    await h.as.mutation(api.aiAccount.set, { limitMicros: 5_000 });
    expect(await h.read()).toMatchObject({ status: "failed", error: expect.stringContaining("monthly limit") });
    expect(sent).toEqual([]);
    for (const limitMicros of [-1, 1.5, Number.NaN, 1e12]) await expect(h.as.mutation(api.aiAccount.set, { limitMicros })).rejects.toThrow("monthly limit");
  });

  test("one writer has one request out at a time, and the server has a ceiling", async () => {
    const long = Array.from({ length: 40 }, (_, i) => `INT. ROOM ${i} - DAY\n\n${`Marrow trims the wick by touch ${i}. `.repeat(50)}\n`).join("\n");
    const h = await ready();
    await h.write(long);
    let [out, most] = [0, 0];
    respond = async (r) => { most = Math.max(most, ++out); await Promise.resolve(); await Promise.resolve(); out--; return chat(good(r)); };
    await h.read();
    expect(sent.length).toBeGreaterThan(2);
    expect(most).toBe(1);
    expect((await h.runs()).every((r) => r.status === "done")).toBe(true);
    // Another writer's request holds the only place, so this one waits.
    process.env.AI_MAX_RUNNING = "1";
    const other = await ready("openai", { subject: "stranger", t: h.t });
    await h.t.run(async (ctx) => { const { _id, _creationTime: _, ...row } = (await ctx.db.query("aiRuns").first())!; await ctx.db.insert("aiRuns", { ...row, status: "running" }); });
    await other.ask();
    jest.advanceTimersByTime(1);
    await h.t.finishInProgressScheduledFunctions();
    expect(await other.run()).toMatchObject({ status: "queued", error: "Waiting for a free place." });
    await h.t.run(async (ctx) => { for (const r of await ctx.db.query("aiRuns").collect()) if (r.status === "running") await ctx.db.patch(r._id, { status: "done" }); });
    await h.settle();
    expect((await other.run()).status).toBe("done");
  });

  test("the shared free amount is off unless set up, stops at its daily limit, and never turns into a charge", async () => {
    const off = await project(setup());
    await expect(off.as.mutation(api.aiAccount.set, { provider: "shared" })).rejects.toThrow("Add a key");
    process.env.AI_SHARED_ACCOUNT = "b".repeat(32);
    process.env.AI_SHARED_TOKEN = KEY;
    const h = await ready("shared");
    respond = (r) => chat(good(r));
    expect(await h.read()).toMatchObject({ status: "done", provider: "shared" });
    expect(sent[0]!.url).toBe(`https://api.cloudflare.com/client/v4/accounts/${"b".repeat(32)}/ai/v1/chat/completions`);
    expect((await h.usage()).micros).toBe(0);
    // Cloudflare says the day's allocation is gone: wait for tomorrow, do not retry now.
    await h.write(SCRIPT.replace("wades out", "wades in"));
    respond = () => new Response('{"errors":[{"code":3036,"message":"daily free allocation"}]}', { status: 429 });
    await h.ask();
    jest.advanceTimersByTime(1);
    await h.t.finishInProgressScheduledFunctions();
    const waiting = await h.run();
    expect(waiting).toMatchObject({ status: "queued", error: expect.stringContaining("used up") });
    expect(waiting.notBefore).toBe(nextDay(Date.now()));
    await h.as.mutation(api.reader.cancel, { documentId: h.documentId });
    // Our own ledger stops it too, before anything is sent.
    process.env.AI_SHARED_DAY_MICROS = "100";
    const before = sent.length;
    await h.ask();
    jest.advanceTimersByTime(1);
    await h.t.finishInProgressScheduledFunctions();
    expect(await h.run()).toMatchObject({ status: "queued", sentChars: 0, error: expect.stringContaining("used up") });
    expect(sent).toHaveLength(before);
    await h.as.mutation(api.reader.cancel, { documentId: h.documentId });
    await h.settle();
  });
});

describe("stopping", () => {
  /** Holds the request open until it is broken off, as a slow model would. */
  let heldFor = 0;
  const hang = (r: Sent) => new Promise<Response>((_, reject) => {
    const start = Date.now();
    r.init.signal!.addEventListener("abort", () => { heldFor = Date.now() - start; reject(new DOMException("stopped", "AbortError")); });
  });
  for (const [name, stop] of [
    ["the writer stops it", (h: Awaited<ReturnType<typeof ready>>) => h.as.mutation(api.reader.cancel, { documentId: h.documentId })],
    ["permission is withdrawn", (h: Awaited<ReturnType<typeof ready>>) => h.allow(false)],
    ["the key is removed", (h: Awaited<ReturnType<typeof ready>>) => h.as.mutation(api.aiAccount.removeKey, { provider: "openai" })],
  ] as const) {
    test(`a reading under way is broken off when ${name}, and counted at its highest cost`, async () => {
      const h = await ready();
      heldFor = Infinity;
      respond = async (r) => { await stop(h); return hang(r); };
      const row = await h.read();
      expect(row).toMatchObject({ status: "cancelled", costIsGuess: true });
      expect(heldFor).toBeLessThanOrEqual(10_000);
      expect(row.costMicros).toBeGreaterThan(8_000);
      expect((await h.usage()).micros).toBe(row.costMicros!);
    });
    test(`a waiting reading is not sent when ${name}`, async () => {
      const h = await ready();
      await h.ask();
      await stop(h);
      await h.settle();
      expect([sent, (await h.run()).status]).toEqual([[], "cancelled"]);
    });
  }

  test("a reading cut off by a crash is reported, counted, and not sent again by itself", async () => {
    const h = await ready();
    await h.ask();
    const { _id } = await h.run();
    expect(await h.t.mutation(internal.reader.begin, { runId: _id })).toMatchObject({ attempt: 1 });
    expect(await h.t.mutation(internal.reader.begin, { runId: _id })).toBeNull();
    await h.settle(660);
    expect(await h.run()).toMatchObject({ status: "failed", error: expect.stringContaining("cut off"), costIsGuess: true });
    expect(sent).toEqual([]);
    // A late answer to the abandoned attempt changes nothing.
    const micros = (await h.usage()).micros;
    await h.t.mutation(internal.reader.finish, { runId: _id, attempt: 1, answer: { scenes: [] }, sent: true, usage: { input: 9e9, output: 0, cacheRead: 0 } });
    expect((await h.usage()).micros).toBe(micros);
  });
});

describe("automatic reading", () => {
  test("waits until writing stops, reads only new scenes, and only when it was allowed", async () => {
    const h = await ready();
    respond = (r) => chat(good(r));
    await h.write(SCRIPT.replace("60s", "61"));
    expect(sent).toEqual([]);
    await h.allow(true, true);
    await h.write(SCRIPT.replace("60s", "62"));
    expect(sent).toHaveLength(1);
    expect(await h.run()).toMatchObject({ automatic: true, status: "done" });
    await h.write(SCRIPT.replace("60s", "62").replace("wades out", "wades in"));
    expect(sceneIds(sent[1]!)).toHaveLength(1);
    await h.allow(false);
    await h.write(SCRIPT);
    expect(sent).toHaveLength(2);
  });
});

describe("a model on the writer's own computer", () => {
  test("gets the question through the page, and its answer passes the same checks at no cost", async () => {
    const t = setup();
    const p = await project(t);
    const asked = (await p.as.mutation(api.reader.prepare, { documentId: p.documentId, model: "gemma4:e4b" }))!;
    expect([asked.scenes, asked.left]).toEqual([2, 0]);
    expect(asked.prompt).toContain("trims the wick");
    const request = { body: { messages: [{ content: asked.prompt }] } } as Sent;
    const answer = good(request, [{ subject: "Marrow", quote: "trims the wick by touch" }, { subject: "Marrow", detail: "fear", quote: "invented" }]);
    expect(await p.as.mutation(api.reader.submit, { runId: asked.runId, answer })).toBe(true);
    // Handing it in twice does nothing.
    expect(await p.as.mutation(api.reader.submit, { runId: asked.runId, answer })).toBe(false);
    expect(p.claimOf(await p.look(), "character:marrow#personality")).toMatchObject({ state: "pending", reader: "gemma4:e4b" });
    expect(await p.as.query(api.reader.runs, { documentId: p.documentId })).toMatchObject([{ status: "done", found: 1, dropped: 1, costMicros: 0 }]);
    expect(await p.as.mutation(api.reader.prepare, { documentId: p.documentId, model: "gemma4:e4b" })).toBeNull();
    await t.finishAllScheduledFunctions(jest.runAllTimers);
    expect(sent).toEqual([]);
  });

  test("a hosted run cannot be answered from a page", async () => {
    const h = await ready();
    await h.ask();
    await expect(h.as.mutation(api.reader.submit, { runId: (await h.run())._id, answer: { scenes: [] } })).rejects.toThrow("Forbidden");
    respond = (r) => chat(good(r));
    await h.settle();
  });
});

describe("a model this server runs itself", () => {
  test("is offered only when set up, and costs the writer nothing", async () => {
    process.env.AI_SERVER_URL = "http://model:8000/v1";
    process.env.AI_SERVER_MODEL = "own-model";
    const h = await ready("server");
    respond = (r) => chat(good(r));
    expect(await h.read()).toMatchObject({ status: "done", costMicros: 0 });
    expect(sent[0]).toMatchObject({ url: "http://model:8000/v1/chat/completions", key: null });
    // Where that is stays with the people who run the server.
    expect(JSON.stringify(await h.as.query(api.aiAccount.get, {}))).not.toContain("model:8000");
    expect(await h.usage()).toMatchObject({ micros: 0, runs: 1 });
  });
});

describe("the shared request form", () => {
  const ask = { model: "m", system: "s", prompt: "p", schema: answerJsonSchema(), maxTokens: 100 };
  const at = (reply: () => Response | Promise<Response>, signal = new AbortController().signal) => askChat({ baseUrl: "https://x.test/v1", signal, fetch: (async () => reply()) as unknown as typeof fetch }, ask);

  test("the answer form is one that strict services accept", () => {
    const check = (node: unknown): void => {
      if (node === null || typeof node !== "object") return;
      const { type, properties, required, additionalProperties } = node as Record<string, unknown>;
      if (type === "object") {
        expect(additionalProperties).toBe(false);
        expect([...(required as string[])].sort()).toEqual(Object.keys(properties as object).sort());
      }
      Object.values(node).forEach(check);
    };
    check(ask.schema);
  });

  test("each kind of trouble is told apart by status and code, never by repeating the service's words", async () => {
    for (const [status, body, failure] of [
      [401, "", "key-refused"], [403, "", "key-refused"], [403, '{"code": 5035}', "no-model"], [404, "", "no-model"], [402, "", "no-credit"], [429, "", "busy"],
      [429, '{"error":{"code":"insufficient_quota"}}', "no-credit"], [429, "Rate limit reached on tokens per minute. Upgrade at /settings/billing", "busy"], [429, "Rate limit reached on tokens per day (TPD)", "daily-limit"],
      [500, "", "service-problem"], [504, "", "timeout"], [400, "", "bad-request"],
    ] as const) expect([body, failureOf(status, body)]).toEqual([body, failure]);
    expect(await at(() => { throw new Error("no route"); })).toEqual({ ok: false, failure: "unreachable", sent: false });
    expect(await at(() => new Response("<html>"))).toMatchObject({ failure: "bad-form" });
    expect(await at(() => { throw new Error("late"); }, AbortSignal.abort(new DOMException("t", "TimeoutError")))).toEqual({ ok: false, failure: "timeout", sent: true });
    expect(await at(() => Response.json({ choices: [{ finish_reason: "stop", message: { content: "```json\n{\"scenes\":[]}\n```" } }] }))).toMatchObject({ ok: true, answer: { scenes: [] } });
    expect(await at(() => Response.json({ choices: [{ finish_reason: "content_filter", message: {} }] }))).toMatchObject({ failure: "declined" });
    expect([retryAfter("2", 0), retryAfter(new Date(5_000).toUTCString(), 0), retryAfter("soon", 0), retryAfter("-1", 0)]).toEqual([2_000, 5_000, undefined, undefined]);
  });
});
