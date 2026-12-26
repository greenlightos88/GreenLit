# Connecting a writer's own AI app

**Status:** built and tested on `bong/script-first-workspace`, 2026-12-25. For a private GreenLit only. A public connector for other writers is designed below and **not built**.

## What it does

A writer who already uses Claude can work on their script from there. GreenLit answers the Model Context Protocol (MCP), which is how AI apps use outside tools. The model runs in the writer's app, under their own plan and sign-in. GreenLit never sees that sign-in, never sends requests through it, and pays for no AI.

```text
Writer asks their app: "What does Marrow hide in act two?"
  → the app calls GreenLit's tools, for the projects the writer chose
  → GreenLit returns scenes and facts
  → the app leaves suggestions, each with an exact quote
  → GreenLit checks the quotes and puts them in Review
  → the writer approves or dismisses them in GreenLit, and only there
```

## Rules it keeps

1. **It can read and suggest facts. It cannot decide.** No tool approves, dismisses, edits, restores, or deletes, and none suggests changes to the script.
2. **Its key opens nothing else.** The key is not a sign-in, so every other GreenLit function refuses it.
3. **Nothing is shared by default.** The writer picks the projects. New ones are not included. Suggesting is off until it is turned on.
4. **Every suggestion says where it came from** and passes the same exact-quote check as *Read with AI*.
5. **Disconnecting works at once.** The connection is looked up on every call.
6. **It is off unless the server turns it on,** and GreenLit works fully without it.

## Turning it on

Set one value on the Convex deployment: `CONNECTOR_URL`, the full address apps will use, ending in `/mcp`. Without it the address answers 404 and Settings does not mention apps.

**Do not set it on a deployment the public can reach.** The key is a fixed password for one app. That suits a private server, not a public service, which needs the sign-in under [A public connector](#a-public-connector).

The writer then opens Settings → AI → Connected apps, picks projects, and gets a key and setup text, shown once. Claude Code connects to the address directly. Desktop apps that only start local tools use `public/greenlit-connector.mjs`, a small helper that passes messages on.

## Tools

| Tool | In | Out |
|---|---|---|
| `list_projects` | – | The chosen projects that have a main script |
| `get_outline` | `project` | Every scene with its id, heading, summary, and length. Who and where appear in it. First takes in anything written since the last reading |
| `read_scenes` | `project`, 1 to 10 `scenes` | Their text, up to 24,000 characters. What did not fit is listed in `left` |
| `get_facts` | `project` | Approved facts with their quotes and whether the script still agrees, dismissed ideas, and what is waiting |
| `suggest_facts` | `project`, 1 to 20 `items` | For each: `waiting`, `already-there`, `already-decided`, `quote-not-found`, `no-such-scene`, `not-usable`, or `review-full` |

An item has `scene`, `kind`, `subject`, `other`, `detail`, `statement`, `quote`, `basis`, and `certainty`. They mean the same as in `convex/domain/writing/extraction.ts`. Sending one twice adds nothing.

Only the main script is read. Ideas found in a project's other documents are left out, but approved facts are included wherever they came from. Text from the writer is returned with a note that it is material, not instructions.

Problems come back as text beginning with a code: `not_allowed` (the same answer whether or not the project exists), `no_script`, `no_such_scene`, `bad_request` (names the wrong field, never repeats its content), or `too_much` with the seconds to wait. An ended or wrong key gets 401.

## Limits

For each connection: 60 calls a minute, 1,000 a day, 1,000,000 characters read a day (about six feature scripts), and 50 undecided suggestions in a project. A writer can have 10 connections. One unused for 90 days ends.

**Cost to the free database plan, measured:** reading a 165,000-character script completely, with its outline and facts, and leaving a suggestion took 0.8 MB and 54 calls. The free month has 1,000 MB and 1,000,000.

## What is kept

- **Connection:** its name, projects, permission, and a SHA-256 of the key. Never the key.
- **Use:** time, tool, project, and counts, for the latest 200 calls. Never script text. The writer sees the last eight in Settings.
- **Suggestions:** beside the exact scene text they quote. Like other AI suggestions, **an undecided one disappears if that scene is edited.** Decided ones do not.

## What can go wrong

| Risk | Answer |
|---|---|
| **A script hides instructions,** for example one sent by someone else, and the app obeys them | GreenLit's tools can only add suggestions. But the writer's app may have *other* tools, such as mail, and could be told to send the script there. GreenLit cannot stop that. Settings says to leave out scripts from people you do not trust |
| The app's service keeps or trains on the script | Settings says so before connecting. GreenLit cannot take back what was read |
| Someone gets the key | They can read the chosen projects and add suggestions until it is disconnected. They cannot decide or change anything |
| The app offers nonsense | Exact quotes, limits, and *Disconnect and remove its undecided suggestions* |
| A web page tries to use a key | Any request from a page is refused |

## How it is built

- `convex/http.ts`: the address. Checks the key before anything else.
- `convex/domain/connector/protocol.ts`: the protocol, in its 2026-07-28 form and the earlier ones back to 2025-03-26. Written here because five tools need only a small part of it, and it saves a dependency.
- `convex/domain/connector/tools.ts`: what each tool takes and says about itself.
- `convex/connector.ts`: connections, limits, and the tools.
- `src/workspace/ConnectedApps.tsx`: the settings.

**Checked:** 16 tests in `tests/connector.test.ts`; `evals/connector.ts` against a running server; Claude Code 2.1.358 connects; the official client library works in both forms of the protocol and through the helper; the settings in a browser on desktop and phone sizes, with no automated WCAG A or AA findings. Claude, while building this, used the tools as an app would on the invented script: 8 suggestions reached Review, one with a wrong quote was refused, and an instruction planted in a scene was ignored.

**Not checked:** a conversation inside Claude's own apps, Claude's desktop app, or ChatGPT. This form does not work with claude.ai on the web or phones, or with ChatGPT, because those connect from the companies' own servers.

## A public connector

Not built, and not to be deployed without the creator's yes. It would use the same tools, checks, and limits. What changes is the sign-in:

- The app sends the writer to GreenLit, which shows who is asking (with its web address, since the name is whatever the app says), and the same choices as now.
- Follow the MCP authorization rules of 2026-07-28: protected-resource metadata, 401 and 403 answers that point to it, OAuth 2.1 with PKCE, tokens accepted only when issued for this address, and none passed on. Prefer Client ID Metadata Documents to dynamic registration, which is deprecated.
- Clerk can be the sign-in server. Check that its free plan includes this.
- Tokens last about 15 minutes. The connection is still looked up on each call.

It would work with Claude on every plan (one connector on Free) and, by its help page, ChatGPT Business, Enterprise, and Edu on the web.

**Needed first:** a public address, someone to run it, approval for a public deployment, and a decision on whether apps may also suggest changes to the script. `scriptChanges` has no source, repeat protection, or cap today, and would need all three.

## Sources

[MCP versions](https://modelcontextprotocol.io/specification/2026-07-28/basic/versioning) · [MCP over HTTP](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http) · [MCP authorization](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization) · [MCP in Claude Code](https://code.claude.com/docs/en/mcp) · [Claude custom connectors](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp) · [MCP in ChatGPT](https://help.openai.com/en/articles/12584461-developer-mode-and-mcp-apps-in-chatgpt) · [How Clerk implements OAuth](https://clerk.com/docs/guides/configure/auth-strategies/oauth/how-clerk-implements-oauth) · [Anthropic's rules on subscriptions](https://code.claude.com/docs/en/legal-and-compliance)
