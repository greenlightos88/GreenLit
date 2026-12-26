# Connecting GreenLit to a writer's own AI app

**Status:** proposal, 2026-12-25. Nothing here is built or deployed. The creator chooses first: see [Choices](#choices).

## What it is for

A writer who already pays for Claude or ChatGPT can use that app with their script. GreenLit offers an MCP server, which is a set of tools the app can call. The model runs in the writer's app, under their own plan and sign-in. GreenLit never sees that sign-in, never sends requests through it, and pays for no AI.

```text
Writer asks their app: "What does Marrow hide in act two?"
  → the app calls GreenLit's tools, inside what the writer allowed
  → GreenLit returns scenes and facts
  → the app offers suggestions, each with an exact quote
  → GreenLit checks the quotes and puts them in Review
  → the writer approves or dismisses them in GreenLit, and only there
```

## Rules it must keep

1. **It can read and suggest. It cannot decide.** No tool approves, dismisses, edits, restores, or deletes. An app that calls tools without asking can still only add items to Review.
2. **Approval needs the writer's own GreenLit session.** A connection's token is made for the connector alone and is refused by every other GreenLit function.
3. **Nothing is shared by default.** The writer picks the projects. New projects are not included.
4. **Every suggestion says where it came from,** and must quote the scene exactly, like any other reading.
5. **The writer can end it at any time,** and the next call fails.
6. **GreenLit works fully without it.**

## Permission

The app sends the writer to GreenLit to sign in. GreenLit then shows its own page:

> **Claude wants to use GreenLit** (claude.ai)
> Choose projects: ☐ The Low Light ☐ Harbour
> ☑ Read scenes and facts
> ☐ Suggest facts
> ☐ Suggest changes to the script
>
> What it reads goes to that app and is kept under your settings there. On a personal plan those may allow training. Check them first. GreenLit cannot take back what the app has read.

- Nothing is ticked except reading, and no project is chosen.
- The app's name is whatever it calls itself, so the page always shows its web address too.
- Settings lists each connection with its projects, permissions, last use, and **Disconnect**.
- A connection ends after 90 days without use.

| Permission | Scope | Allows |
|---|---|---|
| Read | `story.read` | `list_projects`, `get_outline`, `read_scenes`, `get_facts` |
| Suggest facts | `facts.suggest` | `suggest_facts` |
| Suggest script changes | `changes.suggest` | `suggest_script_change` |

## Sign-in

Follows the MCP authorization rules of 2026-07-28. GreenLit is the protected server. Clerk can be the sign-in server: its documentation covers both ways for apps to register. Check that its free plan includes this before relying on it.

- Publish protected-resource metadata, and answer a missing or bad token with 401 and a pointer to it. Answer a missing permission with 403 and the scope it needs.
- OAuth 2.1 with PKCE. Prefer Client ID Metadata Documents. Turn on dynamic registration, which is deprecated, only if an app needs it.
- Accept only tokens issued for this server's address. Never pass a token on, and never accept a GreenLit or Convex session token here.
- Access tokens last 15 minutes. The connection itself is looked up on every call, so *Disconnect* does not wait for a token to expire.

## Tools

All identifiers are opaque. Text from a script or a fact is returned in fields marked as the writer's material, never mixed into instructions.

### `list_projects`

In: nothing. Out: `{ projects: [{ project, title, revision, scenes, updatedAt }] }`, allowed projects only.

### `get_outline`

In: `{ project }`. Out: `{ revision, scenes: [{ scene, number, heading, summary, characters }], people: [{ name, scenes }], places: [{ name, scenes }] }`

### `read_scenes`

In: `{ project, scenes: string[1..10] }`. Out: `{ revision, scenes: [{ scene, heading, text }], left: string[] }`

At most 24,000 characters each time. Scenes that did not fit are named in `left`.

### `get_facts`

In: `{ project, kinds? }`. Out: `{ approved: [{ kind, subject, detail, statement, version, quote, differsFromScript }], dismissed: [{ kind, subject, statement }], waiting: number }`

Dismissed ideas are included so they are not offered again.

### `suggest_facts`

```ts
{
  project: string; revision: number; requestId: string;   // the same requestId never adds twice
  items: Array<{                                           // 1 to 20
    scene: string;
    kind: "character-detail" | "relationship" | "theme" | "world-rule";
    subject: string; other?: string; detail?: string;      // the same details as Read with AI
    statement: string;                                     // up to 600 characters
    quote: string;                                         // copied exactly from the scene
    basis: "stated" | "interpreted"; certainty: "high" | "medium" | "low";
  }>;
}
// → { results: [{ index, status: "waiting" | "already-there" | "already-decided" | "quote-not-found" | "scene-changed" }], reviewUrl }
```

### `suggest_script_change`

In: `{ project, revision, requestId, scene, before, after, reason }`. Out: `{ status: "waiting", reviewUrl }`

`before` must appear exactly once in the scene. The writer sees the difference in Review and applies it or not. Off unless ticked.

The two `suggest` tools are marked as writing, not destructive, and safe to repeat. The other four are marked read-only. Apps may show these marks, but GreenLit's safety does not depend on them.

### Errors

| Code | Meaning for the app |
|---|---|
| `not_allowed` | Not in this connection. The same answer whether or not the project exists |
| `connection_ended` | The writer disconnected |
| `script_moved` | Read the scenes again, then retry |
| `too_much` | Over a limit, with the number of seconds to wait |
| `review_full` | Too many suggestions are waiting. Ask the writer to go through them |
| `bad_request` | Which field is wrong. Script text is never repeated |

There is deliberately no tool to fetch a whole script at once, search across projects, export, change settings, see keys, or invite people.

## Limits

First values, to be set after measuring:

- 60 calls a minute and 1,000 a day for each connection
- 1,000,000 characters read a day, which is about six full screenplays
- 50 suggestions waiting in a project from one connection

Reading a feature script once should cost the database well under 1 MB. That is an estimate. Measure it with `evals/traffic.ts` before opening this, since it draws on the same free plan as writing.

## What can go wrong

| Risk | Answer |
|---|---|
| **A script hides instructions,** for example one sent by someone else. The app may obey them | GreenLit's tools can only add suggestions. But the writer's app may have *other* tools, such as mail, and could be told to send the script there. GreenLit cannot stop that. The permission page must say: do not connect scripts you do not trust, and turn off other tools while using this |
| The app offers nonsense or floods Review | Exact quotes, daily limits, a cap on what is waiting, and *Dismiss all from this connection* |
| A suggestion carries a link or formatting | Shown as plain text, with a length limit |
| A stolen token | 15 minutes, this server only, read and suggest only, listed under last use |
| An app pretends to be Claude | The permission page shows its address, and only exact return addresses are accepted |
| Another person's project | The same owner check as the rest of GreenLit, on every call, plus the connection's list |
| Someone wants to know what was read | A log of time, connection, tool, project, scene ids, and counts. Never script text, prompts, or tokens |

## How it fits the code

- Small server functions behind one HTTP address, calling internal functions with the writer's id. Ownership goes through the existing `openProject` and `openDocument`.
- `suggest_facts` uses the checks in `convex/domain/writing/extraction.ts`, and results appear beside other readings. They need their own source, so a later reading does not replace them.
- `suggest_script_change` uses `scriptChanges`, which today have no source, repeat protection, or cap. Those come first.
- New tables: `connections` and `connectionLog`.
- `decideClaims`, `decideChange`, and every other deciding function stay unreachable. A test must call each one with a connector token and expect a refusal.

## Before anyone uses it

Tests for: a token for another server, an expired token, a disconnected app, a project not chosen, another writer's project, a missing permission, a repeated request, a wrong quote, a scene that changed, every limit, and a script that tells the model to approve things. Then a real run with an invented script in each app.

## Choices

| | A. On your own computer first (recommended) | B. Public connector | C. Not now |
|---|---|---|---|
| How | A small program that a desktop app starts on your computer. It talks to a private GreenLit over Tailscale, with a connection made in GreenLit | GreenLit at a public web address with the sign-in above | Own key or local model, as built |
| Works with | Apps that can start local tools, such as Claude's desktop app and Claude Code | Claude on every plan (one connector on Free), on the web and phones. ChatGPT: Business, Enterprise, and Edu, on the web, by its help page | – |
| Public internet | No | Yes. Claude connects from Anthropic's servers, so a private address does not work | No |
| Money | None | None expected on free plans. Needs a public address and the Clerk check | None |
| Good for | Finding out if the suggestions are worth having, with the same tools and rules | Other writers | – |

**A then B** shares almost all the work: the tools, checks, limits, and Review changes are the same. Only the sign-in differs.

To go ahead, the creator decides:

1. A, B, or C.
2. Whether script changes may be suggested at all, or only facts.
3. For B: the public address, who runs it, and that a public deployment is approved.

## Sources

[MCP authorization, 2026-07-28](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization) · [Claude custom connectors](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp) · [MCP in ChatGPT](https://help.openai.com/en/articles/12584461-developer-mode-and-mcp-apps-in-chatgpt) · [How Clerk implements OAuth](https://clerk.com/docs/guides/configure/auth-strategies/oauth/how-clerk-implements-oauth) · [Anthropic's rules on subscriptions](https://code.claude.com/docs/en/legal-and-compliance)
