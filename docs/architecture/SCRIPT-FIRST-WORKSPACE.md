# Script-first workspace

**Status:** approved direction (creator chose Page layout and Studio theme, 2026-12-25). Built on `bong/script-first-workspace`.

A creator opens a project and writes. Everything else on the page is read from the saved script, and nothing becomes story truth until the creator decides it.

## Three kinds of truth, never mixed

| | What it is | Where it lives | Who changes it |
|---|---|---|---|
| **The script** | The creator's words | `writingDocuments`, `writingLive`, `writingEdits`, `writingRevisions`, `writingParts` (`writingHeads` only for rows made earlier) | The creator only |
| **What the script says** | Claims read from one saved revision, each with a scene, a text span, and a quote | `sceneReadings` (cache per scene text); the story view is assembled from it on each query | Recomputed; never edited |
| **What the creator decided** | Approved facts and every decision about them | `candidates`, `canonEvents`, `projectObjects`, `projectObjectVersions` | Explicit creator action only |

This extends the existing law in `CANON.md` (Fragment → Candidate → decision → Canon → Snapshot → Compile). It does not add a second path to Canon:

- A **claim** is not a Candidate yet. When the creator decides on it, one mutation saves the scene as a Fragment, creates the Candidate with its evidence, and records the decision. Undecided claims therefore cannot go stale in a queue: they are always the latest reading.
- Decisions on claims go through `decideClaims`, and `reopenClaim` brings one back. `authorFact` adds a fact that is not in the script.
- Approved facts are changed only by `reviseFact`, `adoptScript`, `retireFact`, and `restoreFact`. `keepFact` records that a difference is intended. Each needs the version the creator was looking at, stores a new immutable version, and writes a `canonEvents` row.
- Snapshots and compiled documents are unchanged and stay frozen.

## Saving

1. Every change is journalled on the device within a second. It goes to the server 5 seconds after a pause, every 20 seconds while writing goes on, and at once when the page is left. Only the changed passages are sent, with the version they were based on. The server keeps them beside the latest revision and folds them into the next one.
2. The server accepts a save only if that version is still the latest. It never overwrites.
3. If someone else saved first, the two are merged line by line against their common base. If both changed the same lines, nothing is saved until the creator picks, and the copy not chosen is kept as a revision.
4. Repeating a save (lost reply, reconnect) resends exactly the same change, and the server recognises its save id.
5. A **revision** is an immutable list of scene texts. Each text is stored once, and a list is stored as its difference from an earlier one. One is made before each reading, on request, and before any restore or applied change. Automatic revisions less than 10 minutes apart are thinned to one; named revisions and any that a decision points to are kept.

## Reading the script

Runs on the server 2 minutes after writing pauses, at most 10 minutes after it began, and at once when the creator opens the project or the scene notes. One scheduled job per document.

- The script is split at scene headings. Each scene keeps its id across edits, moves, and renames (exact text, then heading, then similarity).
- Only the touched scenes and their neighbours are loaded and split again, and only scenes whose text changed are read again. Readings are keyed by scene text and reader version.
- A short speaking name (`FOLÁKẸ́`) joins the one person introduced in full (`FOLÁKẸ́ ADÉYẸMÍ`). If it could be two people, it is left alone. Decisions made under the short name still apply.
- Rules, not AI: speakers, introductions such as `MARROW (60s, wool coat)`, scene headings, times of day, stated family relations, the creator's own `= synopsis` lines, and tagged notes such as `[[Theme: memory]]`.
- **Beats are derived from scenes as they are written.** There is no beat step before writing. Each beat quotes the script and can be approved, edited, dismissed, or left alone.

## When the script and a fact disagree

An approved fact remembers what the script said when it was approved. If the script now says something else, or no longer contains it, the fact is marked and the creator chooses: keep the fact, update the fact, retire it, or preview a change to the script. The fact itself does not move. Keeping a fact covers that pair of values only: if either side changes later, the creator is asked again.

## Changing the script from a suggestion

A proposed change (`proposeChange`, `decideChange`) stores the exact text it would replace. The creator sees the difference and applies it. Applying makes a revision before and after, fails if the passage has changed since, and can be undone while that passage is untouched. No code path edits the script without that call.

## AI reading (optional)

- Everything above works without it. Services, keys, limits, and costs: [AI-PROVIDERS-AND-COSTS.md](./AI-PROVIDERS-AND-COSTS.md).
- Off until the creator chooses a service or a model on their own computer, and allows it for that project. It then reads when they press the button, or after pauses if they also turn that on. Each run records which scenes were sent, to which model, what it used, and how many suggestions came back. It does not record the text.
- It gets the selected scenes plus a bounded, source-linked selection of story memory, not the whole project.
- Answers must quote the scene exactly. Anything without a matching quote is dropped and counted. What remains becomes claims marked as AI, for the same review as everything else.
- Results are tied to the scene text they were read from, so they vanish when that scene changes.

## Compatibility

Additive only: new tables, new optional fields, and widened choices on `candidates` and `canonEvents`. Existing rows remain valid and need no migration. `decideCandidate`, `/develop`, snapshots, and compilation keep their contracts. Pull requests #20, #21, and #22 are not modified.

## Known limits

- One document can hold about 900 KB of text.
- Rules find what is stated plainly. They do not understand subtext, and they say so.
- Live co-writing is out of scope. Two devices are handled by merging.
