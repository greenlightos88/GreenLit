# GreenLight OS

**From Spark to Screen.**

GreenLight is a Creative Intelligence Operating System that transforms raw creative intent into creator-owned, production-ready intellectual property. It gives a creator the adaptive capabilities of a writing room, development team, production office, packaging team, and delivery system while preserving the creator as the sole author of project truth.

GreenLight begins with Fragments, interprets them into evidence-linked Candidates, requires creator approval before anything becomes Canon, and compiles immutable Canon snapshots into professional artifacts.

**Where it stands:** start by writing a screenplay or notes. GreenLit reads the script, suggests people, places, ties, and beats with the line each came from, and you approve what is true. Approved facts make a pitch. Reading by an AI model is optional and uses your own key or a model on your own computer. The older screens are under *Earlier screens* in Settings.

## Find your way

- Using the app: [User guide](./docs/USER_GUIDE.md) and [Glossary](./docs/GLOSSARY.md)
- Which document wins, and what is current: [Documentation map](./docs/README.md)
- Current state and problems: [Project status](./docs/governance/PROJECT_STATUS.md), [December 2026 audit](./docs/AUDIT-2026-12-25.md)

## Governing documents

- [Constitution](./CONSTITUTION.md)
- [Vision](./VISION.md)
- [Architecture](./docs/ARCHITECTURE.md)
- [Kernel](./KERNEL.md)
- [Intelligence](./INTELLIGENCE.md)
- [Canon](./CANON.md)
- [Compiler](./COMPILER.md)
- [UX Principles](./UX_PRINCIPLES.md)
- [Roadmap](./ROADMAP.md)
- [Known limitations](./docs/KNOWN_LIMITATIONS.md)

## Quick start

You need Bun (the version in `.bun-version`), a current browser, and a free Clerk application. A Convex account is optional.

1. `bun install --frozen-lockfile`
2. Create a Clerk application and turn on its Convex integration ([setup guide](docs/CLERK_CONVEX_SETUP.md)).
3. `bunx convex dev` starts a development backend and writes its address to `.env.local`. To keep everything on your computer, with no Convex account, set `CONVEX_AGENT_MODE=anonymous` for this command and the ones in steps 4 and 6. It reports that `CLERK_JWT_ISSUER_DOMAIN` is missing; leave it running.
4. In a second terminal: `bunx convex env set CLERK_JWT_ISSUER_DOMAIN https://your-app.clerk.accounts.dev`. The first terminal should then say *Convex functions ready*.
5. Add `VITE_CLERK_PUBLISHABLE_KEY=pk_test_...` to `.env.local`.
6. Optional, so writers can save their own AI keys: set `KEY_VAULT_KEYS` as [.env.example](.env.example) shows.
7. `bun run dev`, then open the printed address and sign in.

If a frontend setting is missing, the app shows which one instead of a blank page.

Run every local verification step:

```bash
bun run check
bun run audit
```

On Windows systems that block PowerShell command shims, invoke `bun.cmd` with the same arguments.

## Convex setup

The schema and transactional compiler/delivery functions live in `convex/`. Connect a development deployment with Bun:

```bash
bunx convex dev
```

For production:

```bash
bun run build
bunx convex deploy
```

Never commit `.env.local` or a deployment credential. Authentication (Clerk) and
authorization (Convex) are wired: the app requires sign-in, and project access is
owner-scoped server-side. See [`docs/CLERK_CONVEX_SETUP.md`](docs/CLERK_CONVEX_SETUP.md).

`convex deploy` publishes the backend only. The repository does not yet define
where the built frontend (`dist/`) is hosted.

## Product workspaces

These use your saved work:

- `/` — your projects, and where writing starts
- `/p/<project>` — the project: facts, story, suggestions to review, and the pitch
- `/p/<project>/write/<document>` — the writer
- `/settings` — appearance, writing, AI, connected apps, and account
- `/develop` — the earlier idea-to-document screen

These earlier screens show sample data and save nothing: `/overview`, `/projects`, `/screenplay`, `/compile`, `/delivery`, `/settings-sample`.

On the earlier screens:

Navigation collapses to a compact rail, becomes an off-canvas drawer on smaller screens, and each dense workspace independently hides secondary rails. The visual system uses restrained warm neutrals, a single bronze accent, professional editorial typography, visible focus states, and reduced-motion support. Text size and contrast do not yet meet WCAG AA; see the audit.

## Corner assistant

A floating assistant in the lower-right corner operates the interface by typed or spoken command: navigation, compilation profiles, audience and confidentiality, screenplay modes, exports, panel toggles, and live readiness summaries computed from the real quality gates. Voice input and spoken replies use the Web Speech API when the browser provides it; the text path always works. Replies come from a deterministic command interpreter (`src/assistant/commands.ts`) — honestly labeled in the panel, with no fabricated model responses. The assistant never touches canon; canonical changes always pass through the review workflow. A model-backed conversational layer is a documented next step behind the same action interface.

## What the code and tests prove

These hold in the compiler and its tests. Most are not yet reachable for your own project in the app.

- A canonical snapshot compiles into story, character, relationship, world, lore, production, department, pitch, and Studio Review profiles.
- Every factual block retains field-level source references and truth status.
- Generated connective prose is labeled as inference and never silently becomes canon.
- Section edits become protected document overrides; the generated version remains restorable.
- Character corrections propagate staleness only into dependent draft sections.
- Delivered packages are deep-frozen historical versions.
- Screenplay compilation supports Preserve, Editorial, Development, Production Draft, and Submission modes.
- Fountain and FDX-interchange serializers derive from typed screenplay elements.
- PDF, DOCX, Markdown, HTML, JSON, plain-text, Fountain, and FDX adapters are present.
- Scene breakdown extracts cast, locations, props, water, weather, night work, crowd, effects, safety, language, and cultural-consultation signals for human confirmation.
- Ten explicit quality gates govern readiness. Overrides exist in the domain code but cannot be saved yet.
- Review notes are validated, classified, and held for an explicit authorship decision.

## Dependencies

`package.json` pins exact versions and `bun.lock` is the only lockfile. The `ws` override replaces a vulnerable version pinned by `convex`; remove it once `convex` is 1.52.0 or newer.

Vite 8 uses its native Rolldown build pipeline. `vite.config.ts` keeps `build.rolldownOptions` empty until bundle measurements justify project-specific tuning. React Compiler is enabled through the Vite 8/plugin-react 6 Rolldown preset; the R3F frame loop is explicitly kept imperative.

## Repository map

```text
convex/schema.ts                     Persistent compiler and delivery model
convex/compilerPersistence.ts       Atomic compilation and delivery writes
convex/domain/graph/                 Canon snapshots, provenance, structural diffs
convex/domain/screenplay/            Typed script compiler, validation, Fountain, FDX
convex/domain/compiler/              Profiles, composition, gates, impact, breakdowns
convex/domain/delivery/              Frozen delivery packages and review-note decisions
src/app/AppShell.tsx                Responsive SaaS navigation and command surface
src/assistant/                       Corner assistant: interpreter, voice I/O, panel
src/components/OrbMenu.tsx          WebGPU/WebGL interactive project orbit
src/workspace/                      Home, project, and settings screens
src/writing/                        The writer, saving, and exports
src/pages/DevelopPage.tsx           The earlier idea-to-document workflow
src/pages/                          Sample overview, project, screenplay, delivery, settings
src/App.tsx                         Compilation Chamber vertical workflow
src/export/                          PDF, DOCX, text, HTML, JSON download adapters
tests/                               Compiler, screenplay, delivery, and export fixtures
```

See [Architecture](./docs/ARCHITECTURE.md) for invariants and data flow, and [Known limitations](./docs/KNOWN_LIMITATIONS.md) for the honest boundary of this milestone.

## Dependency policy

Use Bun only. Check available updates with `bun outdated`, inspect release notes and migrations, then update deliberately with `bun update` and `bun run check`. Run `bun audit` after every dependency change. Do not replace exact production versions with an unbounded `latest` tag.
