import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

const truthStatus = v.union(
  v.literal("canonical"),
  v.literal("creative-direction"),
  v.literal("approved-interpretation"),
  v.literal("production-recommendation"),
  v.literal("speculative"),
  v.literal("unresolved"),
  v.literal("archived-alternative"),
);

const approvalStatus = v.union(
  v.literal("draft"),
  v.literal("awaiting-approval"),
  v.literal("approved"),
  v.literal("delivered"),
);

const staleStatus = v.union(
  v.literal("current"),
  v.literal("potentially-stale"),
  v.literal("stale"),
  v.literal("conflicted"),
  v.literal("missing-required"),
  v.literal("awaiting-approval"),
);

const jobStatus = v.union(
  v.literal("queued"),
  v.literal("running"),
  v.literal("succeeded"),
  v.literal("failed"),
  v.literal("cancelled"),
);

export default defineSchema({
  // Authenticated human identity, keyed by the stable Clerk subject (JWT `sub`).
  // Identity is established by Clerk; authorization is enforced by Convex
  // functions (ADR-0002). External delivery recipients and AI/service agents
  // are NOT users and never appear here.
  users: defineTable({
    subject: v.string(),
    email: v.optional(v.string()),
    displayName: v.optional(v.string()),
    createdAt: v.number(),
  }).index("by_subject", ["subject"]),

  projects: defineTable({
    title: v.string(),
    format: v.optional(v.string()),
    genre: v.optional(v.string()),
    developmentStatus: v.optional(v.string()),
    currentVersion: v.number(),
    // Owner is optional at the column level so pre-ownership rows stay valid;
    // ownership is enforced in code and an ownerless row is access-denied
    // (ADR-0002 §10.4). A future membership table replaces the ownership check,
    // not this column.
    ownerUserId: v.optional(v.id("users")),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_updated", ["updatedAt"])
    .index("by_owner", ["ownerUserId", "updatedAt"]),

  projectObjects: defineTable({
    projectId: v.id("projects"),
    objectKey: v.string(),
    kind: v.string(),
    name: v.string(),
    version: v.number(),
    truthStatus,
    origin: v.union(
      v.literal("user"),
      v.literal("generated"),
      v.literal("source-quotation"),
    ),
    data: v.any(),
    sourceObjectKeys: v.array(v.string()),
    confidential: v.optional(v.boolean()),
    sequelMaterial: v.optional(v.boolean()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_project", ["projectId"])
    .index("by_project_kind", ["projectId", "kind"])
    .index("by_project_key", ["projectId", "objectKey"]),

  canonSnapshots: defineTable({
    projectId: v.id("projects"),
    projectVersion: v.number(),
    label: v.optional(v.string()),
    meta: v.any(),
    objects: v.array(v.any()),
    createdAt: v.number(),
  }).index("by_project", ["projectId", "createdAt"]),

  documentProfiles: defineTable({
    profileKey: v.string(),
    title: v.string(),
    kind: v.string(),
    intendedAudience: v.string(),
    sectionDefinitions: v.array(v.any()),
    inclusionRules: v.optional(v.any()),
    exclusionRules: v.optional(v.any()),
    defaultConfidentiality: v.string(),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_key", ["profileKey"]),

  compiledDocuments: defineTable({
    sourceProject: v.id("projects"),
    projectVersion: v.number(),
    canonSnapshot: v.id("canonSnapshots"),
    intendedAudience: v.string(),
    compilationProfile: v.string(),
    compilerVersion: v.string(),
    sourceObjects: v.array(v.string()),
    title: v.string(),
    confidentiality: v.string(),
    qualityGateStatus: v.string(),
    approvalStatus,
    // Approver identity is persisted (ADR-0002 §10): approval is the slice's
    // authority-bearing act, so who approved and when are durable, not dropped.
    approvedByUserId: v.optional(v.id("users")),
    approvedAt: v.optional(v.number()),
    exportStatus: v.string(),
    deliveryStatus: v.string(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_project", ["sourceProject", "createdAt"])
    .index("by_snapshot", ["canonSnapshot"]),

  compiledDocumentSections: defineTable({
    documentId: v.id("compiledDocuments"),
    sectionKey: v.string(),
    sectionType: v.string(),
    title: v.string(),
    order: v.number(),
    structuredData: v.optional(v.any()),
    generatedProse: v.array(v.any()),
    validationStatus: v.string(),
    staleStatus,
    lastCompiledAt: v.number(),
  })
    .index("by_document", ["documentId", "order"])
    .index("by_document_key", ["documentId", "sectionKey"]),

  sectionSources: defineTable({
    sectionId: v.id("compiledDocumentSections"),
    sourceObjectKey: v.string(),
    sourceVersion: v.number(),
    sourceField: v.optional(v.string()),
    origin: v.string(),
    inference: v.boolean(),
  })
    .index("by_section", ["sectionId"])
    .index("by_source", ["sourceObjectKey"]),

  sectionOverrides: defineTable({
    sectionId: v.id("compiledDocumentSections"),
    scope: v.union(
      v.literal("project"),
      v.literal("document"),
      v.literal("formatting"),
    ),
    content: v.any(),
    lockedWording: v.boolean(),
    lockedFacts: v.boolean(),
    note: v.optional(v.string()),
    createdBy: v.string(),
    createdAt: v.number(),
  }).index("by_section", ["sectionId", "createdAt"]),

  compilationRuns: defineTable({
    projectId: v.id("projects"),
    snapshotId: v.id("canonSnapshots"),
    documentId: v.optional(v.id("compiledDocuments")),
    profileKey: v.string(),
    compilerVersion: v.string(),
    status: jobStatus,
    requestedBy: v.string(),
    startedAt: v.number(),
    completedAt: v.optional(v.number()),
  }).index("by_project", ["projectId", "startedAt"]),

  compilationEvents: defineTable({
    runId: v.id("compilationRuns"),
    type: v.string(),
    message: v.string(),
    data: v.optional(v.any()),
    createdAt: v.number(),
  }).index("by_run", ["runId", "createdAt"]),

  compilationWarnings: defineTable({
    runId: v.id("compilationRuns"),
    documentId: v.optional(v.id("compiledDocuments")),
    sectionKey: v.optional(v.string()),
    code: v.string(),
    severity: v.string(),
    issue: v.string(),
    consequence: v.string(),
    proposedFix: v.optional(v.string()),
    affectedDocuments: v.array(v.string()),
    approvalRequired: v.boolean(),
    resolvedAt: v.optional(v.number()),
  }).index("by_run", ["runId"]),

  qualityGateRuns: defineTable({
    documentId: v.id("compiledDocuments"),
    status: v.string(),
    overrides: v.array(v.any()),
    ranAt: v.number(),
  }).index("by_document", ["documentId", "ranAt"]),

  qualityGateResults: defineTable({
    gateRunId: v.id("qualityGateRuns"),
    gate: v.string(),
    status: v.string(),
    findings: v.array(v.string()),
  }).index("by_run", ["gateRunId"]),

  exportJobs: defineTable({
    documentId: v.id("compiledDocuments"),
    format: v.string(),
    status: jobStatus,
    options: v.optional(v.any()),
    requestedAt: v.number(),
    completedAt: v.optional(v.number()),
    error: v.optional(v.string()),
  }).index("by_document", ["documentId", "requestedAt"]),

  exportedFiles: defineTable({
    exportJobId: v.id("exportJobs"),
    storageId: v.optional(v.id("_storage")),
    filename: v.string(),
    mediaType: v.string(),
    byteLength: v.number(),
    checksum: v.optional(v.string()),
    createdAt: v.number(),
  }).index("by_job", ["exportJobId"]),

  documentTemplates: defineTable({
    templateKey: v.string(),
    name: v.string(),
    profileKey: v.string(),
    brandTreatment: v.any(),
    layoutRules: v.any(),
    version: v.number(),
    createdAt: v.number(),
  }).index("by_key", ["templateKey", "version"]),

  documentVersions: defineTable({
    documentId: v.id("compiledDocuments"),
    version: v.number(),
    snapshotId: v.id("canonSnapshots"),
    frozenDocument: v.any(),
    label: v.string(),
    delivered: v.boolean(),
    createdAt: v.number(),
  }).index("by_document", ["documentId", "version"]),

  documentDependencies: defineTable({
    documentId: v.id("compiledDocuments"),
    sectionId: v.optional(v.id("compiledDocumentSections")),
    sourceObjectKey: v.string(),
    sourceVersion: v.number(),
    dependencyType: v.string(),
  })
    .index("by_document", ["documentId"])
    .index("by_source", ["sourceObjectKey"]),

  deliveryRooms: defineTable({
    projectId: v.id("projects"),
    name: v.string(),
    visibleVersion: v.number(),
    accessLevel: v.string(),
    expiresAt: v.optional(v.number()),
    downloadPermission: v.boolean(),
    watermark: v.optional(v.string()),
    commentPermission: v.boolean(),
    confidentialityNotice: v.optional(v.string()),
    createdAt: v.number(),
  }).index("by_project", ["projectId", "createdAt"]),

  deliveryRoomRecipients: defineTable({
    roomId: v.id("deliveryRooms"),
    name: v.string(),
    email: v.optional(v.string()),
    accessLevel: v.string(),
    revokedAt: v.optional(v.number()),
  }).index("by_room", ["roomId"]),

  deliveryRoomDocuments: defineTable({
    roomId: v.id("deliveryRooms"),
    documentVersionId: v.id("documentVersions"),
    order: v.number(),
  }).index("by_room", ["roomId", "order"]),

  deliveryAccessEvents: defineTable({
    roomId: v.id("deliveryRooms"),
    recipientId: v.optional(v.id("deliveryRoomRecipients")),
    action: v.string(),
    userAgent: v.optional(v.string()),
    occurredAt: v.number(),
  }).index("by_room", ["roomId", "occurredAt"]),

  reviewNotes: defineTable({
    roomId: v.optional(v.id("deliveryRooms")),
    author: v.string(),
    source: v.string(),
    documentVersionId: v.id("documentVersions"),
    page: v.optional(v.number()),
    scene: v.optional(v.string()),
    section: v.optional(v.string()),
    quotedTargetText: v.optional(v.string()),
    note: v.string(),
    category: v.string(),
    severity: v.string(),
    requestedChange: v.optional(v.string()),
    inferredIntent: v.optional(v.string()),
    acceptanceStatus: v.string(),
    response: v.optional(v.string()),
    createdAt: v.number(),
  }).index("by_document_version", ["documentVersionId", "createdAt"]),

  reviewNoteTargets: defineTable({
    reviewNoteId: v.id("reviewNotes"),
    objectKey: v.string(),
    field: v.optional(v.string()),
  }).index("by_note", ["reviewNoteId"]),

  reviewDecisions: defineTable({
    reviewNoteId: v.id("reviewNotes"),
    action: v.string(),
    response: v.optional(v.string()),
    resultingDecisionKey: v.optional(v.string()),
    resultingArtifactVersion: v.optional(v.string()),
    decidedBy: v.string(),
    decidedAt: v.number(),
  }).index("by_note", ["reviewNoteId", "decidedAt"]),

  departmentPackets: defineTable({
    projectId: v.id("projects"),
    documentId: v.id("compiledDocuments"),
    department: v.string(),
    status: approvalStatus,
    createdAt: v.number(),
  }).index("by_project_department", ["projectId", "department"]),

  screenplayDrafts: defineTable({
    projectId: v.id("projects"),
    snapshotId: v.id("canonSnapshots"),
    form: v.string(),
    mode: v.string(),
    titlePage: v.any(),
    revisionMetadata: v.any(),
    status: approvalStatus,
    version: v.number(),
    createdAt: v.number(),
  }).index("by_project", ["projectId", "version"]),

  screenplayScenes: defineTable({
    draftId: v.id("screenplayDrafts"),
    sceneObjectKey: v.optional(v.string()),
    sceneNumber: v.optional(v.string()),
    order: v.number(),
    heading: v.any(),
    locked: v.boolean(),
  }).index("by_draft", ["draftId", "order"]),

  screenplayElements: defineTable({
    sceneId: v.id("screenplayScenes"),
    order: v.number(),
    elementType: v.string(),
    text: v.string(),
    metadata: v.optional(v.any()),
    origin: v.string(),
  }).index("by_scene", ["sceneId", "order"]),

  sceneBreakdowns: defineTable({
    screenplaySceneId: v.id("screenplayScenes"),
    narrativePurpose: v.optional(v.string()),
    emotionalPurpose: v.optional(v.string()),
    complexity: v.string(),
    confirmedByProduction: v.boolean(),
    createdAt: v.number(),
  }).index("by_scene", ["screenplaySceneId"]),

  continuityRecords: defineTable({
    projectId: v.id("projects"),
    sceneObjectKey: v.string(),
    category: v.string(),
    subjectObjectKey: v.optional(v.string()),
    state: v.any(),
    status: v.string(),
    createdAt: v.number(),
  }).index("by_project_scene", ["projectId", "sceneObjectKey"]),

  productionRequirements: defineTable({
    projectId: v.id("projects"),
    sceneObjectKey: v.string(),
    category: v.string(),
    department: v.string(),
    evidence: v.string(),
    narrativePurpose: v.optional(v.string()),
    emotionalPurpose: v.optional(v.string()),
    projectLawKeys: v.array(v.string()),
    continuityRequirements: v.array(v.string()),
    unresolvedQuestions: v.array(v.string()),
    confidence: v.string(),
    confirmed: v.boolean(),
    createdAt: v.number(),
  }).index("by_project_scene", ["projectId", "sceneObjectKey"]),

  productionRisks: defineTable({
    projectId: v.id("projects"),
    sceneObjectKey: v.optional(v.string()),
    category: v.string(),
    description: v.string(),
    severity: v.string(),
    estimate: v.boolean(),
    mitigation: v.optional(v.string()),
    status: v.string(),
    createdAt: v.number(),
  }).index("by_project", ["projectId", "severity"]),

  // --- Idea-to-Canon vertical slice (Implementation Milestone 1) -----------
  // Fragment: preserved source material (CANON.md). Exact source text is never
  // rewritten by interpretation; every fragment is attributable and immutable
  // (no update path; sourceVersion fixes the captured version).
  fragments: defineTable({
    projectId: v.id("projects"),
    text: v.string(),
    sourceType: v.string(),
    createdByUserId: v.id("users"),
    provenance: v.optional(v.any()),
    sourceVersion: v.number(),
    createdAt: v.number(),
  }).index("by_project", ["projectId", "createdAt"]),

  // A record of one interpreter run over a fragment (attributable, auditable).
  interpretationRuns: defineTable({
    projectId: v.id("projects"),
    fragmentId: v.id("fragments"),
    interpreterId: v.string(),
    interpreterVersion: v.string(),
    requestedByUserId: v.id("users"),
    candidateCount: v.number(),
    createdAt: v.number(),
  }).index("by_fragment", ["fragmentId", "createdAt"]),

  // Candidate: interpreter output awaiting creator review. NEVER Canon. Every
  // candidate exposes origin, evidence, explanation, confidence, uncertainty.
  candidates: defineTable({
    projectId: v.id("projects"),
    runId: v.id("interpretationRuns"),
    fragmentId: v.id("fragments"),
    candidateType: v.string(),
    proposedObject: v.any(),
    explanation: v.string(),
    evidence: v.array(v.any()),
    origin: v.union(
      v.literal("extracted"),
      v.literal("inferred"),
      v.literal("generated"),
    ),
    confidence: v.number(),
    uncertainty: v.array(v.string()),
    // Review lifecycle (CANON.md): decided in Phase 5.
    status: v.union(
      v.literal("proposed"),
      v.literal("approved"),
      v.literal("edited-approved"),
      v.literal("rejected"),
      v.literal("deferred"),
      // A later decision about the same claim replaced this one.
      v.literal("superseded"),
    ),
    // Set when the candidate came from a claim read in the creator's script.
    claimKey: v.optional(v.string()),
    claimSignature: v.optional(v.string()),
    documentId: v.optional(v.id("writingDocuments")),
    documentRevision: v.optional(v.number()),
    reviewedByUserId: v.optional(v.id("users")),
    reviewedAt: v.optional(v.number()),
    canonEventId: v.optional(v.id("canonEvents")),
    createdAt: v.number(),
  })
    .index("by_project", ["projectId", "createdAt"])
    .index("by_run", ["runId"])
    .index("by_project_status", ["projectId", "status"])
    .index("by_project_claim", ["projectId", "claimKey"]),

  // Canon Event: the immutable, attributable record of a creator decision. The
  // first four decide a candidate; the others act on a fact the creator already
  // approved or wrote, and may have no candidate.
  canonEvents: defineTable({
    projectId: v.id("projects"),
    candidateId: v.optional(v.id("candidates")),
    action: v.union(
      v.literal("approve"),
      v.literal("edit-approve"),
      v.literal("reject"),
      v.literal("defer"),
      v.literal("reopen"),
      v.literal("author"),
      v.literal("revise"),
      v.literal("retire"),
      v.literal("restore"),
      v.literal("keep"),
    ),
    // What was decided about, in words, so the history reads without joins.
    title: v.optional(v.string()),
    claimKey: v.optional(v.string()),
    // For "keep": the exact disagreement with the script the creator settled.
    signature: v.optional(v.string()),
    documentId: v.optional(v.id("writingDocuments")),
    documentRevision: v.optional(v.number()),
    decidedByUserId: v.id("users"),
    decidedAt: v.number(),
    note: v.optional(v.string()),
    // For approvals: the canonical projectObjects row created/versioned.
    resultingObjectKey: v.optional(v.string()),
    resultingObjectVersion: v.optional(v.number()),
  })
    .index("by_project", ["projectId", "decidedAt"])
    .index("by_candidate", ["candidateId"]),

  // Append-only copies of every version of a canonical object. projectObjects
  // holds the current one; a revision can therefore never lose the old wording.
  projectObjectVersions: defineTable({
    projectId: v.id("projects"),
    objectKey: v.string(),
    version: v.number(),
    name: v.string(),
    kind: v.string(),
    truthStatus,
    origin: v.string(),
    data: v.any(),
    byUserId: v.optional(v.id("users")),
    createdAt: v.number(),
  }).index("by_object", ["projectId", "objectKey", "version"]),

  // --- Script-first workspace (docs/architecture/SCRIPT-FIRST-WORKSPACE.md) --
  // A script or note the creator writes. The text is in writingHeads, so lists
  // and live queries do not carry it.
  writingDocuments: defineTable({
    projectId: v.id("projects"),
    title: v.string(),
    kind: v.union(v.literal("screenplay"), v.literal("markdown")),
    isMain: v.boolean(),
    // The latest revision made from the text, and the last number given out
    // (a kept copy also takes a number).
    currentRevision: v.number(),
    lastRevision: v.number(),
    nextScene: v.number(),
    words: v.number(),
    pages: v.number(),
    // The revision the creator is marking changes from, and its name.
    marking: v.optional(v.object({ from: v.number(), name: v.string() })),
    readingError: v.optional(v.string()),
    deletedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
    // Only on documents from before writingLive existed.
    headVersion: v.optional(v.number()),
    readingDueAt: v.optional(v.number()),
  }).index("by_project", ["projectId"]),

  // What changes with every save. It is a small row of its own so that a save
  // does not run the queries that show lists, facts, or the story again.
  writingLive: defineTable({
    documentId: v.id("writingDocuments"),
    version: v.number(),
    saveId: v.string(),
    savedByUserId: v.id("users"),
    savedAt: v.number(),
    length: v.number(),
    // Edits waiting in writingEdits, and how much text they carry.
    edits: v.number(),
    editChars: v.number(),
    // The version the last reading saw. A later version is not in a revision yet.
    readVersion: v.number(),
    // The revision that holds the text the edits start from. Missing when it is in writingHeads.
    base: v.optional(v.number()),
    // Pages, as the editor last counted them.
    pages: v.optional(v.number()),
    // Set while a reading of the script is due.
    readingDueAt: v.optional(v.number()),
  }).index("by_document", ["documentId"]),

  // The text at one version, for when no revision holds it: an older document,
  // or a script that could not be read. Not used while writingLive has a base.
  writingHeads: defineTable({
    documentId: v.id("writingDocuments"),
    text: v.string(),
    version: v.number(),
    saveId: v.optional(v.string()),
    savedByUserId: v.optional(v.id("users")),
    savedAt: v.optional(v.number()),
  }).index("by_document", ["documentId"]),

  // What one save replaced, not the whole script. A save with several changes has a row for each. Removed once a revision or writingHeads holds it.
  writingEdits: defineTable({
    documentId: v.id("writingDocuments"),
    version: v.number(),
    from: v.number(),
    to: v.number(),
    insert: v.string(),
  }).index("by_document", ["documentId", "version"]),

  // An immutable list of scene texts. Automatic ones are thinned to one every
  // ten minutes unless a decision refers to them.
  writingRevisions: defineTable({
    documentId: v.id("writingDocuments"),
    number: v.number(),
    reason: v.union(
      v.literal("auto"),
      v.literal("named"),
      v.literal("copy"),
      v.literal("before-restore"),
      v.literal("restore"),
      v.literal("before-change"),
      v.literal("change"),
      v.literal("change-undone"),
    ),
    label: v.optional(v.string()),
    pinned: v.boolean(),
    // Its scenes, in one of three forms (domain/writing/partList.ts): the full
    // list as text, what differs from the full list of revision `from`, or, in
    // older rows, an array. A revision that others refer to is never removed.
    list: v.optional(v.string()),
    from: v.optional(v.number()),
    change: v.optional(v.string()),
    parts: v.optional(v.array(v.object({
      key: v.string(), hash: v.string(), heading: v.string(), number: v.optional(v.string()),
      size: v.optional(v.number()),
    }))),
    // How many parts have a heading, so the list of versions need not read them.
    scenes: v.optional(v.number()),
    // Scene texts that first appeared in this revision.
    added: v.array(v.string()),
    words: v.number(),
    // The rules that read these scenes. Newer rules read every scene again.
    readerVersion: v.optional(v.string()),
    byUserId: v.id("users"),
    createdAt: v.number(),
    // When the revision kept before this one was made, so thinning need not read it.
    previousAt: v.optional(v.number()),
  }).index("by_document", ["documentId", "number"]),

  // Scene text, stored once per document however many revisions share it.
  writingParts: defineTable({
    documentId: v.id("writingDocuments"),
    hash: v.string(),
    text: v.string(),
  }).index("by_hash", ["documentId", "hash"]),

  // What a reader found in one exact scene text. A cache: safe to delete.
  sceneReadings: defineTable({
    documentId: v.id("writingDocuments"),
    hash: v.string(),
    // "app" is what a writer's own AI app suggested through a connection, a row for each.
    reader: v.union(v.literal("rules"), v.literal("ai"), v.literal("app")),
    version: v.string(),
    // From rules, packed text (domain/writing/packed.ts). An object in older rows and from a model.
    reading: v.any(),
    runId: v.optional(v.id("aiRuns")),
    connectionId: v.optional(v.id("connections")),
    // A closer reading by a stronger model.
    deep: v.optional(v.boolean()),
    createdAt: v.number(),
  }).index("by_hash", ["documentId", "hash"]),

  // A suggested edit to the script. It does nothing until the creator applies it.
  scriptChanges: defineTable({
    projectId: v.id("projects"),
    documentId: v.id("writingDocuments"),
    baseRevision: v.number(),
    sceneKey: v.string(),
    before: v.string(),
    after: v.string(),
    reason: v.string(),
    objectKey: v.optional(v.string()),
    status: v.union(
      v.literal("open"),
      v.literal("applied"),
      v.literal("dismissed"),
      v.literal("undone"),
    ),
    byUserId: v.id("users"),
    appliedRevision: v.optional(v.number()),
    createdAt: v.number(),
    decidedAt: v.optional(v.number()),
  }).index("by_project", ["projectId", "createdAt"]),

  // The creator's permission to send this project's script to one service.
  aiConsents: defineTable({
    projectId: v.id("projects"),
    byUserId: v.id("users"),
    // Rows from before writers could choose a service have a model instead, and no longer count.
    provider: v.optional(v.string()),
    model: v.optional(v.string()),
    // Read new scenes after writing stops, without asking each time.
    automatic: v.optional(v.boolean()),
    grantedAt: v.number(),
    revokedAt: v.optional(v.number()),
  }).index("by_project", ["projectId", "grantedAt"]),

  // One request to a model: what was sent, what it cost, and what became of the answer.
  aiRuns: defineTable({
    projectId: v.id("projects"),
    documentId: v.id("writingDocuments"),
    revision: v.number(),
    requestKey: v.string(),
    provider: v.optional(v.string()),
    model: v.string(),
    depth: v.optional(v.union(v.literal("quick"), v.literal("deep"))),
    automatic: v.optional(v.boolean()),
    readerVersion: v.string(),
    scenes: v.array(v.object({ key: v.string(), hash: v.string(), heading: v.string() })),
    // Ids of the story memory sent along with the scenes.
    context: v.array(v.string()),
    sentChars: v.number(),
    status: v.union(
      v.literal("queued"),
      v.literal("running"),
      v.literal("done"),
      v.literal("failed"),
      v.literal("cancelled"),
      v.literal("stale"),
    ),
    // Why it failed, or what a queued one is waiting for.
    error: v.optional(v.string()),
    attempts: v.optional(v.number()),
    notBefore: v.optional(v.number()),
    // Millionths of a dollar: set aside while running, then what it cost.
    reservedMicros: v.optional(v.number()),
    costMicros: v.optional(v.number()),
    // The service did not say what it charged, so the most it could be was counted.
    costIsGuess: v.optional(v.boolean()),
    found: v.optional(v.number()),
    dropped: v.optional(v.number()),
    servedBy: v.optional(v.string()),
    inputTokens: v.optional(v.number()),
    outputTokens: v.optional(v.number()),
    cacheReadTokens: v.optional(v.number()),
    byUserId: v.id("users"),
    createdAt: v.number(),
    startedAt: v.optional(v.number()),
    finishedAt: v.optional(v.number()),
  })
    .index("by_document", ["documentId", "createdAt"])
    .index("by_request", ["documentId", "requestKey"])
    .index("by_user_status", ["byUserId", "status", "createdAt"])
    .index("by_status", ["status"]),

  // A writer's own API key, sealed. See domain/inference/vault.ts.
  aiKeys: defineTable({
    userId: v.id("users"),
    provider: v.string(),
    account: v.optional(v.string()),
    vaultKey: v.string(),
    iv: v.string(),
    sealed: v.string(),
    // The last four characters, to tell keys apart.
    hint: v.string(),
    state: v.union(v.literal("ok"), v.literal("unchecked"), v.literal("refused")),
    createdAt: v.number(),
    lastUsedAt: v.optional(v.number()),
  }).index("by_user_provider", ["userId", "provider"]),

  aiSettings: defineTable({
    userId: v.id("users"),
    provider: v.optional(v.string()),
    quickModel: v.optional(v.string()),
    deepModel: v.optional(v.string()),
    limitMicros: v.number(),
  }).index("by_user", ["userId"]),

  // What each writer has used, by month, service, and project.
  aiUsage: defineTable({
    userId: v.id("users"),
    month: v.string(),
    provider: v.string(),
    projectId: v.id("projects"),
    costMicros: v.number(),
    input: v.number(),
    output: v.number(),
    cacheRead: v.number(),
    runs: v.number(),
    retries: v.number(),
  }).index("by_user_month", ["userId", "month", "provider", "projectId"]),

  // Use of the free amount this server shares, by day. The row without a user is the total.
  aiSharedDays: defineTable({
    day: v.string(),
    userId: v.optional(v.id("users")),
    costMicros: v.number(),
  }).index("by_day", ["day", "userId"]),

  // A writer's own AI app, let in with a key that only the app holds. It can read
  // the chosen projects and, if allowed, suggest. See connector.ts.
  connections: defineTable({
    userId: v.id("users"),
    name: v.string(),
    // SHA-256 of the key. The key itself is shown once and never stored.
    keyHash: v.string(),
    projectIds: v.array(v.id("projects")),
    maySuggest: v.boolean(),
    createdAt: v.number(),
    lastUsedAt: v.optional(v.number()),
    endedAt: v.optional(v.number()),
    // Use so far in this minute and this day.
    minute: v.object({ start: v.number(), calls: v.number() }),
    day: v.object({ start: v.number(), calls: v.number(), characters: v.number() }),
    uses: v.number(),
  }).index("by_key", ["keyHash"]).index("by_user", ["userId"]),

  // What a connection did, without any script text. The latest 200 of each are kept.
  connectionUses: defineTable({
    connectionId: v.id("connections"),
    tool: v.string(),
    projectId: v.optional(v.id("projects")),
    scenes: v.number(),
    characters: v.number(),
    suggested: v.number(),
    // Why it was turned down, if it was.
    refused: v.optional(v.string()),
    at: v.number(),
  }).index("by_connection", ["connectionId"]),

  // Layout, theme, and writing settings that follow the person across devices.
  workspacePreferences: defineTable({
    userId: v.id("users"),
    values: v.any(),
    updatedAt: v.number(),
  }).index("by_user", ["userId"]),
});
