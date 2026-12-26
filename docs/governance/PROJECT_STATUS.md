# GreenLit Project Status

**Last updated:** 2026-12-25, against `master` at `1c00ed2` plus two unmerged branches: `bong/architecture-security-ci-review` (PR #22) and, on top of it, the local `bong/script-first-workspace`

This document is the operational memory of the repository. It records observed state, not aspiration. Update it at the end of every milestone or when an active pull request materially changes repository state.

## Product position

GreenLit is a creator-owned Creative Intelligence Operating System. Its core truth flow is:

```text
Fragment → Candidate → Creator Approval → Canon → Immutable Snapshot → Compilation → Artifact
```

Repository doctrine requires explicit creator authority, provenance, immutable history, and a clear separation between inference and canon.

## Default branch

- Branch: `master`
- Latest functional change: `/develop` restores saved projects after reload (PR #17, July 28, 2026)

## Open pull requests

| PR | What it does | State |
|---|---|---|
| [#20](https://github.com/greenlightos88/GreenLit/pull/20) | Requires a session report; adds a governance check to `bun run check` | Draft, CI passed July 29 |
| [#21](https://github.com/greenlightos88/GreenLit/pull/21) | Connects Projects to saved data; improves Develop | Draft, CI passed July 29; signed-in browser test still required |

Both would fail CI if re-run on their current lockfile, because of security advisories published since July. The local branch above fixes that.

## Built, waiting for the creator's review

The script-first workspace, on `bong/script-first-workspace`. Not pushed or merged. Design: [SCRIPT-FIRST-WORKSPACE.md](../architecture/SCRIPT-FIRST-WORKSPACE.md).

- **Works:** writing screenplays and Markdown with saves that survive reloads, lost connections, and two devices; review of what the script says; versioned facts with a decision record; script changes only by approval; a pitch from approved facts; settings kept with the account; optional AI reading with the writer's own key or a model on their own computer, with a monthly limit. Services, limits, and costs: [AI-PROVIDERS-AND-COSTS.md](../architecture/AI-PROVIDERS-AND-COSTS.md).
- **Checked:** typecheck, lint, build, dependency audit, and 296 tests (182 before this work); the whole journey in a browser on a local Convex; WCAG A and AA by automated check on the writer, project, and settings screens, including the AI settings and reading dialog.
- **Lighter on the database:** an hour of writing takes about a fifth of the traffic it did, and no history was removed. Measurements and what fits in the free plan: [AI-PROVIDERS-AND-COSTS.md](../architecture/AI-PROVIDERS-AND-COSTS.md#costs).
- **Sample to look at:** a private copy with a made-up AI service, an invented script, no real keys, and no way out to the internet. The earlier private preview is unchanged.
- **Connected apps:** a writer's own AI app, such as Claude Code, can read chosen projects and suggest facts. It cannot approve or change anything. Off unless the server sets `CONNECTOR_URL`, and for private servers only. A public version is designed, not built. [CONNECTED-APPS.md](../architecture/CONNECTED-APPS.md).
- **Not checked:** a real Clerk sign-in, a conversation in Claude's own apps through the connector, a real AI key or any paid model (two small local models were tried, and neither read well enough to trust), an iPhone, and opening an export in Final Draft.

## Current milestone

Script-first workspace, directed by the creator on 2026-12-25, continuing Vertical Slice Completion and Architecture Hardening.

The repository audit is done: [AUDIT-2026-12-25.md](../AUDIT-2026-12-25.md).

See `CURRENT_MILESTONE.md` for the authoritative scope.

## Known operational facts

- Bun is the only package manager.
- Authentication uses Clerk; server data and authorization use Convex.
- Project access is intended to be owner-scoped server-side.
- On `master`, only `/develop` uses saved data. On the script-first branch the home page, projects, writer, and settings do too; the older screens remain under *Earlier screens* in Settings, labelled.
- *Read with AI* is the only code that calls a model. It uses the writer's own key or local model, and needs their permission for the project. Storing keys needs `KEY_VAULT_KEYS` on the Convex deployment. `ANTHROPIC_API_KEY` is no longer read.
- GreenLit starts closed-source, by the creator's decision. The repository is public and has no licence file, so the code can be seen but nobody has been given permission to use it. Only the owner, `greenlightos88`, can make it private. Earlier copies may remain with others.
- The corner assistant is deterministic and must remain honestly labelled until a real model-backed layer is connected.
- Absent CI or status checks must be reported as absent, not treated as passing.

## Current blockers

- On `master`, approving any suggested location, or an unnamed character, makes every compile fail. Fixed on the local branch.
- On `master`, `convex dev` and `convex deploy` stop at a type error in a fresh clone. Fixed on the local branch.
- The Pitch Document, the only type Develop compiles, can never pass its readiness check on `master`: it requires story beats, and nothing in the app creates them. On the script-first branch beats come from the script.
- The complete flow has been run in a browser with a stand-in for Clerk, not with a real Clerk sign-in.

## Update protocol

At the end of each implementation cycle, replace stale information in this file with:

- completed capability;
- merged and active pull requests;
- exact verification results;
- blockers;
- known limitations;
- technical debt affecting the next milestone;
- creator-approved next objective.

Never preserve a reassuring status that the repository no longer supports.
