# Documentation map

Start here to find the right document and to know which one to trust.

## Which document wins

The two files that set the rules disagree about this. `AGENTS.md` says it wins every conflict; `CLAUDE.md` gives an order that leaves `AGENTS.md` out. Until the owner decides, use this order, which fits both:

1. The owner's explicit current instruction.
2. Product law: [CONSTITUTION](../CONSTITUTION.md), then [CANON](../CANON.md), [KERNEL](../KERNEL.md), [COMPILER](../COMPILER.md), [INTELLIGENCE](../INTELLIGENCE.md).
3. Accepted decisions: [ADR-0002](./architecture/ADR-0002-IDENTITY-AND-AUTHORIZATION.md).
4. [AGENTS.md](../AGENTS.md) for how contributors and coding agents work.
5. [CURRENT_MILESTONE](./governance/CURRENT_MILESTONE.md) for what to work on now.

For what the software **does today**, the code and tests win over every document.

## By reader

| You want to | Read |
|---|---|
| Use the app | [User guide](./USER_GUIDE.md), [Glossary](./GLOSSARY.md) |
| Run it on your machine | [README quick start](../README.md#quick-start), [Clerk and Convex setup](./CLERK_CONVEX_SETUP.md) |
| Understand the code | [Architecture](./ARCHITECTURE.md), [ADR-0002](./architecture/ADR-0002-IDENTITY-AND-AUTHORIZATION.md) |
| Know what is broken or missing | [Known limitations](./KNOWN_LIMITATIONS.md), [December 2026 audit](./AUDIT-2026-12-25.md) |
| Know what comes next | [Current milestone](./governance/CURRENT_MILESTONE.md), [Roadmap](../ROADMAP.md) |
| Release a version | [Release workflow](./release/RELEASE_CANDIDATE_WORKFLOW.md), [Acceptance checklist](./release/RUNTIME_ACCEPTANCE_CHECKLIST.md) |
| Contribute, as a person or an agent | [AGENTS.md](../AGENTS.md), [CLAUDE.md](../CLAUDE.md), [Playbook](./governance/ENGINEERING_PLAYBOOK.md) |

## Every document

| Document | Status |
|---|---|
| `README.md`, `docs/README.md`, `docs/USER_GUIDE.md`, `docs/GLOSSARY.md` | Current |
| `docs/ARCHITECTURE.md` | Current; separates "what runs today" from the design |
| `docs/KNOWN_LIMITATIONS.md`, `docs/governance/PROJECT_STATUS.md` | Current; update with every merge that changes behavior |
| `docs/CLERK_CONVEX_SETUP.md`, `docs/release/*` | Current |
| `CONSTITUTION.md`, `CANON.md`, `KERNEL.md`, `COMPILER.md`, `INTELLIGENCE.md`, `UX_PRINCIPLES.md` | Product law; partly not built |
| `VISION.md`, `ROADMAP.md` | Direction, not a description of the app |
| `AGENTS.md` | Contributor rules plus long-range product vision |
| `CLAUDE.md`, `docs/governance/CLAUDE_OPERATING_CONTRACT.md`, `docs/governance/ENGINEERING_PLAYBOOK.md`, `.greenlight/*`, `.claude/agents/*` | Instructions for coding agents |
| `docs/architecture/ADR-0002-*` | Accepted decision. Its context section describes the code before it was implemented |
| `docs/MASTER_SYSTEM_BLUEPRINT.md`, `docs/architecture/CONTEXT_ASSEMBLY_SPEC.md`, `docs/architecture/EXECUTION_KERNEL_SPEC.md` | Target design, not built |
| `docs/IMPLEMENTATION_MILESTONE_1.md` | Built; open gaps in Known limitations |
| `docs/architecture/REPOSITORY-DISCOVERY.md`, `docs/architecture/IMPLEMENTATION-PLAN-VERTICAL-SLICE.md`, `docs/architecture/MILESTONE-*.md` | Historical; kept for the record |

There is no ADR-0001. ADR-0002 treats `docs/ARCHITECTURE.md` as its stand-in.

`CLAUDE.MD` was removed because it was an exact copy of `AGENTS.md`. Its name differs from `CLAUDE.md` only by letter case, so on macOS and Windows one file replaced the other.
