# Glossary

Plain meanings for the words GreenLit uses, and the label proposed for each in the app.

"Proposed label" is a recommendation for the owner. The app still shows the current words. Changing a label never requires renaming code, tables, or saved data.

## Words a creator sees

| Current word | What it means | Proposed label | Name in code |
|---|---|---|---|
| Fragment | Something you wrote down, kept exactly as written | Idea | `fragments` |
| Interpret | Look for characters, places, themes, and rules in an idea | Get suggestions | `runInterpretation` |
| Proposal, Candidate | A possible story fact, waiting for your decision | Suggestion | `candidates` |
| Canon | The story facts you have approved | Canon, with "approved story facts" beside its first use | `projectObjects` |
| Extracted, inferred, generated | Quoted from your idea, guessed from it, or written by the system | From your words, Our guess, Written for you | `origin` |
| Confidence 60% | How sure the word rules are; not how true it is | Likely, Possible, Unsure | `confidence` |
| Defer | Decide later | Decide later | `deferred` |
| Snapshot | A locked copy of canon at one moment | Locked version | `canonSnapshots` |
| Compile | Build a document from a locked version | Create document | `compileSnapshot` |
| Compilation Chamber, Compilation | Where documents are built | Documents | route `/compile` |
| Profile | The kind of document, such as a pitch or a character bible | Document type | `profileKey` |
| Artifact, package | The finished document | Document | `compiledDocuments` |
| Quality gate | A check before a document can be shared | Readiness check | `qualityGateRuns` |
| Gate blocked | A check failed, so the document cannot be approved | Not ready, followed by the reason | `qualityGateStatus` |
| Provenance | Which approved facts a passage came from | Sources | `sectionSources` |
| Inference | Linking text the system wrote, not a fact you approved | Written by GreenLit | `inference` |
| Protected edit | Your rewording, kept when the document is rebuilt | Your edit | `userOverride` |
| Delivery Room | A private space for sharing one frozen version | Delivery Room, explained at first use | `deliveryRooms` |
| World-rule, story-beat | Kinds of story fact | World rule, Story beat | `world-rule`, `story-beat` |

Snapshot numbers, record ids, `Persisted authoritative compilation`, and raw server errors should not appear in the app at all.

## Words for contributors only

| Word | Meaning |
|---|---|
| Fixture | The built-in sample project, *The Salt Keepers* (`src/data/fixture.ts`). Call it "sample project" in the app |
| Interpreter | The replaceable component that turns an idea into suggestions. Today it is fixed word rules |
| Kernel | A name for groups of responsibilities. There is no kernel module |
| Truth status | Where a fact stands. The Develop flow only writes `canonical` |
| Canon event | The permanent record of one decision |
| Rehydrate | Load saved work after a refresh. Use "Loading your project" in the app |
| Owner, creator | The same person. "Owner" is used for permissions |

## Product name

Four spellings are in use: GreenLit (repository and sign-in screen), GreenlightOS (sidebar, browser title, exported files), GreenLight OS (most documents), and Greenlight OS (`AGENTS.md`). The owner needs to choose one. **GreenLit** is suggested, because users meet it first and it matches the repository.
