# GreenLit Project Status

**Last updated:** 2026-12-25, against `master` at `1c00ed2` plus the unmerged local branch `bong/architecture-security-ci-review`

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

## Current milestone

Vertical Slice Completion and Architecture Hardening.

The repository audit is done: [AUDIT-2026-12-25.md](../AUDIT-2026-12-25.md).

See `CURRENT_MILESTONE.md` for the authoritative scope.

## Known operational facts

- Bun is the only package manager.
- Authentication uses Clerk; server data and authorization use Convex.
- Project access is intended to be owner-scoped server-side.
- Only `/develop` uses saved data. The other six screens show sample data, labelled as such on the local branch.
- The corner assistant is deterministic and must remain honestly labelled until a real model-backed layer is connected.
- Absent CI or status checks must be reported as absent, not treated as passing.

## Current blockers

- On `master`, approving any suggested location, or an unnamed character, makes every compile fail. Fixed on the local branch.
- On `master`, `convex dev` and `convex deploy` stop at a type error in a fresh clone. Fixed on the local branch.
- The Pitch Document, the only type Develop compiles, can never pass its readiness check: it requires story beats, and nothing in the app creates them.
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
