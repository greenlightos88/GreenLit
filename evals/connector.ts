/**
 * Checks a running connector from outside, as an app would use it.
 *
 *   GREENLIT_URL=http://127.0.0.1:3211/mcp GREENLIT_KEY=glc_… bun evals/connector.ts
 *
 * Reads only. Uses the address directly in both forms of the protocol, then through
 * the desktop helper. Prints counts, never script text or the key.
 */
import { spawn } from "node:child_process";

const { GREENLIT_URL: url, GREENLIT_KEY: key } = process.env;
if (!url || !key) throw new Error("Set GREENLIT_URL and GREENLIT_KEY.");
let failures = 0;
const check = (name: string, ok: boolean, note: string | number = "") => {
  console.log(ok ? "ok  " : "FAIL", name, note);
  if (!ok) failures++;
};
interface Reply { result?: Record<string, unknown> & { content?: { text: string }[]; tools?: { name: string }[] }; error?: { code: number } }
const post = async (body: unknown, headers: Record<string, string> = {}, withKey = key) => {
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${withKey}`, ...headers }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => null) as Reply | null };
};
const VERSION = "2026-07-28";
const modern = (method: string, params: Record<string, unknown> = {}) => post(
  { jsonrpc: "2.0", id: 1, method, params: { ...params, _meta: { "io.modelcontextprotocol/protocolVersion": VERSION, "io.modelcontextprotocol/clientInfo": { name: "check", version: "1" }, "io.modelcontextprotocol/clientCapabilities": {} } } },
  { "mcp-protocol-version": VERSION, "mcp-method": method, ...(params.name ? { "mcp-name": String(params.name) } : {}) },
);

check("a web page is refused", (await post({}, { origin: "https://evil.example" })).status === 403);
check("a wrong key is refused", (await post({}, {}, `glc_${"A".repeat(43)}`)).status === 401);
check("reading the address is refused", (await fetch(url, { headers: { authorization: `Bearer ${key}` } })).status === 405);
check("newer form answers", (await modern("server/discover")).body?.result?.resultType === "complete");
const tools = (await modern("tools/list")).body?.result?.tools?.map((t) => t.name) ?? [];
check("tools", tools.length >= 4, tools.join(", "));
const projects = JSON.parse((await modern("tools/call", { name: "list_projects", arguments: {} })).body!.result!.content![0]!.text) as { projects: { project: string }[] };
check("projects", projects.projects.length > 0, projects.projects.length);
const started = performance.now();
const outline = JSON.parse((await modern("tools/call", { name: "get_outline", arguments: { project: projects.projects[0]!.project } })).body!.result!.content![0]!.text) as { scenes: unknown[] };
check("outline", outline.scenes.length > 0, `${outline.scenes.length} scenes in ${Math.round(performance.now() - started)} ms`);

const helper = spawn("node", [new URL("../public/greenlit-connector.mjs", import.meta.url).pathname], { env: { ...process.env, GREENLIT_URL: url, GREENLIT_KEY: key }, stdio: ["pipe", "pipe", "inherit"] });
const replies: (Reply & { id: number })[] = [];
let partial = "";
helper.stdout.on("data", (d: Buffer) => {
  const lines = (partial + d.toString()).split("\n");
  partial = lines.pop()!;
  replies.push(...lines.map((l) => JSON.parse(l) as Reply & { id: number }));
});
const say = (o: Record<string, unknown>) => helper.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...o })}\n`);
say({ id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "check", version: "1" } } });
say({ method: "notifications/initialized" });
say({ id: 2, method: "tools/list" });
say({ id: 3, method: "tools/call", params: { name: "list_projects", arguments: {} } });
for (let i = 0; i < 100 && replies.length < 3; i++) await Bun.sleep(100);
helper.kill();
check("desktop helper", replies.map((r) => r.id).join() === "1,2,3" && replies.every((r) => r.result), `${replies.length} answers`);
process.exit(failures ? 1 : 0);
