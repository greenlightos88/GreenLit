#!/usr/bin/env node
// Lets a desktop AI app that can only start local tools use GreenLit. Passes each message to
// GreenLit's address and hands back the answer. Needs Node 20 or later and nothing else.
// Settings, from the app's own configuration: GREENLIT_URL and GREENLIT_KEY.
import { createInterface } from "node:readline";

const { GREENLIT_URL: url, GREENLIT_KEY: key } = process.env;
if (!url || !key) {
  console.error("Set GREENLIT_URL and GREENLIT_KEY. GreenLit shows both when you connect an app.");
  process.exit(1);
}
const VERSION = "io.modelcontextprotocol/protocolVersion";
/** Header values must be plain text, so anything else is wrapped. */
const plain = (s) => (/^[\x21-\x7e](?:[\x20-\x7e]*[\x21-\x7e])?$/.test(s) && !s.startsWith("=?") ? s : `=?base64?${Buffer.from(s).toString("base64")}?=`);
let agreed;

async function pass(line) {
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    return { jsonrpc: "2.0", id: null, error: { code: -32700, message: "This is not JSON." } };
  }
  const version = message.params?._meta?.[VERSION] ?? agreed;
  const failed = (text) => (message.id === undefined ? undefined : { jsonrpc: "2.0", id: message.id, error: { code: -32000, message: text } });
  try {
    const response = await fetch(url, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(60_000), body: line,
      headers: {
        "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${key}`,
        ...(version ? { "mcp-protocol-version": version } : {}), "mcp-method": String(message.method),
        ...(message.params?.name ? { "mcp-name": plain(String(message.params.name)) } : {}),
      },
    });
    if (response.status === 202) return undefined;
    const body = await response.json().catch(() => undefined);
    if (body?.jsonrpc !== "2.0") return failed(response.status === 401 ? "This connection has ended. Connect again in GreenLit, in Settings." : `GreenLit answered with ${response.status}.`);
    if (message.method === "initialize") agreed = body.result?.protocolVersion;
    return body;
  } catch {
    return failed("GreenLit could not be reached. Check that this computer is connected to it.");
  }
}

let waiting = Promise.resolve();
createInterface({ input: process.stdin }).on("line", (line) => {
  if (!line.trim()) return;
  // In order, so that a request never overtakes the greeting.
  waiting = waiting.then(() => pass(line)).then((reply) => { if (reply) process.stdout.write(`${JSON.stringify(reply)}\n`); });
});
