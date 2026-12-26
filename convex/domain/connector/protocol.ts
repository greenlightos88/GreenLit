/**
 * The Model Context Protocol, as much of it as five tools need. Answers one
 * message with one JSON reply. Speaks the 2026-07-28 revision, where each request
 * stands alone, and the earlier ones that begin with `initialize`. No sessions,
 * streams, or server requests in either.
 */
const MODERN = "2026-07-28";
const LEGACY = ["2025-11-25", "2025-06-18", "2025-03-26"];
const META = "io.modelcontextprotocol/";
const SERVER = { name: "greenlit", title: "GreenLit", version: "1.0.0" };

export interface Host {
  instructions: string;
  tools(): Promise<unknown[]>;
  /** Null when there is no such tool. */
  call(name: unknown, input: unknown): Promise<{ text: string; problem: boolean } | null>;
}
export interface Answer { status: number; body?: unknown }
interface Message { id?: unknown; method?: unknown; params?: Record<string, unknown> }

/** Header values that are not plain ASCII arrive in this wrapper. */
function headerText(value: string | null): string | null {
  const wrapped = value?.match(/^=\?base64\?([A-Za-z0-9+/=]*)\?=$/)?.[1];
  if (wrapped === undefined) return value;
  try {
    return new TextDecoder().decode(Uint8Array.from(atob(wrapped), (c) => c.charCodeAt(0)));
  } catch {
    return null;
  }
}

export async function answer(raw: unknown, headers: { get(name: string): string | null }, host: Host): Promise<Answer> {
  const message = (raw ?? {}) as Message;
  const { id, method } = message;
  const params = message.params && typeof message.params === "object" ? message.params : {};
  const fail = (status: number, code: number, text: string, data?: unknown): Answer =>
    ({ status, body: { jsonrpc: "2.0", id: typeof id === "string" || typeof id === "number" ? id : null, error: { code, message: text, ...(data ? { data } : {}) } } });
  if (Array.isArray(raw) || typeof method !== "string") return fail(400, -32600, "Send one request at a time.");
  // Nothing a client only announces needs an answer here.
  if (id === undefined) return { status: 202 };

  const meta = params._meta as Record<string, unknown> | undefined;
  const asked = meta?.[`${META}protocolVersion`];
  const header = headers.get("mcp-protocol-version");
  const modern = asked !== undefined || header === MODERN;
  if (modern) {
    if (header !== asked) return fail(400, -32020, "The MCP-Protocol-Version header does not match the request.");
    if (asked !== MODERN) return fail(400, -32022, "Unsupported protocol version", { supported: [MODERN, ...LEGACY], requested: asked });
    if (headers.get("mcp-method") !== method) return fail(400, -32020, "The Mcp-Method header does not match the request.");
    if (method === "tools/call" && headerText(headers.get("mcp-name")) !== params.name) return fail(400, -32020, "The Mcp-Name header does not match the request.");
  } else if (header && method !== "initialize" && !LEGACY.includes(header)) {
    return fail(400, -32022, "Unsupported protocol version", { supported: [MODERN, ...LEGACY], requested: header });
  }
  const done = (result: Record<string, unknown>, cached = false): Answer => ({
    status: 200,
    body: { jsonrpc: "2.0", id, result: modern ? { resultType: "complete", ...result, ...(cached ? { ttlMs: 60_000, cacheScope: "private" } : {}) } : result },
  });

  if (method === "tools/list") return done({ tools: await host.tools() }, true);
  if (method === "tools/call") {
    const result = await host.call(params.name, params.arguments ?? {});
    return result ? done({ content: [{ type: "text", text: result.text }], isError: result.problem }) : fail(200, -32602, "Unknown tool.");
  }
  if (modern && method === "server/discover") {
    return done({ supportedVersions: [MODERN, ...LEGACY], capabilities: { tools: {} }, instructions: host.instructions, _meta: { [`${META}serverInfo`]: SERVER } }, true);
  }
  if (!modern && method === "initialize") {
    const wanted = String(params.protocolVersion);
    return done({ protocolVersion: LEGACY.includes(wanted) ? wanted : LEGACY[0], capabilities: { tools: {} }, serverInfo: SERVER, instructions: host.instructions });
  }
  if (!modern && method === "ping") return done({});
  return fail(modern ? 404 : 200, -32601, "Method not found.");
}
