/**
 * Responsibility: The database schema: each table's document validator and
 *   indexes.
 * Layer: Server. Declarations Convex checks every write against; no logic.
 * Dependencies: convex/server, convex/values, @convex-dev/auth/server,
 *   ./validators, src/domain (ata, brandingImages, workOrders).
 *
 * Most records are one JSON `payload` per row, checked by the domain's zod
 * schemas (convex/collections.ts), so a new record field changes this file
 * only when it needs an index. Each table that holds a file has a "storage"
 * index for the blob clean-up (convex/storageReferences.ts).
 */
import { ATA_CHAPTERS } from "../src/domain/ata";
import { BRAND_IMAGE_KINDS } from "../src/domain/brandingImages";
import { workOrderStatuses } from "../src/domain/workOrders";
import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import { authTables } from "@convex-dev/auth/server";
import {
  aircraftFields,
  assistantProvider,
  assistantSettingsValidator,
  deferralValidator,
  dispatchOverrideValidator,
  flightFields,
  permission,
  settingVersionFields,
  trackedLegValidator,
  trackingPositionValidator,
  trackingProvider,
  trackingSettingsValidator,
} from "./validators";

/**
 * The deployment's tables: Convex Auth's, then the app's. Convex refuses a
 * deploy whose schema the stored documents do not match, so a new column
 * starts optional.
 */
export default defineSchema({
  ...authTables,
  aircraftPhotos: defineTable({
    aircraftUuid: v.string(),
    storageId: v.id("_storage"),
  })
    .index("aircraft", ["aircraftUuid"])
    .index("storage", ["storageId"]),
  // Documents kept on the aircraft record, such as Form 337 copies. Status
  // records are never deleted: archiving hides a copy and keeps its file.
  aircraftFiles: defineTable({
    aircraftUuid: v.string(),
    category: v.union(v.literal("form-337"), v.literal("logbook-page")),
    // A logbook page photo names the flight or work order it shows.
    linkedKind: v.optional(
      v.union(v.literal("flight"), v.literal("work-order")),
    ),
    linkedUuid: v.optional(v.string()),
    storageId: v.id("_storage"),
    name: v.string(),
    type: v.string(),
    size: v.number(),
    uploadedAt: v.number(),
    archivedAt: v.optional(v.number()),
    archivedBy: v.optional(v.object({ userId: v.string(), name: v.string() })),
    archiveReason: v.optional(v.string()),
  })
    .index("aircraft", ["aircraftUuid"])
    .index("storage", ["storageId"]),
  savedAddresses: defineTable({
    uuid: v.string(),
    programUuid: v.string(),
    version: v.number(),
    name: v.string(),
    nameKey: v.string(),
    address: v.object({
      addressName: v.optional(v.string()),
      organization: v.string(),
      street: v.string(),
      street2: v.string(),
      city: v.string(),
      region: v.string(),
      postalCode: v.string(),
      country: v.string(),
      contactName: v.string(),
      email: v.string(),
      phone: v.string(),
      confirmed: v.boolean(),
    }),
  })
    .index("program", ["programUuid"])
    .index("uuid", ["uuid"])
    .index("name", ["programUuid", "nameKey"]),
  spruceAccounts: defineTable({
    programUuid: v.string(),
    version: v.number(),
    // userid, password and apikey are sealed (convex/secrets.ts).
    credentials: v.optional(
      v.object({
        userid: v.string(),
        password: v.string(),
        apikey: v.string(),
        currency: v.string(),
      }),
    ),
    catalogId: v.optional(v.id("_storage")),
    catalogAt: v.optional(v.number()),
    catalogCount: v.optional(v.number()),
  })
    .index("program", ["programUuid"])
    .index("storage", ["catalogId"]),
  spruceOrders: defineTable({
    programUuid: v.string(),
    poUuid: v.string(),
    accountVersion: v.number(),
    fetchedAt: v.number(),
    order: v.string(),
    rows: v.array(v.record(v.string(), v.string())),
  }).index("po", ["programUuid", "poUuid"]),
  certificationFiles: defineTable({
    userId: v.id("users"),
    kind: v.string(),
    storageId: v.id("_storage"),
    name: v.string(),
    type: v.string(),
    size: v.number(),
    uploadedAt: v.number(),
  })
    .index("user", ["userId"])
    .index("storage", ["storageId"]),
  // Convex Auth's users table with the app's fields added; the library's own
  // (name to isAnonymous) stay as it writes them. Its "phone" index is left
  // out: only the library's default account linking reads it, and
  // createOrUpdateUser (convex/auth.ts) replaces that.
  users: defineTable({
    certifications: v.optional(
      v.array(
        v.object({
          kind: v.string(),
          number: v.string(),
          issuedOn: v.string(),
          expiresOn: v.optional(v.string()),
          renewalDate: v.optional(v.string()),
          airframe: v.optional(v.boolean()),
          powerplant: v.optional(v.boolean()),
          ia: v.optional(v.boolean()),
          pending: v.optional(v.boolean()),
          legacyQualifications: v.optional(
            v.array(
              v.object({
                kind: v.string(),
                number: v.string(),
                issuedOn: v.string(),
                expiresOn: v.optional(v.string()),
                renewalDate: v.optional(v.string()),
              }),
            ),
          ),
        }),
      ),
    ),
    licenseNumber: v.optional(v.string()),
    logbookPhrases: v.optional(v.array(v.string())),
    releaseStatements: v.optional(
      v.array(v.object({ label: v.string(), text: v.string() })),
    ),
    certificateType: v.optional(v.string()),
    name: v.optional(v.string()),
    email: v.optional(v.string()),
    image: v.optional(v.string()),
    emailVerificationTime: v.optional(v.number()),
    phone: v.optional(v.string()),
    phoneVerificationTime: v.optional(v.number()),
    isAnonymous: v.optional(v.boolean()),
    active: v.optional(v.boolean()),
    isAdmin: v.optional(v.boolean()),
    activeProgramUuid: v.optional(v.string()),
    emailAlerts: v.optional(v.boolean()),
    urgentAlertEmails: v.optional(v.boolean()),
    groupIds: v.optional(v.array(v.id("groups"))),
  }).index("email", ["email"]),
  alertReads: defineTable({
    userId: v.id("users"),
    programUuid: v.string(),
    key: v.string(),
    readAt: v.number(),
  }).index("user_program", ["userId", "programUuid", "key"]),
  // One row per alert sent to a member on a channel; rows from before
  // channels exist have none and count as "digest".
  alertDeliveries: defineTable({
    userId: v.id("users"),
    programUuid: v.string(),
    key: v.string(),
    sentAt: v.number(),
    channel: v.optional(
      v.union(v.literal("digest"), v.literal("immediate"), v.literal("push")),
    ),
  }).index("user_program", ["userId", "programUuid", "key"]),
  // A device a member asked to be alerted on (Web Push); the endpoint is the
  // push service's address for that device and browser.
  pushSubscriptions: defineTable({
    userId: v.id("users"),
    programUuid: v.optional(v.string()),
    endpoint: v.string(),
    keys: v.object({ p256dh: v.string(), auth: v.string() }),
    userAgent: v.optional(v.string()),
    createdAt: v.number(),
    lastSeenAt: v.number(),
    // Sends the push service refused for good (401, 403) in a row.
    refusals: v.optional(v.number()),
  })
    .index("user", ["userId"])
    .index("endpoint", ["endpoint"]),
  // Expiring dates (insurance, registration, service keys, secrets); a row
  // without a program is the deployment's own (src/domain/expiringItems.ts).
  expiringItems: defineTable({
    uuid: v.string(),
    programUuid: v.optional(v.string()),
    payload: v.string(),
  })
    .index("uuid", ["uuid"])
    .index("program", ["programUuid"]),
  // Derived index of users.groupIds (the authorization source of truth),
  // kept in sync by convex/memberships.ts.
  memberships: defineTable({
    userId: v.id("users"),
    groupId: v.id("groups"),
    programUuid: v.optional(v.string()),
  })
    .index("program", ["programUuid", "groupId"])
    .index("user", ["userId"]),
  groups: defineTable({
    programUuid: v.optional(v.string()),
    programAdmin: v.optional(v.boolean()),
    owner: v.optional(v.boolean()),
    // Retired (ADR-0026): a stored `true` grants nothing and can only be
    // deleted. Nothing writes it; the field stays so those rows still load.
    board: v.optional(v.boolean()),
    name: v.string(),
    aircraftIds: v.array(v.string()),
    permissions: v.array(permission),
  }).index("program", ["programUuid"]),
  programs: defineTable({
    uuid: v.string(),
    version: v.number(),
    name: v.string(),
    addressDetails: v.optional(
      v.object({
        organization: v.string(),
        street: v.string(),
        street2: v.string(),
        city: v.string(),
        region: v.string(),
        postalCode: v.string(),
        country: v.string(),
        contactName: v.string(),
        email: v.string(),
        phone: v.string(),
        confirmed: v.boolean(),
      }),
    ),
    address: v.string(),
    email: v.string(),
    contactName: v.string(),
    website: v.string(),
  }).index("uuid", ["uuid"]),
  aircraft: defineTable(aircraftFields)
    .index("uuid", ["uuid"])
    .index("registration", ["registration"])
    .index("program", ["programUuid"]),
  componentTemplates: defineTable({
    uuid: v.string(),
    programUuid: v.string(),
    payload: v.string(),
  })
    .index("uuid", ["uuid"])
    .index("program", ["programUuid"]),
  componentSetups: defineTable({
    uuid: v.string(),
    programUuid: v.string(),
    aircraftUuid: v.string(),
    payload: v.string(),
  })
    .index("uuid", ["uuid"])
    .index("program", ["programUuid"]),
  inspectionTemplates: defineTable({
    uuid: v.string(),
    programUuid: v.optional(v.string()),
    payload: v.string(),
  })
    .index("uuid", ["uuid"])
    .index("program", ["programUuid"]),
  manuals: defineTable({
    applicability: v.optional(
      v.object({
        kind: v.union(v.literal("aircraft"), v.literal("component")),
        manufacturer: v.string(),
        model: v.string(),
        partNumber: v.string(),
      }),
    ),
    uuid: v.string(),
    aircraftUuid: v.string(),
    title: v.string(),
    documentNumber: v.string(),
    revision: v.string(),
    revisionDate: v.string(),
    filename: v.string(),
    size: v.number(),
    pageCount: v.number(),
    storageId: v.id("_storage"),
    uploadedAt: v.number(),
    uploadedBy: v.string(),
  })
    .index("uuid", ["uuid"])
    .index("storage", ["storageId"])
    .index("aircraft", ["aircraftUuid"]),
  manualUploads: defineTable({
    payload: v.string(),
    userId: v.string(),
    createdAt: v.number(),
    // Base64 SHA-256 the browser declared; only a blob with these bytes can be
    // claimed.
    sha256: v.optional(v.string()),
    storageId: v.optional(v.id("_storage")),
  })
    .index("createdAt", ["createdAt"])
    .index("storage", ["storageId"]),
  // Columns marked "derived" copy their record's payload for the history
  // window's indexes (ADR-0013): encode in convex/collections.ts sets them on
  // every write, and migrations:backfillHistoryColumns on older rows.
  archivedTaskCards: defineTable({
    uuid: v.string(),
    aircraftUuid: v.string(),
    payload: v.string(),
    // Derived.
    workOrderUuid: v.optional(v.string()),
    numberKey: v.optional(v.string()),
  })
    .index("uuid", ["uuid"])
    .index("aircraft", ["aircraftUuid"])
    .index("workOrder", ["workOrderUuid"])
    .index("number", ["aircraftUuid", "numberKey"]),
  taskCards: defineTable({
    uuid: v.string(),
    aircraftUuid: v.string(),
    payload: v.string(),
    // Derived.
    workOrderUuid: v.optional(v.string()),
    closedAt: v.optional(v.number()),
    numberKey: v.optional(v.string()),
  })
    .index("uuid", ["uuid"])
    .index("aircraft", ["aircraftUuid"])
    .index("workOrder", ["workOrderUuid"])
    // With workOrderUuid "", an aircraft's templates and loose cards, which
    // every bounded save reads (ADR-0013).
    .index("aircraftWorkOrder", ["aircraftUuid", "workOrderUuid"])
    .index("closed", ["aircraftUuid", "closedAt"])
    // A kept work order's cards not closed in the window, which the snapshot
    // has not read with the recently closed ones (convex/historyWindow.ts).
    .index("workOrderClosed", ["workOrderUuid", "closedAt"])
    .index("number", ["aircraftUuid", "numberKey"]),
  taskEvidence: defineTable({
    taskCardUuid: v.string(),
    // The job card's aircraft, so the snapshot reads evidence once per
    // aircraft. Rows uploaded before it was stored lack it until
    // attachments:backfillAircraft runs.
    aircraftUuid: v.optional(v.string()),
    // The card's work order ("" for none), so the snapshot reads a kept
    // order's evidence in one range (convex/fileColumns.ts). Rows filed
    // before it lack it until migrations:backfillHistoryColumns runs.
    workOrderUuid: v.optional(v.string()),
    storageId: v.id("_storage"),
    name: v.string(),
    size: v.number(),
    uploadedAt: v.number(),
    category: v.union(
      v.literal("photo"),
      v.literal("supporting-document"),
      v.literal("parts-traceability"),
    ),
  })
    .index("taskCard", ["taskCardUuid"])
    .index("aircraft", ["aircraftUuid"])
    .index("aircraftWorkOrder", ["aircraftUuid", "workOrderUuid"])
    .index("storage", ["storageId"]),
  rateLimits: defineTable({
    key: v.string(),
    windowStart: v.number(),
    count: v.number(),
  }).index("key", ["key"]),
  // The one row of the hourly sweep of unreferenced files
  // (convex/fileSweep.ts): the midnight of its first run, before which it
  // touches nothing; the mode its walk is in; the creation time of the newest
  // file it checked, and the files checked at exactly that time. Those ids
  // are positions, not references, so convex/storageReferences.ts leaves
  // them out.
  fileSweep: defineTable({
    notBefore: v.number(),
    mode: v.union(v.literal("report"), v.literal("delete")),
    checkedThrough: v.number(),
    checkedIds: v.array(v.id("_storage")),
  }),
  // The one Geoapify row: the sealed API key, and the UTC day's lookup count
  // that caps lookups for the whole deployment.
  addressVerificationSettings: defineTable({
    key: v.optional(v.string()),
    version: v.number(),
    day: v.string(),
    used: v.number(),
    lastLookupAt: v.number(),
  }),
  // One row per completed credential migration (see secretsMigration.ts).
  credentialMigrations: defineTable({
    name: v.string(),
    keyId: v.string(),
    completedAt: v.number(),
  }).index("name", ["name"]),
  // The one FAA DRS key row; `key` is sealed (convex/secrets.ts).
  faaCredentials: defineTable({
    key: v.optional(v.string()),
    expiresOn: v.string(),
    version: v.number(),
    updatedAt: v.number(),
  }),
  // The install's own Resend key (convex/emailSettings.ts), sealed, with its
  // sender and latest test. One row at most; its history is in the audit. A
  // row without a key turns email off, even with the deployment's variables.
  emailSettings: defineTable({
    key: v.optional(v.string()),
    fromAddress: v.optional(v.string()),
    version: v.number(),
    updatedAt: v.number(),
    lastTest: v.optional(
      v.object({
        at: v.number(),
        accepted: v.boolean(),
        problem: v.optional(v.string()),
      }),
    ),
  }),
  // The one first-administrator setup code row (convex/setupCode.ts): its
  // hashes while it is pending, never the code. A claim deletes the hashes
  // and sets `claimedAt`, which closes setup for good, a restored backup
  // included.
  setupCode: defineTable({
    selectorHash: v.optional(v.string()),
    codeHash: v.optional(v.string()),
    openedAt: v.number(),
    expiresAt: v.number(),
    failedAttempts: v.number(),
    claimedAt: v.optional(v.number()),
    claimedBy: v.optional(v.id("users")),
  }),
  // One row per successful off-site copy (convex/backups.ts).
  backupRuns: defineTable({
    completedAt: v.number(),
    objectKey: v.string(),
    bytes: v.number(),
    sha256: v.string(),
    monthlyKey: v.optional(v.string()),
    envUploaded: v.boolean(),
    recordedAt: v.number(),
  }).index("completedAt", ["completedAt"]),
  faaMonitors: defineTable({
    aircraftUuid: v.string(),
    payload: v.string(),
  }).index("aircraft", ["aircraftUuid"]),
  airworthiness: defineTable({
    uuid: v.string(),
    aircraftUuid: v.string(),
    programUuid: v.optional(v.string()),
    payload: v.string(),
  })
    .index("uuid", ["uuid"])
    .index("aircraft", ["aircraftUuid"]),
  checklists: defineTable({
    uuid: v.string(),
    programUuid: v.string(),
    aircraftUuid: v.string(),
    payload: v.string(),
  })
    .index("uuid", ["uuid"])
    .index("program", ["programUuid"]),
  workOrderCopyJobs: defineTable({
    uuid: v.string(),
    workOrderUuid: v.string(),
    aircraftUuid: v.string(),
    actorId: v.string(),
    programUuid: v.optional(v.string()),
    status: v.union(
      v.literal("running"),
      v.literal("failed"),
      v.literal("completed"),
    ),
    completed: v.number(),
    total: v.number(),
    batch: v.number(),
    error: v.optional(v.string()),
    scheduledId: v.optional(v.id("_scheduled_functions")),
  }).index("workOrder", ["workOrderUuid"]),
  workOrderCopyBatches: defineTable({
    jobId: v.id("workOrderCopyJobs"),
    batch: v.number(),
    // Immutable template contents captured in the same transaction as the
    // request.
    cards: v.array(
      v.object({
        payload: v.string(),
        uuid: v.string(),
        workTaskUuid: v.string(),
      }),
    ),
  }).index("jobBatch", ["jobId", "batch"]),
  workOrders: defineTable({
    uuid: v.string(),
    aircraftUuid: v.string(),
    payload: v.string(),
    // Derived.
    status: v.optional(v.union(...workOrderStatuses.map((s) => v.literal(s)))),
    closedAt: v.optional(v.number()),
    completionDate: v.optional(v.string()),
    numberKey: v.optional(v.string()),
    changedAt: v.optional(v.number()),
  })
    .index("uuid", ["uuid"])
    .index("aircraft", ["aircraftUuid"])
    // History pages read this range by completion date; the uuid orders
    // ties as src/domain/retention.ts does.
    .index("status", ["aircraftUuid", "status", "completionDate", "uuid"])
    .index("closed", ["aircraftUuid", "closedAt"])
    .index("number", ["aircraftUuid", "numberKey"])
    // The workspace finds a closed order revised, corrected or with an item
    // removed within the window here: closedAt dates only the closing.
    .index("changed", ["aircraftUuid", "changedAt"]),
  inventoryFiles: defineTable({
    stockUuid: v.string(),
    // The item's Flight Program ("" for an unassigned item), so the snapshot
    // reads a program's files in one range (convex/fileColumns.ts). Rows
    // filed before it lack it until migrations:backfillHistoryColumns runs.
    programUuid: v.optional(v.string()),
    storageId: v.id("_storage"),
    name: v.string(),
    type: v.string(),
    size: v.number(),
    uploadedAt: v.number(),
  })
    .index("stock", ["stockUuid"])
    .index("program", ["programUuid"])
    .index("storage", ["storageId"]),
  workOrderFiles: defineTable({
    workOrderUuid: v.string(),
    // As on taskEvidence: the work order's aircraft, for one read per
    // aircraft.
    aircraftUuid: v.optional(v.string()),
    storageId: v.id("_storage"),
    name: v.string(),
    size: v.number(),
    uploadedAt: v.number(),
  })
    .index("workOrder", ["workOrderUuid"])
    .index("aircraft", ["aircraftUuid"])
    .index("storage", ["storageId"]),
  flightPlans: defineTable({
    uuid: v.string(),
    aircraftUuid: v.string(),
    payload: v.string(),
    // Derived: departureAt in milliseconds (the text keeps the filer's
    // offset), and the plan's createdAt.
    departedAt: v.optional(v.number()),
    createdAt: v.optional(v.number()),
  })
    .index("uuid", ["uuid"])
    .index("aircraft", ["aircraftUuid"])
    // History pages and the window's plans still to fly read this range;
    // the uuid orders ties as src/domain/retention.ts does.
    .index("departed", ["aircraftUuid", "departedAt", "uuid"])
    .index("created", ["aircraftUuid", "createdAt"]),
  flights: defineTable({
    ...flightFields,
    uuid: v.string(),
    authorId: v.string(),
    submittedAt: v.number(),
    // "review" is a held flight: it conflicts with the aircraft's counters,
    // which stay unchanged until an administrator reviews it.
    status: v.union(
      v.literal("accepted"),
      v.literal("review"),
      v.literal("rejected"),
    ),
    reviewReason: v.optional(v.string()),
    hobbsOff: v.optional(v.number()),
    tachOff: v.optional(v.number()),
    cyclicHobbsOff: v.optional(v.number()),
    flightTimeLogOff: v.optional(v.number()),
    dispatchOverride: v.optional(dispatchOverrideValidator),
    // Derived: startTime in milliseconds. The stored text keeps the pilot's
    // offset, so it does not sort by instant.
    startedAt: v.optional(v.number()),
    // Derived: the later of startedAt and submittedAt.
    latestAt: v.optional(v.number()),
  })
    .index("uuid", ["uuid"])
    .index("aircraft", ["aircraftUuid"])
    .index("plan", ["flightPlanUuid"])
    // History pages read this range; the uuid orders ties as
    // src/domain/retention.ts does.
    .index("started", ["aircraftUuid", "startedAt", "uuid"])
    // The workspace reads the flights the window keeps by date here.
    .index("latest", ["aircraftUuid", "latestAt"])
    .index("status", ["aircraftUuid", "status"]),
  discrepancies: defineTable({
    // A problem report has no version of its own; this one guards edits to
    // its required parts (src/domain/requiredParts.ts).
    partsVersion: v.optional(v.number()),
    requiredParts: v.optional(
      v.array(
        v.object({
          locationUuid: v.string(),
          stockUuid: v.string(),
          quantity: v.number(),
        }),
      ),
    ),

    uuid: v.string(),
    aircraftUuid: v.string(),
    flightUuid: v.optional(v.string()),
    description: v.string(),
    status: v.union(v.literal("open"), v.literal("resolved")),
    authorId: v.string(),
    createdAt: v.number(),
    resolution: v.optional(v.string()),
    resolvedBy: v.optional(v.string()),
    resolvedAt: v.optional(v.number()),
    grounding: v.optional(v.boolean()),
    deferral: v.optional(deferralValidator),
  })
    .index("uuid", ["uuid"])
    .index("aircraft", ["aircraftUuid"])
    // A member's open reports, which their backlog limit counts.
    .index("author", ["authorId", "status"])
    // History pages read this range; the uuid orders ties as
    // src/domain/retention.ts does.
    .index("status", ["aircraftUuid", "status", "createdAt", "uuid"])
    .index("resolved", ["aircraftUuid", "resolvedAt"]),
  partsRequests: defineTable({
    uuid: v.string(),
    programUuid: v.string(),
    payload: v.string(),
    // Derived.
    sourceWorkOrderUuid: v.optional(v.string()),
    sourceUuid: v.optional(v.string()),
    numberValue: v.optional(v.number()),
    // Derived for the window (H5): the request's aircraft ("" for stock),
    // its createdAt, and settledAt, absent while it may be open
    // (src/domain/purchasingWindow.ts).
    aircraftUuid: v.optional(v.string()),
    createdAt: v.optional(v.number()),
    settledAt: v.optional(v.number()),
  })
    .index("uuid", ["uuid"])
    .index("program", ["programUuid"])
    .index("sourceWorkOrder", ["sourceWorkOrderUuid"])
    .index("source", ["sourceUuid"])
    .index("number", ["programUuid", "numberValue"])
    // History pages read this range; the uuid orders ties as
    // src/domain/retention.ts does.
    .index("created", ["programUuid", "aircraftUuid", "createdAt", "uuid"])
    .index("settled", ["programUuid", "aircraftUuid", "settledAt"]),
  purchaseOrders: defineTable({
    uuid: v.string(),
    programUuid: v.string(),
    payload: v.string(),
    // Derived.
    numberValue: v.optional(v.number()),
    // Derived for the window (H5): createdAt, and settledAt, absent while
    // the order is open (src/domain/purchasingWindow.ts).
    createdAt: v.optional(v.number()),
    settledAt: v.optional(v.number()),
  })
    .index("uuid", ["uuid"])
    .index("program", ["programUuid"])
    .index("number", ["programUuid", "numberValue"])
    // History pages read this range; the uuid orders ties as
    // src/domain/retention.ts does.
    .index("created", ["programUuid", "createdAt", "uuid"])
    .index("settled", ["programUuid", "settledAt"]),
  poFiles: defineTable({
    poUuid: v.string(),
    programUuid: v.string(),
    receiptUuid: v.optional(v.string()),
    storageId: v.id("_storage"),
    name: v.string(),
    type: v.string(),
    size: v.number(),
    uploadedAt: v.number(),
  })
    .index("po", ["poUuid"])
    .index("storage", ["storageId"]),
  management: defineTable({
    programUuid: v.optional(v.string()),
    uuid: v.string(),
    kind: v.union(
      v.literal("component"),
      v.literal("componentRequirement"),
      v.literal("componentMovement"),
      v.literal("stock"),
      v.literal("location"),
      v.literal("vendor"),
    ),
    aircraftUuid: v.optional(v.string()),
    payload: v.string(),
  })
    .index("uuid", ["uuid"])
    .index("program", ["programUuid"]),
  // Maintenance cost records (work-order costs, budgets, labor rate settings).
  // Rows stay with the program that paid when an aircraft moves;
  // settings rows use aircraftUuid "".
  costs: defineTable({
    uuid: v.string(),
    programUuid: v.string(),
    aircraftUuid: v.string(),
    payload: v.string(),
    // Derived; workOrderUuid and changedAt only on a work order's record.
    kind: v.optional(
      v.union(
        v.literal("workOrder"),
        v.literal("budget"),
        v.literal("settings"),
      ),
    ),
    workOrderUuid: v.optional(v.string()),
    changedAt: v.optional(v.number()),
  })
    .index("uuid", ["uuid"])
    .index("aircraft", ["aircraftUuid"])
    .index("program", ["programUuid", "aircraftUuid"])
    // With changedAt, a work order's cost records changed within the window.
    .index("kind", ["programUuid", "kind", "changedAt"])
    .index("workOrder", ["workOrderUuid"]),
  // The next two tables are derived, not records: rebuilt from the records
  // after a restore, never written to the change log (ADR-0013). Empty until
  // the bounded saves and the ledger use them.
  //
  // Every work order and job card number by aircraft, so a save checks a
  // number without reading every record; keyed by aircraft, so the numbers
  // move with an aircraft's records.
  recordNumbers: defineTable({
    aircraftUuid: v.string(),
    kind: v.union(v.literal("workOrder"), v.literal("taskCard")),
    // As the uniqueness check compares numbers (numberKey above).
    key: v.string(),
    uuid: v.string(),
  })
    .index("key", ["aircraftUuid", "kind", "key"])
    .index("uuid", ["uuid"]),
  // Work-order spending by day, so totals need no history scan. Kept with
  // the program that paid, like its cost records, not moved with the
  // aircraft.
  costLedger: defineTable({
    programUuid: v.string(),
    aircraftUuid: v.string(),
    workOrderUuid: v.string(),
    date: v.string(),
    laborSeconds: v.number(),
    laborCents: v.number(),
    partsCents: v.number(),
    otherCents: v.number(),
  })
    .index("program", ["programUuid", "aircraftUuid", "date"])
    .index("workOrder", ["workOrderUuid"]),
  // Derived like the two above: what each parts request and purchase order
  // is looked up by, one row per key, so their saves read the records a rule
  // names instead of every request and order, and the window finds a
  // request's orders by their allocation keys (H5, convex/purchasingKeys.ts).
  // Filled for older rows by migrations:backfillHistoryColumns.
  purchasingKeys: defineTable({
    programUuid: v.string(),
    table: v.union(v.literal("partsRequests"), v.literal("purchaseOrders")),
    kind: v.union(
      v.literal("requestId"),
      v.literal("component"),
      v.literal("allocation"),
      v.literal("list"),
    ),
    key: v.string(),
    uuid: v.string(),
  })
    .index("key", ["programUuid", "table", "kind", "key"])
    .index("record", ["table", "uuid"]),
  // Retired: nothing reads or writes it since commandRequests replaced it. It
  // stays declared only because Convex refuses a deploy whose schema drops a
  // table that still holds rows; a later batch drops it once it is empty.
  managementRequests: defineTable({
    uuid: v.string(),
    actorId: v.string(),
    payload: v.string(),
  }).index("uuid", ["uuid"]),
  // The request id of every runCommand command that carries one, with its
  // caller and payload: a replay is a no-op and any other reuse is refused
  // (convex/runCommand.ts, ADR-0003). It replaced managementRequests.
  commandRequests: defineTable({
    uuid: v.string(),
    actorId: v.string(),
    payload: v.string(),
  }).index("uuid", ["uuid"]),
  inspections: defineTable({
    calendarExempt: v.optional(v.boolean()),
    calendarExemptReason: v.optional(v.string()),
    calendarExemptChangedAt: v.optional(v.number()),
    calendarExemptChangedBy: v.optional(v.string()),
    requiredParts: v.optional(
      v.array(
        v.object({
          locationUuid: v.string(),
          stockUuid: v.string(),
          quantity: v.number(),
        }),
      ),
    ),

    sourceKey: v.optional(v.string()),
    manualReference: v.optional(
      v.union(
        v.null(),
        v.object({
          manualUuid: v.string(),
          section: v.string(),
          printedPage: v.string(),
          pdfPage: v.number(),
        }),
      ),
    ),
    programUuid: v.optional(v.string()),
    ataChapter: v.optional(
      v.union(...ATA_CHAPTERS.map(([code]) => v.literal(code))),
    ),
    usageMeter: v.optional(
      v.union(v.literal("aircraft"), v.literal("collective")),
    ),
    componentUuid: v.optional(v.string()),
    version: v.optional(v.number()),
    intervalSeconds: v.optional(v.number()),
    intervalCycles: v.optional(v.number()),
    intervalLandings: v.optional(v.number()),
    intervalMonths: v.optional(v.number()),
    lastSeconds: v.optional(v.number()),
    lastCycles: v.optional(v.number()),
    lastLandings: v.optional(v.number()),
    lastDate: v.optional(v.string()),
    materials: v.optional(v.string()),
    archived: v.optional(v.boolean()),
    uuid: v.string(),
    aircraftUuid: v.string(),
    reference: v.string(),
    description: v.string(),
    dueSeconds: v.optional(v.number()),
    dueCycles: v.optional(v.number()),
    dueLandings: v.optional(v.number()),
    dueDate: v.optional(v.string()),
  })
    .index("uuid", ["uuid"])
    .index("aircraft", ["aircraftUuid"])
    .index("component", ["componentUuid"]),
  // The change log. Append-only: writeAudit (convex/access.ts) is its only
  // insert, and no code patches or deletes a row (CONTEXT.md §5).
  audit: defineTable({
    programUuid: v.optional(v.string()),
    uuid: v.string(),
    aircraftUuid: v.optional(v.string()),
    actorId: v.string(),
    at: v.number(),
    action: v.string(),
    entityUuid: v.string(),
    reason: v.optional(v.string()),
    before: v.optional(v.string()),
    after: v.optional(v.string()),
  })
    .index("aircraft", ["aircraftUuid"])
    .index("program", ["programUuid"])
    .index("entity", ["entityUuid"])
    // One kind of row about one record, so a check of an account's
    // administrator grants never reads its sign-ins (unauditedAdministrators).
    .index("entityAction", ["entityUuid", "action"])
    // Whether an aircraft holds rows another program wrote, or none did: the
    // only rows of it the program's own index misses (the Weekly summary).
    .index("aircraftProgram", ["aircraftUuid", "programUuid"]),
  // Change-log rows about records transferred into a program that its own
  // program and aircraft indexes would not reach. Transfers never re-tag audit
  // rows (ADR-0005); this lists them so the program's History feed includes
  // them. Read access is still decided by the record's current owner.
  transferredAudit: defineTable({
    programUuid: v.string(),
    auditId: v.id("audit"),
    auditCreationTime: v.number(),
  }).index("program", ["programUuid", "auditCreationTime"]),
  // One summary per imported engine-monitor file; raw samples are not kept.
  engineTrends: defineTable({
    uuid: v.string(),
    aircraftUuid: v.string(),
    programUuid: v.optional(v.string()),
    payload: v.string(),
  }).index("aircraft", ["aircraftUuid"]),
  engineTrendLimits: defineTable({
    aircraftUuid: v.string(),
    programUuid: v.optional(v.string()),
    chtMaxF: v.number(),
    oilPressureMinPsi: v.number(),
  }).index("aircraft", ["aircraftUuid"]),
  // The records date each daily job last ran for (convex/recordsDay.ts):
  // job bookkeeping, one row per job, patched freely and never audited.
  // `lastRunAt` is absent until the tick itself has run the job.
  recordsDayJobs: defineTable({
    job: v.union(v.literal("faaCheck"), v.literal("digest")),
    lastDate: v.string(),
    lastRunAt: v.optional(v.number()),
  }).index("job", ["job"]),
  // The install's public images (convex/branding.ts), one row per stored
  // file; an icon set is four rows sharing its version. The branding setting
  // names the current ones by version. A row is deleted only with its file,
  // when a system administrator removes a replaced image.
  brandingAssets: defineTable({
    kind: v.union(...BRAND_IMAGE_KINDS.map((kind) => v.literal(kind))),
    assetVersion: v.string(),
    file: v.optional(v.string()),
    storageId: v.id("_storage"),
    sha256: v.string(),
    contentType: v.union(v.literal("image/png"), v.literal("image/webp")),
    bytes: v.number(),
    width: v.number(),
    height: v.number(),
    uploadedAt: v.number(),
    uploadedBy: v.id("users"),
  })
    .index("storage", ["storageId"])
    .index("asset", ["kind", "assetVersion"]),
  // One table per install-wide setting (src/domain/settingVersions.ts). Rows
  // are only inserted, never patched or deleted: the newest version is the
  // setting, and the older ones record who changed it, when and why.
  // convex/settingVersions.ts is their only reader and writer.
  organizationVersions: settingVersionsTable(),
  brandingVersions: settingVersionsTable(),
  terminologyVersions: settingVersionsTable(),
  flightTypeVersions: settingVersionsTable(),
  recordsTimeZoneVersions: settingVersionsTable(),
  defaultCurrencyVersions: settingVersionsTable(),
  privacyNoticeVersions: settingVersionsTable(),
  termsOfUseVersions: settingVersionsTable(),
  gettingStartedVersions: settingVersionsTable(),
  // The one flight-tracking row (convex/trackingSettings.ts): the settings
  // and each provider's key, sealed (convex/secrets.ts).
  trackingSettings: defineTable({
    settings: trackingSettingsValidator,
    flightawareKey: v.optional(v.string()),
    airnavKey: v.optional(v.string()),
    flightradar24Key: v.optional(v.string()),
    updatedAt: v.number(),
  }),
  // A cache, not a record: each aircraft's last lookup, whether it found the
  // aircraft, and the last position any lookup found, shared by every viewer.
  trackingPositions: defineTable({
    aircraftUuid: v.string(),
    programUuid: v.string(),
    checkedAt: v.number(),
    found: v.boolean(),
    position: v.optional(trackingPositionValidator),
  }).index("aircraft", ["aircraftUuid"]),
  // When a flight-tracking lookup started, by subject: "person:<user id>" for
  // a person's last uncached lookup (the per-person gap); "aircraft:<uuid>"
  // and "flight:<uuid>" for a position or route lookup in flight.
  trackingLookups: defineTable({
    subject: v.string(),
    startedAt: v.number(),
    // A person's row only: their uncached lookups on that records date.
    day: v.optional(v.string()),
    lookups: v.optional(v.number()),
  }).index("subject", ["subject"]),
  // Routes of logged flights, appended once per fetch and never patched;
  // the newest row of a flight is its route.
  flightTracks: defineTable({
    flightUuid: v.string(),
    aircraftUuid: v.string(),
    programUuid: v.string(),
    provider: trackingProvider,
    fetchedAt: v.number(),
    found: v.boolean(),
    legs: v.array(trackedLegValidator),
  }).index("flight", ["flightUuid"]),
  // Tracking spend per UTC billing month and provider, in integer
  // millionths: `spent` in the provider's unit (dollars or credits), and
  // `spentUsd` in dollars at each call's price when it was reserved, which
  // the cap counts so later price edits never rewrite past spend. One row
  // per Flight Program, for its share of the budget.
  trackingUsage: defineTable({
    month: v.string(),
    provider: trackingProvider,
    programUuid: v.string(),
    spent: v.number(),
    spentUsd: v.number(),
  }).index("month", ["month", "provider", "programUuid"]),
  // The one Ask AI row (convex/assistantSettings.ts): the settings and the
  // provider key, sealed (convex/secrets.ts). The key is used only while the
  // provider and API root still match the ones it was saved for, so changing
  // either never sends it to another host.
  assistantSettings: defineTable({
    settings: assistantSettingsValidator,
    key: v.optional(v.string()),
    keyProvider: v.optional(assistantProvider),
    keyBaseUrl: v.optional(v.string()),
    updatedAt: v.number(),
  }),
  // Ask AI spend per UTC month, Flight Program and person, in integer
  // micro-dollars at each call's price when it was made, so later price
  // edits never rewrite past spend. Never holds question or answer text.
  assistantUsage: defineTable({
    month: v.string(),
    programUuid: v.string(),
    userId: v.string(),
    calls: v.number(),
    inputTokens: v.number(),
    outputTokens: v.number(),
    costMicros: v.number(),
  }).index("month", ["month", "programUuid", "userId"]),
  // The one MCP row (convex/mcpSettings.ts): whether a system administrator
  // allows AI tool connections. No row means off.
  mcpSettings: defineTable({
    enabled: v.boolean(),
    version: v.number(),
    updatedAt: v.number(),
  }),
  // Personal access tokens for AI tool connections (convex/mcpTokens.ts).
  // Only each token's SHA-256 (hex) is kept, never the token. Revoked rows
  // stay, with the time, as the record of what could read and until when.
  mcpTokens: defineTable({
    userId: v.id("users"),
    name: v.string(),
    hash: v.string(),
    expiresAt: v.number(),
    lastUsedAt: v.optional(v.number()),
    revokedAt: v.optional(v.number()),
  })
    .index("hash", ["hash"])
    // Both read only unrevoked rows (revokedAt equal to undefined), which a
    // person's expired-but-unrevoked tokens keep few, so no revocation path
    // scans the revoked history that grows with every create and revoke.
    .index("user", ["userId", "revokedAt"])
    .index("revoked", ["revokedAt"]),
});

/** A table of one setting's versions, read newest first by `version`. */
function settingVersionsTable() {
  return defineTable(settingVersionFields).index("version", ["version"]);
}
