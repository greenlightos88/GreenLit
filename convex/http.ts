import { httpRouter } from "convex/server";
import { internal } from "./_generated/api";
import { httpAction } from "./_generated/server";
import { answer } from "./domain/connector/protocol";
import { INSTRUCTIONS, describeTools } from "./domain/connector/tools";
import { connectorUrl } from "./connector";

const http = httpRouter();
const MAX_BODY = 100_000;
const hex = (b: ArrayBuffer): string => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");

/** Where a writer's own AI app connects. Closed unless CONNECTOR_URL is set. Nothing here is logged. */
const connector = httpAction(async (ctx, request) => {
  const reply = (status: number, body?: unknown, headers: Record<string, string> = {}) =>
    new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { "cache-control": "no-store", ...(body === undefined ? {} : { "content-type": "application/json" }), ...headers } });
  if (!connectorUrl()) return reply(404);
  // Apps do not send this. A web page does, and none may use a key from a browser.
  if (request.headers.has("origin")) return reply(403);
  if (request.method !== "POST") return reply(405, undefined, { allow: "POST" });
  const key = request.headers.get("authorization")?.match(/^Bearer (glc_[\w-]{43})$/i)?.[1];
  const keyHash = key ? hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key))) : "";
  const allowed = key ? await ctx.runQuery(internal.connector.check, { keyHash }) : null;
  if (!allowed) return reply(401, { error: "This connection has ended or was never made. Connect again in GreenLit, in Settings." }, { "www-authenticate": 'Bearer realm="GreenLit"' });
  const text = await request.text();
  if (text.length > MAX_BODY) return reply(413);
  let message: unknown;
  try {
    message = JSON.parse(text);
  } catch {
    return reply(400, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "This is not JSON." } });
  }
  const { status, body } = await answer(message, request.headers, {
    instructions: INSTRUCTIONS,
    tools: async () => describeTools(allowed.maySuggest),
    call: (name, input) => ctx.runMutation(internal.connector.call, { keyHash, tool: String(name), input }),
  });
  return reply(status, body);
});
for (const method of ["POST", "GET", "DELETE"] as const) http.route({ path: "/mcp", method, handler: connector });

export default http;
