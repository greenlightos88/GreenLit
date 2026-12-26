import { afterAll, afterEach, beforeEach, describe, expect, jest, spyOn, test } from "bun:test";
import { api, internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { answer } from "../convex/domain/connector/protocol";
import { project, setup, SCRIPT } from "./setup/workspace";

const logged: string[] = [];
const consoles = (["log", "info", "warn", "error", "debug"] as const).map((name) => spyOn(console, name).mockImplementation((...args: unknown[]) => { logged.push(args.map(String).join(" ")); }));
beforeEach(() => {
  jest.useFakeTimers();
  process.env.CONNECTOR_URL = "https://greenlit.example/mcp";
});
afterEach(() => {
  jest.useRealTimers();
  delete process.env.CONNECTOR_URL;
});
afterAll(() => {
  for (const spy of consoles) spy.mockRestore();
  expect(logged.join("\n")).not.toMatch(/glc_|trims the wick/);
});

const post = (t: ReturnType<typeof setup>, key: string | null, body: unknown, headers: Record<string, string> = {}) =>
  t.fetch("/mcp", { method: "POST", headers: { "content-type": "application/json", ...(key ? { authorization: `Bearer ${key}` } : {}), ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });

/** A project, a connection to it, and a way to use its tools as an app does. */
async function connected(maySuggest = true) {
  const t = setup();
  const p = await project(t);
  const { key } = await p.as.action(api.connector.connect, { name: "Claude", projectIds: [p.projectId], maySuggest });
  const use = async (name: string, input: unknown = {}, withKey = key) => {
    const response = await post(t, withKey, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: input } });
    const body = await response.json() as { result?: { content: { text: string }[]; isError: boolean }; error?: { code: number } };
    const text = body.result?.content[0]!.text ?? "";
    return { status: response.status, code: body.error?.code, problem: body.result?.isError, text, data: body.result && !body.result.isError ? JSON.parse(text) : undefined };
  };
  const outline = await use("get_outline", { project: p.projectId });
  const scene = outline.data.scenes[0].scene as string;
  const idea = (more: Record<string, unknown> = {}) => ({ scene, kind: "character-detail", subject: "Marrow", detail: "secret", statement: "She is losing her sight.", quote: "trims the wick by touch", basis: "interpreted", certainty: "medium", ...more });
  const suggest = async (...items: unknown[]) => use("suggest_facts", { project: p.projectId, items });
  const statuses = async (...items: unknown[]) => (await suggest(...items)).data.results.map((r: { status: string }) => r.status);
  const connectionId = (await p.as.query(api.connector.list, {}))!.connections[0]!._id;
  return { t, ...p, key, use, outline, scene, idea, suggest, statuses, connectionId };
}

describe("a writer's own AI app", () => {
  test("reads the scenes and facts it was given", async () => {
    const { use, outline, scene, projectId, decide } = await connected();
    expect((await use("list_projects")).data.projects).toMatchObject([{ project: projectId, title: "Tidewrack" }]);
    expect(outline.data.scenes.map((s: { heading: string }) => s.heading)).toEqual(["INT. LIGHTHOUSE - NIGHT", "EXT. SHOALS - DAWN"]);
    expect((await use("read_scenes", { project: projectId, scenes: [scene] })).data.scenes[0].text).toContain("trims the wick by touch");
    await decide("character:marrow", "approve");
    await decide("character:tobin", "reject");
    const facts = (await use("get_facts", { project: projectId })).data;
    expect(facts.approved).toMatchObject([{ name: "Marrow", scriptAgrees: true }]);
    expect(facts.dismissed.map((d: { name: string }) => d.name)).toEqual(["Tobin"]);
  });

  test("reads what was written a moment ago", async () => {
    const { as, documentId, use, projectId } = await connected();
    const { version, text } = await as.query(api.writing.loadDraft, { documentId });
    const insert = "\nINT. CELLAR - NIGHT\n\nA lamp, unlit.\n";
    await as.mutation(api.writing.saveDraft, { documentId, baseVersion: version, changes: [{ from: text.length, to: text.length, insert }], length: text.length + insert.length, saveId: "late" });
    expect((await use("get_outline", { project: projectId })).data.scenes.at(-1).heading).toBe("INT. CELLAR - NIGHT");
  });

  test("a suggestion waits for the writer, says where it came from, and changes nothing by itself", async () => {
    const { statuses, idea, look, as, documentId, decide } = await connected();
    expect(await statuses(idea())).toEqual(["waiting"]);
    const seen = await look();
    expect(seen.facts).toEqual([]);
    expect(seen.claims.find((c) => c.key === "character:marrow#secret")).toMatchObject({ state: "pending", reader: "Claude (connected app)", evidence: [{ quote: "trims the wick by touch" }] });
    expect((await as.query(api.writing.loadDraft, { documentId })).text).toBe(SCRIPT);
    await decide("character:marrow#secret", "approve");
    expect((await look()).facts).toMatchObject([{ name: "Marrow", fields: { secret: "She is losing her sight." } }]);
  });

  test("only what holds up is added, and asking twice adds nothing", async () => {
    const { statuses, idea, decide, look } = await connected();
    expect(await statuses(
      idea(), idea(), idea({ quote: "She pushes him in." }), idea({ scene: "s99" }), idea({ subject: "Nobody Here", detail: "fear" }), idea({ detail: "none" }),
    )).toEqual(["waiting", "already-there", "quote-not-found", "no-such-scene", "not-usable", "not-usable"]);
    expect(await statuses(idea())).toEqual(["already-there"]);
    await decide("character:marrow#secret", "reject");
    expect(await statuses(idea({ statement: "She is nearly blind." }))).toEqual(["already-decided"]);
    expect((await look()).claims.filter((c) => c.reader !== "rules")).toHaveLength(1);
  });

  test("it may only read unless the writer allowed more", async () => {
    const { t, key, suggest, idea, look } = await connected(false);
    expect(await suggest(idea())).toMatchObject({ problem: true, text: expect.stringContaining("not_allowed") });
    expect((await look()).claims.every((c) => c.reader === "rules")).toBe(true);
    const listed = await (await post(t, key, { jsonrpc: "2.0", id: 1, method: "tools/list" })).json() as { result: { tools: { name: string }[] } };
    expect(listed.result.tools.map((x) => x.name)).toEqual(["list_projects", "get_outline", "read_scenes", "get_facts"]);
  });

  test("no other project opens, and the answer does not say whether it exists", async () => {
    const { t, as, use, projectId } = await connected();
    const mine = await as.mutation(api.workspace.start, { title: "Not shared", kind: "screenplay", text: SCRIPT });
    const other = await project(t, SCRIPT, "someone-else");
    const answers = await Promise.all([mine.projectId, other.projectId, "nothing"].map((id) => use("get_facts", { project: id })));
    expect(new Set(answers.map((a) => a.text)).size).toBe(1);
    expect(answers[0]!.text).toContain("not_allowed");
    // A project that changes hands closes too.
    await t.run(async (ctx) => { await ctx.db.patch(projectId, { ownerUserId: (await ctx.db.get(other.projectId))!.ownerUserId }); });
    expect((await use("get_facts", { project: projectId })).text).toBe(answers[0]!.text);
    expect((await use("list_projects")).data.projects).toEqual([]);
  });

  test("a connection can only be made to one's own projects, and only its owner can see or end it", async () => {
    const { t, as, connectionId, use } = await connected();
    const other = await project(t, SCRIPT, "someone-else");
    const make = (projectIds: Id<"projects">[], name = "Second") => as.action(api.connector.connect, { name, projectIds, maySuggest: true });
    await expect(make([other.projectId])).rejects.toThrow("Forbidden");
    await expect(make([])).rejects.toThrow("Choose at least one project");
    await expect(t.action(api.connector.connect, { name: "x", projectIds: [other.projectId], maySuggest: true })).rejects.toThrow("Not authenticated");
    expect((await other.as.query(api.connector.list, {}))!.connections).toEqual([]);
    await expect(other.as.mutation(api.connector.disconnect, { connectionId, clear: true })).rejects.toThrow("Connection not found");
    expect((await use("list_projects")).status).toBe(200);
  });

  test("ending it works at once, and can take undecided suggestions away", async () => {
    const { as, connectionId, use, statuses, idea, decide, look } = await connected();
    await statuses(idea(), idea({ detail: "fear", statement: "The dark." }), idea({ detail: "wound", statement: "The storm." }));
    await decide("character:marrow#secret", "reject");
    await decide("character:marrow#wound", "approve");
    await as.mutation(api.connector.disconnect, { connectionId, clear: true });
    expect((await use("list_projects")).status).toBe(401);
    expect((await look()).claims.filter((c) => c.reader !== "rules").map((c) => [c.key, c.state])).toEqual([["character:marrow#secret", "rejected"], ["character:marrow#wound", "accepted"]]);
    // What the writer approved is theirs, whoever suggested it.
    expect((await look()).facts).toMatchObject([{ name: "Marrow", fields: { wound: "The storm." }, check: { status: "supported" } }]);
  });

  test("an unused connection ends after 90 days", async () => {
    const { use } = await connected();
    jest.setSystemTime(Date.now() + 91 * 86_400_000);
    expect((await use("list_projects")).status).toBe(401);
  });

  test("limits hold", async () => {
    const { t, use, connectionId, statuses, idea } = await connected();
    const set = (patch: Record<string, unknown>) => t.run((ctx) => ctx.db.patch(connectionId, patch));
    const now = Date.now();
    await set({ minute: { start: now, calls: 60 } });
    expect((await use("list_projects")).text).toContain("too_much");
    jest.setSystemTime(now + 61_000);
    expect((await use("list_projects")).problem).toBe(false);
    await set({ day: { start: now, calls: 5, characters: 1_000_000 } });
    expect((await use("list_projects")).text).toContain("too_much");
    await set({ day: { start: now, calls: 0, characters: 0 } });
    const many = Array.from({ length: 52 }, (_, i) => idea({ kind: "theme", subject: `Idea ${i}` }));
    const all = [...await statuses(...many.slice(0, 20)), ...await statuses(...many.slice(20, 40)), ...await statuses(...many.slice(40))];
    expect(all.filter((s) => s === "waiting")).toHaveLength(50);
    expect(all.slice(-2)).toEqual(["review-full", "review-full"]);
  });

  test("the record of use has no script text, and wrong input is not repeated back", async () => {
    const { t, use, projectId, idea, suggest } = await connected();
    await suggest(idea());
    const wrong = await suggest(idea({ certainty: "trims the wick by touch" }));
    expect(wrong.text).toContain("items.0.certainty");
    expect(wrong.text).not.toContain("trims");
    await use("read_scenes", { project: projectId, scenes: ["s99"] });
    const rows = await t.run((ctx) => ctx.db.query("connectionUses").collect());
    expect(rows.map((r) => [r.tool, r.suggested, r.refused])).toEqual([["get_outline", 0, undefined], ["suggest_facts", 1, undefined], ["suggest_facts", 0, "bad_request"], ["read_scenes", 0, "no_such_scene"]]);
    expect(JSON.stringify(rows)).not.toMatch(/wick|sight|MARROW/i);
  });

  test("the key opens nothing else, and is not stored", async () => {
    const { t, key, documentId, projectId } = await connected();
    // What the key gives is not an identity, so every other function sees a stranger.
    await expect(t.query(api.story.getWorkspace, { projectId })).rejects.toThrow("Not authenticated");
    await expect(t.mutation(api.story.decideClaims, { documentId, items: [{ claimKey: "character:marrow", signature: "", action: "approve" }] })).rejects.toThrow("Not authenticated");
    const rows = await t.run((ctx) => ctx.db.query("connections").collect());
    expect(JSON.stringify(rows)).not.toContain(key.slice(4));
    expect(await t.query(internal.connector.check, { keyHash: key })).toBeNull();
  });

  test("strangers and a server without the setting are turned away", async () => {
    const { t, key, as, projectId } = await connected();
    const ping = { jsonrpc: "2.0", id: 1, method: "ping" };
    expect((await post(t, null, ping)).status).toBe(401);
    expect((await post(t, `glc_${"A".repeat(43)}`, ping)).status).toBe(401);
    // A page's own Origin header is refused too. The test environment removes that header, so evals/connector.ts checks it.
    expect((await post(t, key, "{")).status).toBe(400);
    expect((await post(t, key, " ".repeat(100_001))).status).toBe(413);
    expect((await t.fetch("/mcp", { method: "GET", headers: { authorization: `Bearer ${key}` } })).status).toBe(405);
    expect((await post(t, key, ping)).status).toBe(200);
    delete process.env.CONNECTOR_URL;
    expect((await post(t, key, ping)).status).toBe(404);
    expect(await as.query(api.connector.list, {})).toBeNull();
    await expect(as.action(api.connector.connect, { name: "x", projectIds: [projectId], maySuggest: true })).rejects.toThrow("not available");
  });
});

describe("the protocol", () => {
  const host = { instructions: "Read.", tools: async () => [{ name: "look" }], call: async (name: unknown) => (name === "look" ? { text: "seen", problem: false } : null) };
  const ask = (method: string, params: Record<string, unknown> = {}, headers: Record<string, string> = {}, id: unknown = 1) =>
    answer({ jsonrpc: "2.0", ...(id === undefined ? {} : { id }), method, params }, new Headers(headers), host) as Promise<{ status: number; body: { result?: Record<string, unknown>; error?: { code: number; data?: unknown } } }>;
  const modern = (method: string, params: Record<string, unknown> = {}, headers: Record<string, string> = {}, version = "2026-07-28") =>
    ask(method, { ...params, _meta: { "io.modelcontextprotocol/protocolVersion": version } }, { "mcp-protocol-version": version, "mcp-method": method, ...headers });

  test("older apps begin with initialize", async () => {
    expect((await ask("initialize", { protocolVersion: "2025-06-18" })).body.result).toMatchObject({ protocolVersion: "2025-06-18", capabilities: { tools: {} } });
    expect((await ask("initialize", { protocolVersion: "1999-01-01" })).body.result).toMatchObject({ protocolVersion: "2025-11-25" });
    expect(await answer({ jsonrpc: "2.0", method: "notifications/initialized" }, new Headers(), host)).toEqual({ status: 202 });
    expect((await ask("tools/list", {}, { "mcp-protocol-version": "2025-06-18" })).body.result).toEqual({ tools: [{ name: "look" }] });
    expect((await ask("tools/call", { name: "look" })).body.result).toMatchObject({ content: [{ type: "text", text: "seen" }] });
    expect((await ask("resources/list")).body.error?.code).toBe(-32601);
    expect((await ask("tools/list", {}, { "mcp-protocol-version": "1999-01-01" })).status).toBe(400);
  });

  test("newer apps send everything with each request", async () => {
    expect((await modern("server/discover")).body.result).toMatchObject({ resultType: "complete", supportedVersions: expect.arrayContaining(["2026-07-28"]), cacheScope: "private" });
    expect((await modern("tools/call", { name: "look" }, { "mcp-name": "look" })).body.result).toMatchObject({ resultType: "complete", isError: false });
    expect((await modern("tools/call", { name: "look" }, { "mcp-name": `=?base64?${btoa("look")}?=` })).status).toBe(200);
    expect((await modern("tools/call", { name: "gone" }, { "mcp-name": "gone" })).body.error?.code).toBe(-32602);
    expect(await modern("initialize")).toMatchObject({ status: 404, body: { error: { code: -32601 } } });
  });

  test("headers must match the request", async () => {
    const mismatch = { status: 400, body: { error: { code: -32020 } } };
    expect(await modern("tools/call", { name: "look" }, { "mcp-name": "other" })).toMatchObject(mismatch);
    expect(await modern("tools/list", {}, { "mcp-method": "tools/call" })).toMatchObject(mismatch);
    expect(await ask("tools/list", {}, { "mcp-protocol-version": "2026-07-28", "mcp-method": "tools/list" })).toMatchObject(mismatch);
    expect(await modern("tools/list", {}, {}, "2030-01-01")).toMatchObject({ status: 400, body: { error: { code: -32022, data: { requested: "2030-01-01" } } } });
  });
});
