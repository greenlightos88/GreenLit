# Known limitations

What does not work yet, checked on December 25, 2026. Severity, effort, and order of work are in the [audit](./AUDIT-2026-12-25.md).

## Developing a project

- **Approval is final.** You cannot edit, remove, or replace something once approved, in the app or through the server.
- **Deferred suggestions disappear from the screen.** They are saved, but nothing shows them again.
- **Only the first approved premise is used.** Later premises are saved and ignored when compiling.
- **Repeat ideas create duplicates.** Mentioning "lighthouse" twice proposes it twice.
- **Suggestions are word matching, not AI.** A fixed list of about 100 English words finds roles, places, and themes. The rules never propose relationships, story beats, or production notes.
- **The Pitch Document cannot pass its readiness check,** because it requires story beats. No screen offers another document type, an override, or approval.
- **Format, genre, and tone always show as missing.** There is nowhere to enter them.
- **Error messages show technical detail** instead of what went wrong and what to do.

## Sample screens

- Home, Projects, Screenplay, Compilation, Delivery Rooms, and Settings do not use your projects or save changes. The Assistant's readiness answers and exports also use the sample project.
- Delivery Rooms have no recipient sign-in, working links, expiry, watermarks, or access log. A server function can create a room record, but no one outside can open it.

## Documents and exports

- **PDF export fails on text outside Western European characters,** including many Yorùbá and Igbo letters and all Chinese, Japanese, and Korean text. DOCX, HTML, and Markdown are unaffected.
- PDF has no tags for screen readers, bookmarks, or linked contents, and a paragraph longer than one page runs off the page.
- DOCX has no automatic table of contents, revision tracking, or templates.
- FDX is tested for structure but has never been opened in Final Draft, so it is labelled "FDX interchange".
- Screenplays have no page-accurate layout, locked pages, or colored revisions.
- Production breakdowns are prompts for a human to check, not a substitute for an assistant director, safety officer, lawyer, or cultural consultant.

## Accessibility

- Contrast is below WCAG AA on every screen, and much of the text is 7 to 9 pixels.
- Dialogs do not keep keyboard focus and do not close with Escape.
- Develop has no main landmark, and every page has the same browser title.

## Data and scale

- A snapshot is one database record holding every approved object. Convex limits a record to 1 MB, so a large project will eventually fail to snapshot.
- Lists load every row, with no paging.
- Twelve of 38 tables have no code that reads or writes them.
- Section identifiers change from one compile to the next, so a saved edit could not be matched to its section later.

## Operations

- No host is defined for the frontend, and there is no error monitoring, backup, or restore procedure.
- No automated test signs in and uses the app in a browser.
- CI cannot detect that `convex/_generated` is out of date; regenerate it with `bunx convex dev`.
