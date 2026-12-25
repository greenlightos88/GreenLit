# Script-first workspace

**Status:** approved direction (creator chose Page layout and Studio theme, 2026-12-25). Built on `bong/script-first-workspace`.

A creator opens a project and writes. Everything else on the page is read from the saved script, and nothing becomes story truth until the creator decides it.

## Three kinds of truth, never mixed

| | What it is | Where it lives | Who changes it |
|---|---|---|---|
| **The script** | The creator's words | `writingDocuments`, `writingHeads`, `writingRevisions`, `writingParts` | The creator only |
| **What the script says** | Claims read from one saved revision, each with a scene, a text span, and a quote | `sceneReadings` (cache), `storyViews` (current view) | Recomputed; never edited |
| **What the creator decided** | Approved facts and every decision about them | `candidates`, `canonEvents`, `projectObjects`, `projectObjectVersions` | Explicit creator action only |

This extends the existing law in `CANON.md` (Fragment → Candidate → decision → Canon → Snapshot → Compile). It does not add a second path to Canon:

- A **claim** is not a Candidate yet. When the creator decides on it, one mutation saves the scene as a Fragment, creates the Candidate with its evidence, and records the decision. Undecided claims therefore cannot go stale in a queue: they are always the latest reading.
- Approved facts are changed only by `reviseFact`, `retireFact`, and `restoreFact`. Each needs the version the creator was looking at, stores a new immutable version, and writes a `canonEvents` row.
- Snapshots and compiled documents are unchanged and stay frozen.

## Saving

1. Every change is journalled on the device, then sent with the version it was based on.
2. The server accepts a save only if that version is still the latest. It never overwrites.
3. If someone else saved first, the two are merged line by line against their common base. If both changed the same lines, nothing is saved until the creator picks, and the copy not chosen is kept as a revision.
4. Repeating a save (lost reply, reconnect) is recognised by its save id.
5. A **revision** is an immutable list of scene texts, stored once each. One is made before each reading, on request, and before any restore or applied change.

## Reading the script

Runs on the server after writing pauses, in one scheduled job per document.

- The script is split at scene headings. Each scene keeps its id across edits, moves, and renames (exact text, then heading, then similarity).
- Only scenes whose text changed are read again. Readings are keyed by scene text and reader version.
- Rules, not AI: speakers, introductions such as `MARROW (60s, wool coat)`, scene headings, times of day, stated family relations, the creator's own `= synopsis` lines, and tagged notes such as `[[Theme: memory]]`.
- **Beats are derived from scenes as they are written.** There is no beat step before writing. Each beat quotes the script and can be approved, edited, dismissed, or left alone.

## When the script and a fact disagree

An approved fact remembers what the script said when it was approved. If the script now says something else, or no longer contains it, the fact is marked and the creator chooses: keep the fact, update the fact, retire it, or preview a change to the script. The fact itself does not move.

## Changing the script from a suggestion

A proposed change stores the exact text it would replace. The creator sees the difference and applies it. Applying makes a revision before and after, fails if the passage has changed since, and can be undone while that passage is untouched. No code path edits the script without that call.

## AI reading (optional)

- Off unless the deployment has `ANTHROPIC_API_KEY`, the creator has given consent for the project, and the creator presses the button. Each run records what was sent, to which model, and what came back.
- It gets the selected scenes plus a bounded, source-linked selection of story memory, not the whole project.
- Answers must quote the scene exactly. Anything without a matching quote is dropped and counted. What remains becomes claims marked as AI, for the same review as everything else.
- Results are tied to the scene text they were read from, so they vanish when that scene changes.

## Compatibility

Additive only: new tables, new optional fields, and widened choices on `candidates` and `canonEvents`. Existing rows remain valid and need no migration. `decideCandidate`, `/develop`, snapshots, and compilation keep their contracts. Pull requests #20, #21, and #22 are not modified.

## Known limits

- One document can hold about 900 KB of text.
- Rules find what is stated plainly. They do not understand subtext, and they say so.
- Live co-writing is out of scope. Two devices are handled by merging.
