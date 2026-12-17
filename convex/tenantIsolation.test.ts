/**
 * Responsibility: Pins tenant isolation: users working in Flight Program B call
 *   every public function on program A's records and get nothing of A's; a
 *   member of B whose only group is a retired board group (ADR-0026) gets
 *   exactly what a member with no group gets; and the read-tool layer
 *   registers no public function and is the only code that reaches the
 *   snapshot of an account proven another way.
 * Layer: Test. convex-test suite; never shipped in the build.
 * Dependencies: convex/schema.ts, convex/sampleProgram.ts (program A),
 *   convex/memberships.ts, convex/_generated, src/domain (faaSearch,
 *   tracking),
 *   tests/fixtures (brandImages, fileLinks).
 *
 * Refusals are pinned by message: one that reads differently for another
 * program's record tells the caller it exists, as flight review's once did.
 */
import { convexTest, type TestConvex } from "convex-test";
import { beforeAll, describe, expect, it } from "vitest";
import {
  getFunctionName,
  type FunctionArgs,
  type FunctionReference,
  type StorageActionWriter,
} from "convex/server";
import { ConvexError } from "convex/values";
import schema from "./schema";
import { api, internal } from "./_generated/api";
import type { Doc, Id, TableNames } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { PROGRAM as PROGRAM_A } from "./sampleProgram";
import { syncMemberships } from "./memberships";
import { blankSearch, searchAssets } from "../src/domain/faaSearch";
import { STALE_RECORD_MESSAGE } from "../src/domain/rejection";
import { DEFAULT_ASSISTANT_SETTINGS } from "../src/domain/assistantSettings";
import { DEFAULT_TRACKING_SETTINGS } from "../src/domain/tracking";
import { pngOf } from "../tests/fixtures/brandImages";
import { FILE_LINKS } from "../tests/fixtures/fileLinks";
import {
  NO_GROUP_ANSWERS,
  NO_GROUP_REFUSALS,
} from "../tests/fixtures/noGroupOutcomes";
import {
  RETIRED_BOARD_KINDS,
  retiredBoardFields,
  type RetiredBoardKind,
} from "../tests/fixtures/retiredBoardGroups";

const modules = import.meta.glob([
  "./**/*.ts",
  "./_generated/*.js",
  "!./**/*.test.ts",
  "!./**/*.d.ts",
]);
const sources = import.meta.glob<string>(
  ["./**/*.ts", "!./**/*.test.ts", "!./**/*.d.ts", "!./_generated/**"],
  { query: "?raw", import: "default" },
);
// The definition, which also serves the session's snapshot, and the tool
// layer's identityViewer, which reads the account again before calling it.
const IDENTITY_SNAPSHOT_FILES = ["./assistantTools.ts", "./operations.ts"];
const TABLES = Object.keys(schema.tables) as TableNames[];
const STORAGE = "_storage";
const PROGRAM_B = "program-b";
const IN_A = { programUuid: PROGRAM_A };
const B_AIRCRAFT = "b-aircraft-1";
const ROOT_EMAIL = "root@example.test";
const ALICE_EMAIL = "alice@example.test";
const SESSION_MS = 86_400_000;
// sampleProgram.attach files exactly one example PDF per sample aircraft.
const SAMPLE_PDFS = 4;
const PDF = "%PDF-1.4";
const PDF_TYPE = "application/pdf";
const PDF_FILE = {
  name: "file.pdf",
  type: PDF_TYPE,
  bytes: new TextEncoder().encode(PDF).buffer,
};
const PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]).buffer;
// A well-formed base64 SHA-256; no file is ever uploaded against it.
const SHA256 = `${"A".repeat(43)}=`;
const NEW_ACCOUNT = {
  email: "new@example.test",
  name: "New User",
  password: "correct horse battery staple",
};
const CORRECTION_UUID = "33333333-3333-4333-8333-333333333333";
const COMPLIANCE_ENTRY = {
  uuid: "22222222-2222-4222-8222-222222222222",
  taskUuid: "44444444-4444-4444-8444-444444444444",
  date: "2026-01-02",
  hours: 1,
  cycles: null,
  method: "Inspected",
  serviceBulletin: "",
  terminatedBy: "",
  workOrderUuid: "",
  mechanic: "A. Mechanic",
  certificate: "A&P 123",
  evidence: "Logbook page 4",
  recordedAt: 0,
  recordedBy: "",
};
const ADDRESS_UUID = "11111111-1111-4111-8111-111111111111";
const ADDRESS = {
  organization: "A depot",
  street: "1 Main St",
  street2: "",
  city: "Town",
  region: "TX",
  postalCode: "75001",
  country: "United States",
  contactName: "Alice",
  email: ALICE_EMAIL,
  phone: "555-555-0100",
  confirmed: false,
};
const FLIGHT = {
  startTime: "2026-01-01T10:00:00Z",
  hobbsOn: 3600,
  landings: 1,
  cycles: 1,
  origin: "AAA",
  destination: "BBB",
  operation: "Private (Part 91)",
  flightRules: "VFR",
  remarks: "",
  discrepancy: "",
} as const;

const AIRCRAFT_DENIED = "You do not have permission for this aircraft.";
const MAINTENANCE = "Aircraft maintenance permission required.";
const FLIGHT_PERMISSION = "Aircraft flight permission required.";
const FLIGHT_NOT_FOUND = "Flight not found.";
const WORK_ORDER_NOT_FOUND = "Work order not found.";
const MANUAL_MAINTENANCE = "Maintenance access is required.";
const WORK_ORDER_DENIED = "Work order maintenance access denied.";
const CHECKLIST_DENIED = "Checklist editing permission denied.";
const PERMISSION_DENIED = "Permission denied.";
const INVENTORY_ACCESS =
  "Maintenance access to this Flight Program's inventory is required.";
const LICENSE_OWNER =
  "Only the account owner or an administrator may access license records.";
const APPROVER_ONLY =
  "Only a system administrator, or a Flight Program administrator of the member's program, may approve their certificates, and nobody their own.";
const STALE_PROGRAM =
  "Flight Program changed. Reopen the form in the correct program.";
const ADMIN = "Administrator permission required.";
const FOREIGN_GROUP =
  "Users can only be assigned groups in this Flight Program.";
const STALE_RECORD =
  "This record was changed by someone else. Review the differences.";
const RECORD_TAKEN = "Record belongs to another Flight Program.";
const PO_NOT_FOUND = "PO not found.";
const HISTORY_NOT_FOUND = "History not found.";
const GROUP_NOT_FOUND = "Permission group not found.";
const ATTACHMENT_NOT_FOUND = "Attachment not found.";
const DOCUMENT_NOT_FOUND = "Document not found.";
const LICENSE_COPY_NOT_FOUND = "License copy not found.";
const EVIDENCE_NOT_FOUND = "Evidence not found.";
const NO_SESSION = "An active account and session are required.";
const TRACKING_DENIED =
  "You do not have permission to see tracking for this aircraft.";
// Stands in for a sealed key: no case may get as far as opening it.
const SEALED_PLACEHOLDER = "enc:v2:not-a-real-sealed-key";

type Kind = "query" | "mutation" | "action";
type Convex = TestConvex<typeof schema>;
type Client = ReturnType<Convex["withIdentity"]>;
type Outcome = { refused: string } | { returned: unknown };
type Dump = Record<string, string>;
type FirstRows = { [T in TableNames]: Doc<T> };
type ProgramA = Awaited<ReturnType<typeof readProgramA>>;
type ArgsOf<F extends FunctionReference<Kind>> = NoInfer<
  (a: ProgramA, me: Id<"users">) => FunctionArgs<F>
>;

/** A stored record's JSON; cases send it back whole or read its version. */
interface Payload {
  uuid: string;
  version: number;
  [field: string]: unknown;
}

/** One call on A by someone working in B, and the answer it must get. */
interface Case {
  /** The function as `module:name`, the form the coverage check lists. */
  fn: string;
  kind: Kind;
  /** What of A's the call aims at; completes the test name. */
  target: string;
  call: (client: Client, a: ProgramA, me: Id<"users">) => Promise<unknown>;
  expected: Outcome;
  /** A member of A may make this call legitimately; only outsiders try. */
  outsiderOnly?: boolean;
}

/** A call not yet pinned: `refuses` or `returns` completes the case. */
interface Attempt {
  refuses: (message: string) => Case;
  returns: (value: unknown) => Case;
}

// Public functions that reach no Flight Program record, and why.
const NOT_PROGRAM_SCOPED: Record<string, string> = {
  "fileTokens:serve":
    "Serves only a file named by a signed link that fileLinks:links issued; the issuing call is attacked.",
  "fileTokens:preflight":
    "Answers a CORS preflight with fixed headers; it reads no record and serves no file.",
  "auth:signIn": "Convex Auth's sign-in; the caller has no session yet.",
  "auth:signOut": "Convex Auth; ends the caller's own session.",
  "auth:isAuthenticated": "Convex Auth; answers for the caller's own session.",
  "operations:signedInUser": "Returns the caller's own user id.",
  "admin:saveLogbookPhrases": "Writes the caller's own logbook phrases.",
  "admin:saveReleaseStatements": "Writes the caller's own release statements.",
  "alerts:setEmailPreference": "Writes the caller's own alert-email choice.",
  "urgentAlerts:setUrgentEmailPreference":
    "Writes the caller's own urgent-alert email choice.",
  "pushSubscriptions:publicKey":
    "Returns the deployment's public push key, the same for everyone.",
  "pushSubscriptions:held": "Answers for the caller's own device only.",
  "alerts:emailEnabled":
    "Says whether the deployment sends email, the same for everyone.",
  "installProfile:get":
    "Install-wide settings every member reads; takes no program and gives every role the same answer.",
  "setupCode:status":
    "Says whether the install is open for its first administrator, the same for everyone; the caller has no session yet.",
  "setupCode:claim":
    "Creates the first administrator with the one-time setup code, and answers closed once any account exists, so no Flight Program record can exist yet.",
  "assistantSettings:availability":
    "Whether Ask AI is on and its provider's id, off for accounts admission refuses by role; takes no program, reads no Flight Program record (only the caller's groups and the program list, for that role check), and returns no address, model, price, cap, spend or key.",
  "organization:save": "Install-wide setting; system administrators only.",
  "organization:get":
    "The install's one organization, contact included; system administrators only.",
  "emailSettings:status":
    "Install-wide email settings, system administrators only; never the key.",
  "emailSettings:save":
    "Install-wide email settings, system administrators only; never the key.",
  "emailSettings:sendTest":
    "Install-wide email settings, system administrators only; never the key.",
  "emailSettings:remove":
    "Install-wide email settings, system administrators only; never the key.",
  "branding:command": "Install-wide setting; system administrators only.",
  "branding:get":
    "The install's one branding with its version and damage flag; system administrators only.",
  "branding:upload":
    "Install-wide public images; system administrators only, refused before anything is stored.",
  "branding:removeImage":
    "Install-wide public images; system administrators only, refused before anything is deleted.",
  "branding:images":
    "Install-wide public images and who changed them; system administrators only.",
  "legalTexts:published":
    "Public by design: a published privacy notice or terms of use, without who published it.",
  "legalTexts:versions":
    "Install-wide legal texts, system administrators only.",
  "legalTexts:publish": "Install-wide legal texts, system administrators only.",
  "gettingStarted:facts":
    "Install-wide setup progress, system administrators only.",
  "gettingStarted:setHidden":
    "Install-wide setup progress, system administrators only.",
  "passwordChange:changeMyPassword":
    "Changes the caller's own password; it takes no user id (passwordChange.test.ts).",
  "mcp:serve":
    "Serves one MCP message to the holder of a personal access token, over exactly that owner's scoped snapshot; what it reads is pinned in mcp.test.ts.",
  "mcp:refuseMethod": "Answers GET and DELETE with 405; it reads nothing.",
  "mcpTokens:list": "Lists the caller's own MCP tokens, never a token or hash.",
  "mcpTokens:create":
    "Creates a token for the caller's own account; what it reads is pinned in mcp.test.ts.",
  "mcpTokens:revoke":
    "Revokes only the caller's own token; anyone else's reads as not found (mcpTokens.test.ts).",
};
const HISTORY_LISTS = [
  api.history.flights,
  api.history.discrepancies,
  api.history.workOrders,
  api.history.partsRequests,
  api.history.flightPlans,
];
const EMPTY_HISTORY_PAGE = {
  records: {
    flights: [],
    discrepancies: [],
    workOrders: [],
    taskCards: [],
    archivedTaskCards: [],
    costs: [],
    flightPlans: [],
    partsRequests: [],
    purchaseOrders: [],
    partsRequestPurchases: [],
  },
  members: [],
  isDone: true,
  continueCursor: null,
};
const EXPIRING_UUID = "22222222-2222-4222-8222-222222222222";
const PUSH_SUBSCRIPTION = {
  endpoint: "https://fcm.googleapis.com/fcm/send/b-device",
  keys: { p256dh: "p".repeat(87), auth: "a".repeat(22) },
};

const REFUSAL_OF: Record<string, string> = Object.fromEntries(
  Object.entries(NO_GROUP_REFUSALS).flatMap(([message, fns]) =>
    fns.map((fn) => [fn, message]),
  ),
);
// The snapshot lists of a member with no program: every one empty.
const EMPTY_LISTS = {
  aircraft: [],
  flights: [],
  discrepancies: [],
  inspections: [],
  audit: [],
  programs: [],
  management: [],
  workOrders: [],
  costs: [],
};
const EMPTY_VIEW = expect.objectContaining({ ...EMPTY_LISTS, groups: [] });

const CASES: Case[] = [
  callQuery(api.operations.snapshot, "its own snapshot", () => ({})).returns(
    expect.objectContaining({ activeProgramUuid: PROGRAM_B }),
  ),
  callMutation(api.operations.submit, "a flight on A's aircraft", (a, me) => ({
    operation: buildFlight(me, a.row.aircraft.uuid),
  })).refuses(AIRCRAFT_DENIED),
  callMutation(api.operations.submit, "a flight under A's plan", (a, me) => ({
    operation: buildFlight(me, B_AIRCRAFT, a.row.flightPlans.uuid),
  })).refuses("Flight plan is unavailable for this aircraft."),
  callMutation(api.operations.submit, "a report on A's flight", (a, me) => ({
    operation: stampB({
      kind: "discrepancy",
      uuid: crypto.randomUUID(),
      authorId: me,
      aircraftUuid: B_AIRCRAFT,
      flightUuid: a.row.flights.uuid,
      description: "Seen on A's flight.",
    }),
  })).refuses("Linked flight does not belong to this aircraft."),
  callMutation(api.operations.resolveDiscrepancy, "A's report", (a) =>
    stampB({ uuid: a.row.discrepancies.uuid, resolution: "Fixed." }),
  ).refuses(AIRCRAFT_DENIED),
  callMutation(api.operations.deferDiscrepancy, "A's report", (a) =>
    sendInB({
      uuid: a.row.discrepancies.uuid,
      foundOn: "2026-01-01",
      deferredOn: "2026-01-01",
      deferral: { type: "mel", melItem: "1", category: "C", placard: "Inop" },
    }),
  ).refuses(AIRCRAFT_DENIED),
  callMutation(api.operations.saveDiscrepancyParts, "A's report", (a) =>
    stampB({
      uuid: a.row.discrepancies.uuid,
      version: a.row.discrepancies.partsVersion ?? 0,
      payload: "[]",
    }),
  ).refuses(PERMISSION_DENIED),
  callMutation(api.operations.reviewFlight, "A's flight", (a) =>
    buildReview(a.row.flights, a.row.aircraft.uuid),
  ).refuses(AIRCRAFT_DENIED),
  callMutation(api.operations.reviewFlight, "A's flight, as B's", (a) =>
    buildReview(a.row.flights, B_AIRCRAFT),
  ).refuses("Flight not found."),
  callMutation(api.workOrders.save, "templates into A's work order", (a) =>
    sendInB({ action: "copyTemplates", ...readVersion(a.row.workOrders) }),
  ).refuses(WORK_ORDER_DENIED),
  callMutation(api.workOrders.save, "A's work order uuid on B's", (a) =>
    sendInB({
      action: "save",
      uuid: a.row.workOrders.uuid,
      version: 0,
      fields: { ...parsePayload(a.row.workOrders), aircraftUuid: B_AIRCRAFT },
      componentUuids: [],
      tasks: [],
    }),
  ).refuses(WORK_ORDER_DENIED),
  callMutation(api.workOrders.removeFile, "A's work order file", (a) =>
    stampB({ id: a.row.workOrderFiles._id }),
  ).refuses(ATTACHMENT_NOT_FOUND),
  callAction(api.workOrders.upload, "A's work order", (a) =>
    stampB({ workOrderUuid: a.row.workOrders.uuid, ...PDF_FILE }),
  ).refuses(WORK_ORDER_NOT_FOUND),
  callMutation(api.workOrderCopies.resume, "A's work order", (a) => ({
    workOrderUuid: a.row.workOrders.uuid,
    programUuid: PROGRAM_B,
  })).refuses(WORK_ORDER_DENIED),
  callMutation(api.costs.execute, "a cost on A's work order", (a) =>
    sendInB(
      buildCommand("other.add", {
        workOrderUuid: a.row.workOrders.uuid,
        entry: {
          uuid: crypto.randomUUID(),
          date: "2026-01-01",
          description: "Hangar fee",
          amountCents: 100,
        },
      }),
    ),
  ).refuses("Work order not found."),
  callMutation(api.taskCards.save, "a signature on A's job card", (a) =>
    sendInB({
      action: "sign",
      kind: "technician",
      ...readVersion(a.row.taskCards),
    }),
  ).refuses("Job card maintenance access denied."),
  callMutation(api.taskCards.save, "A's job card uuid on B's", (a) =>
    sendInB({
      action: "save",
      uuid: a.row.taskCards.uuid,
      version: 0,
      fields: {
        ...parsePayload(a.row.taskCards),
        aircraftUuid: B_AIRCRAFT,
        workOrderUuid: "",
        workTaskUuid: "",
        inspectionUuid: "",
        componentUuid: "",
      },
    }),
  ).refuses(RECORD_TAKEN),
  callMutation(api.taskCards.removeEvidence, "A's job card evidence", (a) =>
    stampB({ id: a.row.taskEvidence._id }),
  ).refuses(EVIDENCE_NOT_FOUND),
  callAction(api.taskCards.upload, "evidence on A's job card", (a) =>
    stampB({
      taskCardUuid: a.row.taskCards.uuid,
      category: "supporting-document",
      ...PDF_FILE,
    }),
  ).refuses(
    "Maintenance access to this aircraft and an unarchived job card are required.",
  ),
  callMutation(api.taskImports.save, "job cards into A's inspection", (a) =>
    sendInB({
      csv: "Item,Instruction\n1,Inspect",
      targetKind: "inspection",
      targetUuid: a.row.inspections.uuid,
      targetVersion: a.row.inspections.version ?? 0,
      reviewed: true,
    }),
  ).refuses("Target is unavailable or maintenance access is denied."),
  callMutation(api.management.execute, "A's stock item", (a) =>
    sendInB(buildCommand("record.save", { record: a.stock })),
  ).refuses("Use an explicit Flight Program transfer."),
  callMutation(api.management.execute, "A's stock item, as B's", (a) =>
    sendInB(
      buildCommand("record.save", {
        record: stampB({ ...a.stock, version: 0 }),
      }),
    ),
  ).refuses("Storage location must belong to this Flight Program."),
  callMutation(api.management.execute, "A's inspection", (a) =>
    sendInB(
      buildCommand("inspection.save", {
        record: stripSystemFields(a.row.inspections),
      }),
    ),
  ).refuses(PERMISSION_DENIED),
  callMutation(api.inventoryFiles.remove, "A's stock file", (a) =>
    stampB({ id: a.row.inventoryFiles._id }),
  ).refuses(ATTACHMENT_NOT_FOUND),
  callAction(api.inventoryFiles.upload, "a file on A's stock", (a) =>
    stampB({ stockUuid: a.row.inventoryFiles.stockUuid, ...PDF_FILE }),
  ).refuses(INVENTORY_ACCESS),
  callMutation(api.purchaseOrders.execute, "A's purchase order", (a) =>
    sendInB(buildCancel(a.row.purchaseOrders)),
  ).refuses("Purchase order not found."),
  callQuery(api.purchaseOrders.files, "A's purchase order", (a) =>
    stampB({ poUuid: a.row.purchaseOrders.uuid }),
  ).refuses(PO_NOT_FOUND),
  callMutation(api.poFiles.remove, "A's purchase order file", (a) =>
    stampB({ id: a.row.poFiles._id }),
  ).refuses(ATTACHMENT_NOT_FOUND),
  callMutation(FILE_LINKS, "a link to A's purchase order file", (a) =>
    stampB({ files: [{ kind: "poFile", id: a.row.poFiles._id }] }),
  ).returns([null]),
  callAction(api.poFiles.upload, "a file on A's purchase order", (a) =>
    stampB({ poUuid: a.row.purchaseOrders.uuid, ...PDF_FILE }),
  ).refuses(PO_NOT_FOUND),
  callQuery(api.aircraftSpruce.orders, "A's purchase order", (a) =>
    stampB({ poUuid: a.row.purchaseOrders.uuid }),
  ).returns(null),
  callAction(api.aircraftSpruceActions.sync, "A's purchase order", (a) =>
    stampB({ poUuid: a.row.purchaseOrders.uuid, order: "" }),
  ).refuses("PO not found in this Flight Program."),
  callMutation(api.partsRequests.execute, "A's parts request", (a) =>
    sendInB(buildCancel(a.row.partsRequests)),
  ).refuses("Request changed. Reopen it before saving."),
  callMutation(api.airworthiness.save, "A's AD", (a) =>
    sendInB({ kind: "save", record: parsePayload(a.row.airworthiness) }),
  ).refuses(MAINTENANCE),
  callMutation(
    api.airworthiness.save,
    "a correction of A's AD compliance",
    (a) =>
      sendInB({
        kind: "correct",
        uuid: a.row.airworthiness.uuid,
        version: 1,
        corrects: COMPLIANCE_ENTRY.uuid,
        reason: "Hours copied from the wrong page",
        entry: { ...COMPLIANCE_ENTRY, uuid: CORRECTION_UUID },
      }),
  ).refuses("AD not found."),
  callMutation(api.checklists.save, "A's checklist", (a) =>
    sendInB(buildChecklistSave(a, {})),
  ).refuses(CHECKLIST_DENIED),
  callMutation(api.checklists.save, "A's checklist, as B's", (a) =>
    sendInB(buildChecklistSave(a, stampB({ aircraftUuid: "" }))),
  ).refuses(CHECKLIST_DENIED),
  callMutation(api.flightPlans.save, "A's flight plan", (a) =>
    sendInB(buildPlanSave(a, {})),
  ).refuses(AIRCRAFT_DENIED),
  callMutation(api.flightPlans.save, "A's plan uuid on B's aircraft", (a) =>
    sendInB(buildPlanSave(a, { aircraftUuid: B_AIRCRAFT, version: 0 })),
  ).refuses("Plan ID already used."),
  callMutation(api.inspectionTemplates.save, "A's template", (a) =>
    sendInB([parsePayload(a.row.inspectionTemplates)]),
  ).refuses("Template belongs to another Flight Program."),
  callMutation(api.inspectionTemplates.remove, "A's template", (a) =>
    sendInB({
      templates: [readVersion(a.row.inspectionTemplates)],
      taskCards: [],
    }),
  ).refuses(
    "A selected template is unavailable in this Flight Program. Refresh the list.",
  ),
  callMutation(api.inspectionTemplates.activate, "A's template on B's", (a) =>
    sendInB({
      templateUuid: a.row.inspectionTemplates.uuid,
      templateVersion: readVersion(a.row.inspectionTemplates).version,
      targetUuid: B_AIRCRAFT,
      mode: "recurring",
      description: "Annual",
      reviewed: true,
    }),
  ).refuses("Template is unavailable in this Flight Program."),
  callMutation(api.componentTemplates.save, "A's template uuid, as B's", (a) =>
    sendInB(stampB({ ...parsePayload(a.row.componentTemplates), version: 0 })),
  ).refuses(RECORD_TAKEN),
  callMutation(api.componentTemplates.apply, "A's template on B's", (a) =>
    sendInB({
      templateUuid: a.row.componentTemplates.uuid,
      version: readVersion(a.row.componentTemplates).version,
      aircraftUuid: B_AIRCRAFT,
      rowIds: ["1"],
    }),
  ).refuses("Template and aircraft maintenance access required."),
  callQuery(api.engineTrends.list, "A's aircraft", (a) =>
    stampB({ aircraftUuid: a.row.aircraft.uuid }),
  ).refuses("Aircraft read permission required."),
  callMutation(api.engineTrends.execute, "A's aircraft", (a) => ({
    aircraftUuid: a.row.aircraft.uuid,
    ...sendInB({ action: "remove", uuid: crypto.randomUUID() }),
  })).refuses(MAINTENANCE),
  callMutation(api.faa.command, "an AD check of A's aircraft", (a) =>
    sendInB({ kind: "check", aircraftUuid: a.row.aircraft.uuid }),
  ).refuses(MAINTENANCE),
  callAction(api.faaSearch.search, "an AD search on A's aircraft", (a) =>
    sendInB(buildSearch(a.row.aircraft)),
  ).refuses(MAINTENANCE),
  callMutation(api.fleet.save, "A's aircraft", (a) =>
    sendInB(buildCommand("aircraft.save", { aircraft: copyAircraft(a, {}) })),
  ).refuses(STALE_RECORD_MESSAGE),
  callMutation(api.fleet.save, "A's aircraft uuid, as new", (a) =>
    sendInB(
      buildCommand("aircraft.save", {
        aircraft: copyAircraft(a, { registration: "N0NEW", version: 0 }),
      }),
    ),
  ).refuses("Aircraft belongs to another Flight Program."),
  callMutation(api.fleet.save, "A's program", (a) =>
    sendInB(
      buildCommand("program.save", {
        program: { ...stripSystemFields(a.row.programs), name: "Renamed by B" },
      }),
    ),
  ).refuses(ADMIN),
  callMutation(api.programs.transfer, "A's aircraft", (a) =>
    stampB({
      kind: "aircraft",
      uuid: a.row.aircraft.uuid,
      destination: PROGRAM_B,
      reason: "Ours now.",
    }),
  ).refuses("System administrator required for Flight Program transfers."),
  {
    ...callMutation(api.programs.select, "program A", () => IN_A).refuses(
      "Flight Program access denied.",
    ),
    outsiderOnly: true,
  },
  callMutation(FILE_LINKS, "a link to A's manual", (a) =>
    stampB({ files: [{ kind: "manual", id: a.row.manuals.uuid }] }),
  ).returns([null]),
  callMutation(api.manuals.rename, "A's manual", (a) =>
    stampB({ uuid: a.row.manuals.uuid, title: "Renamed by B" }),
  ).refuses(MANUAL_MAINTENANCE),
  callMutation(api.manuals.edit, "A's manual", (a) =>
    stampB({ uuid: a.row.manuals.uuid, payload: "{}" }),
  ).refuses(MANUAL_MAINTENANCE),
  callMutation(api.manuals.setApplicability, "A's manual", (a) =>
    stampB({ uuid: a.row.manuals.uuid, payload: "{}" }),
  ).refuses(MANUAL_MAINTENANCE),
  callMutation(api.manuals.beginUpload, "a manual for A's aircraft", (a) => ({
    sha256: SHA256,
    ...sendInB(describeManual(a.row.aircraft.uuid)),
  })).refuses("Maintenance access is required to upload a manual."),
  callAction(api.manuals.finishUpload, "Alice's upload of A's file", (a) =>
    stampB({
      ticket: a.row.manualUploads._id,
      storageId: a.row.manuals.storageId,
    }),
  ).refuses("Upload expired. Please upload again."),
  callAction(api.aircraftPhotos.upload, "A's aircraft", (a) =>
    stampB({
      aircraftUuid: a.row.aircraft.uuid,
      type: "image/png",
      bytes: PNG_BYTES,
    }),
  ).refuses(MAINTENANCE),
  callMutation(api.aircraftPhotos.remove, "A's aircraft photo", (a) =>
    stampB({ aircraftUuid: a.row.aircraft.uuid }),
  ).refuses(MAINTENANCE),
  callMutation(api.aircraftFiles.archive, "A's Form 337", (a) =>
    stampB({ id: a.row.aircraftFiles._id, reason: "Superseded." }),
  ).refuses(DOCUMENT_NOT_FOUND),
  callMutation(FILE_LINKS, "a link to A's Form 337", (a) =>
    stampB({ files: [{ kind: "aircraftFile", id: a.row.aircraftFiles._id }] }),
  ).returns([null]),
  callAction(api.aircraftFiles.upload, "a Form 337 on A's aircraft", (a) =>
    stampB({
      aircraftUuid: a.row.aircraft.uuid,
      category: "form-337",
      ...PDF_FILE,
    }),
  ).refuses(MAINTENANCE),
  callAction(api.aircraftFiles.upload, "a photo of A's flight line", (a) =>
    stampB({
      aircraftUuid: a.row.aircraft.uuid,
      category: "logbook-page",
      linkedKind: "flight",
      linkedUuid: a.row.flights.uuid,
      ...PDF_FILE,
    }),
  ).refuses(FLIGHT_PERMISSION),
  // B may write its own aircraft, but A's records are not on it.
  callAction(
    api.aircraftFiles.upload,
    "a photo filing A's flight on B's aircraft",
    (a) =>
      stampB({
        aircraftUuid: B_AIRCRAFT,
        category: "logbook-page",
        linkedKind: "flight",
        linkedUuid: a.row.flights.uuid,
        ...PDF_FILE,
      }),
  ).refuses(FLIGHT_NOT_FOUND),
  callAction(
    api.aircraftFiles.upload,
    "a photo filing A's work order on B's aircraft",
    (a) =>
      stampB({
        aircraftUuid: B_AIRCRAFT,
        category: "logbook-page",
        linkedKind: "work-order",
        linkedUuid: a.row.workOrders.uuid,
        ...PDF_FILE,
      }),
  ).refuses(WORK_ORDER_NOT_FOUND),
  callQuery(api.auditHistory.page, "A's work order history", (a) =>
    stampB({ entityUuid: a.row.workOrders.uuid, cursor: null, numItems: 50 }),
  ).refuses(HISTORY_NOT_FOUND),
  callQuery(api.auditHistory.page, "A's aircraft history", (a) =>
    stampB({ aircraftUuid: a.row.aircraft.uuid, cursor: null, numItems: 50 }),
  ).refuses(HISTORY_NOT_FOUND),
  callQuery(api.auditHistory.page, "its own history", () =>
    stampB({ cursor: null, numItems: 50 }),
  ).returns(expect.objectContaining({ page: [] })),
  callQuery(api.auditHistory.summary, "its own week", () =>
    stampB({ from: "2026-01-01", to: "2026-12-31" }),
  ).returns(expect.objectContaining({ truncated: false })),
  ...HISTORY_LISTS.flatMap((list) => [
    callQuery(list, "A's aircraft", (a) =>
      stampB({ aircraftUuid: a.row.aircraft.uuid, cursor: null, numItems: 50 }),
    ).refuses(HISTORY_NOT_FOUND),
    callQuery(list, "its own older history", () =>
      stampB({ cursor: null, numItems: 50 }),
    ).returns(EMPTY_HISTORY_PAGE),
  ]),
  callQuery(api.history.purchaseOrders, "its own older orders", () =>
    stampB({ cursor: null, numItems: 50 }),
  ).returns(EMPTY_HISTORY_PAGE),
  callQuery(api.history.purchaseOrders, "older orders in program A", () =>
    stampA({ cursor: null, numItems: 50 }),
  ).refuses(STALE_PROGRAM),
  callQuery(api.history.workOrder, "A's work order", (a) =>
    stampB({ uuid: a.row.workOrders.uuid }),
  ).refuses(HISTORY_NOT_FOUND),
  callQuery(
    api.history.records,
    "A's report, job card, plan, request and order",
    (a) =>
      stampB({
        discrepancyUuids: [a.row.discrepancies.uuid],
        taskCardUuids: [a.row.taskCards.uuid],
        flightPlanUuids: [a.row.flightPlans.uuid],
        partsRequestUuids: [a.row.partsRequests.uuid],
        purchaseOrderUuids: [a.row.purchaseOrders.uuid],
      }),
  ).returns({
    discrepancies: [],
    taskCards: [],
    archivedTaskCards: [],
    flights: [],
    members: [],
    partsRequests: [],
    purchaseOrders: [],
    partsRequestPurchases: [],
  }),
  callQuery(api.history.records, "A's report in program A", (a) =>
    stampA({
      discrepancyUuids: [a.row.discrepancies.uuid],
      taskCardUuids: [],
      flightPlanUuids: [],
    }),
  ).refuses(STALE_PROGRAM),
  callQuery(api.history.flightsInRange, "A's aircraft", (a) =>
    stampB({ aircraftUuid: a.row.aircraft.uuid, from: 0, to: Date.now() }),
  ).refuses(HISTORY_NOT_FOUND),
  callQuery(api.history.flightsInRange, "its own aircraft", () =>
    stampB({ aircraftUuid: B_AIRCRAFT, from: 0, to: Date.now() }),
  ).returns({ flights: [], members: [] }),
  callQuery(api.history.costReport, "A's aircraft's costs", (a) =>
    stampB({
      aircraftUuid: a.row.aircraft.uuid,
      from: "2026-01-01",
      to: "2026-12-31",
    }),
  ).refuses(HISTORY_NOT_FOUND),
  callQuery(api.history.costReport, "A's aircraft's costs in program A", (a) =>
    stampA({
      aircraftUuid: a.row.aircraft.uuid,
      from: "2026-01-01",
      to: "2026-12-31",
    }),
  ).refuses(STALE_PROGRAM),
  callQuery(api.alerts.readKeys, "program A", () => IN_A).refuses(
    STALE_PROGRAM,
  ),
  callMutation(api.alerts.markRead, "program A", () =>
    stampA({ keys: ["inspection-due"] }),
  ).refuses(STALE_PROGRAM),
  callMutation(api.alerts.forgetRead, "program A", () =>
    stampA({ keys: ["inspection-due"] }),
  ).refuses(STALE_PROGRAM),
  callMutation(api.expiringItems.save, "A's expiring date", (a) =>
    sendInB({
      action: "archive",
      uuid: a.row.expiringItems.uuid,
      version: readVersion(a.row.expiringItems).version,
    }),
  ).refuses("Expiring date not found."),
  callMutation(api.expiringItems.save, "A's expiring date uuid, as B's", (a) =>
    sendInB({
      action: "save",
      item: {
        ...parsePayload(a.row.expiringItems),
        programUuid: PROGRAM_B,
        version: 0,
      },
    }),
  ).refuses(RECORD_TAKEN),
  callMutation(api.expiringItems.save, "a system-wide expiring date", () =>
    sendInB({
      action: "save",
      item: {
        uuid: crypto.randomUUID(),
        kind: "secret",
        label: "Deployment secret",
        expiresOn: "2030-01-01",
        version: 0,
      },
    }),
  ).refuses(ADMIN),
  callMutation(api.pushSubscriptions.subscribe, "program A", () =>
    stampA(PUSH_SUBSCRIPTION),
  ).refuses(STALE_PROGRAM),
  callMutation(api.pushSubscriptions.unsubscribe, "program A", () =>
    stampA({ endpoint: PUSH_SUBSCRIPTION.endpoint }),
  ).refuses(STALE_PROGRAM),
  callQuery(api.savedAddresses.list, "program A", () => IN_A).refuses(
    STALE_PROGRAM,
  ),
  callMutation(api.savedAddresses.save, "A's saved address", () =>
    sendInB({ uuid: ADDRESS_UUID, version: 1, name: "B's", address: ADDRESS }),
  ).refuses("Address not found in this Flight Program."),
  callAction(api.addressVerification.lookup, "program A", () =>
    stampA({ payload: JSON.stringify(ADDRESS) }),
  ).refuses(STALE_PROGRAM),
  callQuery(api.aircraftSpruce.status, "program A", () => IN_A).refuses(
    STALE_PROGRAM,
  ),
  callMutation(api.aircraftSpruce.disconnect, "program A", () =>
    stampA({ version: 0 }),
  ).refuses(STALE_PROGRAM),
  callAction(api.aircraftSpruceActions.link, "program A", () =>
    stampA({
      version: 0,
      userid: "b-buyer",
      password: "not-a-real-password",
      apikey: "not-a-real-key",
      currency: "USD",
    }),
  ).refuses(STALE_PROGRAM),
  callAction(
    api.aircraftSpruceActions.refresh,
    "program A",
    () => IN_A,
  ).refuses(STALE_PROGRAM),
  callAction(api.aircraftSpruceActions.search, "program A", () =>
    stampA({ search: "filter" }),
  ).refuses(STALE_PROGRAM),
  callAction(api.tracking.locate, "A's aircraft", (a) =>
    stampB({ aircraftUuid: a.row.aircraft.uuid }),
  ).refuses(TRACKING_DENIED),
  callAction(api.tracking.locate, "program A", (a) =>
    stampA({ aircraftUuid: a.row.aircraft.uuid }),
  ).refuses(STALE_PROGRAM),
  callAction(api.assistant.ask, "program A's questions", () =>
    stampA({ question: "Which aircraft are due?" }),
  ).refuses(STALE_PROGRAM),
  callAction(api.tracking.route, "A's flight", (a) =>
    stampB({ flightUuid: a.row.flights.uuid }),
  ).refuses(FLIGHT_NOT_FOUND),
  callAction(api.trackingFleet.refresh, "A's aircraft", (a) =>
    stampB({ aircraftUuids: [B_AIRCRAFT, a.row.aircraft.uuid] }),
  ).refuses(TRACKING_DENIED),
  {
    ...callQuery(api.trackingFleet.positions, "A's fleet", () => ({})).returns([
      expect.objectContaining({
        registration: "N0B",
        program: "Program B",
      }),
    ]),
    outsiderOnly: true,
  },
  callQuery(api.groupDeletion.preview, "A's administrators", (a) =>
    stampB({ id: a.adminGroup }),
  ).refuses(GROUP_NOT_FOUND),
  callMutation(api.groupDeletion.remove, "A's administrators", (a) =>
    stampB({ id: a.adminGroup, expected: "Administrators" }),
  ).refuses(GROUP_NOT_FOUND),
  callMutation(api.admin.saveGroup, "A's administrators, into B", (a) =>
    stampB({
      id: a.adminGroup,
      name: "Admins",
      aircraftIds: [],
      permissions: ["read"],
    }),
  ).refuses("A permission group cannot be moved to another Flight Program."),
  callMutation(api.admin.saveGroup, "a B group over A's aircraft", (a) =>
    stampB({
      name: "Reach",
      aircraftIds: [a.row.aircraft.uuid],
      permissions: ["read"],
    }),
  ).refuses("Group aircraft must belong to its Flight Program."),
  callMutation(api.programUsers.updateAccess, "itself, into A", (a, me) =>
    stampB({ userId: me, groupIds: [a.adminGroup], remove: false }),
  ).refuses(FOREIGN_GROUP),
  callMutation(api.programUsers.addExisting, "Alice, into A", (a) =>
    stampB({ email: ALICE_EMAIL, groupIds: [a.adminGroup] }),
  ).refuses(FOREIGN_GROUP),
  callAction(api.programUsers.create, "an account in A", (a) =>
    stampB({ ...NEW_ACCOUNT, groupIds: [a.adminGroup] }),
  ).refuses(FOREIGN_GROUP),
  callQuery(api.certifications.list, "Alice's licenses", (a) => ({
    userId: a.alice,
  })).refuses(LICENSE_OWNER),
  callMutation(api.certifications.save, "Alice's licenses", (a) => ({
    userId: a.alice,
    payload: "[]",
  })).refuses(LICENSE_OWNER),
  callMutation(FILE_LINKS, "a link to Alice's license copy", (a) =>
    stampB({
      files: [{ kind: "certificationFile", id: a.row.certificationFiles._id }],
    }),
  ).returns([null]),
  callMutation(api.certifications.remove, "Alice's license copy", (a) => ({
    id: a.row.certificationFiles._id,
  })).refuses(LICENSE_COPY_NOT_FOUND),
  callAction(api.certifications.upload, "a license copy for Alice", (a) => ({
    userId: a.alice,
    kind: "ap",
    ...PDF_FILE,
  })).refuses(LICENSE_OWNER),
  callMutation(api.certifications.approve, "Alice's certificate", (a) =>
    stampB({
      userId: a.alice,
      certificate: JSON.stringify({
        kind: "mechanic",
        number: "1",
        issuedOn: "",
      }),
    }),
  ).refuses(APPROVER_ONLY),
  callQuery(api.certifications.awaitingApproval, "Alice's certificates", () =>
    stampB({}),
  ).returns([]),
  callMutation(api.admin.updateUser, "itself, into A", (a, me) => ({
    id: me,
    active: true,
    isAdmin: false,
    groupIds: [a.adminGroup],
  })).refuses(ADMIN),
  callAction(api.admin.createUser, "an account", () => NEW_ACCOUNT).refuses(
    ADMIN,
  ),
  callAction(api.admin.resetPassword, "Alice's password", (a) => ({
    id: a.alice,
    password: NEW_ACCOUNT.password,
  })).refuses(ADMIN),
  callMutation(api.defaultGroups.initialize, "program A", () => IN_A).refuses(
    ADMIN,
  ),
  callQuery(api.groupAudit.groupsToReview, "all groups", () => ({})).refuses(
    ADMIN,
  ),
  callQuery(api.backups.latestOffsiteCopy, "backups", () => ({})).refuses(
    ADMIN,
  ),
  callQuery(api.addressVerification.status, "the key", () => ({})).refuses(
    ADMIN,
  ),
  callAction(api.addressVerification.setKey, "the key", () => ({
    key: "not-a-real-key",
    version: 0,
  })).refuses(ADMIN),
  callAction(api.trackingSettings.replaceKey, "the tracking key", () => ({
    provider: "flightaware",
    key: "not-a-real-tracking-key",
    version: 0,
  })).refuses(ADMIN),
  callMutation(
    api.trackingSettings.saveSettings,
    "the tracking settings",
    () => ({ settings: DEFAULT_TRACKING_SETTINGS }),
  ).refuses(ADMIN),
  callQuery(
    api.assistantSettings.status,
    "the Ask AI settings",
    () => ({}),
  ).refuses(ADMIN),
  callMutation(
    api.assistantSettings.saveSettings,
    "the Ask AI settings",
    () => ({ settings: DEFAULT_ASSISTANT_SETTINGS }),
  ).refuses(ADMIN),
  callAction(api.assistantSettings.replaceKey, "the Ask AI key", () => ({
    key: "not-a-real-ask-ai-key-0001",
    version: 0,
  })).refuses(ADMIN),
  callAction(api.faaCredentials.replace, "the FAA key", () => ({
    key: "not-a-real-key",
    expiresOn: "2099-01-01",
    version: 0,
  })).refuses(ADMIN),
  callMutation(api.flightTypes.change, "the install's flight types", () => ({
    command: JSON.stringify({ action: "add", label: "Banner tow" }),
    version: 0,
  })).refuses(ADMIN),
  callMutation(api.organization.save, "the install's organization", () => ({
    organization: JSON.stringify({ name: "Hijacked" }),
    version: 0,
  })).refuses(ADMIN),
  callMutation(api.recordsTimeZone.set, "the records time zone", () => ({
    timeZone: "America/Chicago",
    reason: "Test",
    version: 0,
  })).refuses(ADMIN),
  callQuery(
    api.organization.get,
    "the organization's contact",
    () => ({}),
  ).refuses(ADMIN),
  callQuery(api.emailSettings.status, "the email settings", () => ({})).refuses(
    ADMIN,
  ),
  callAction(api.emailSettings.save, "the email key", () => ({
    apiKey: "re_test_fake_" + "a".repeat(20),
    fromAddress: "alerts@example.com",
    version: 0,
  })).refuses(ADMIN),
  callAction(api.emailSettings.sendTest, "a test email", () => ({})).refuses(
    ADMIN,
  ),
  callMutation(api.emailSettings.remove, "the email key", () => ({
    version: 0,
  })).refuses(ADMIN),
  callMutation(api.branding.command, "the install's branding", () => ({
    command: JSON.stringify({ kind: "accent", accent: "plum" }),
    version: 0,
  })).refuses(ADMIN),
  callQuery(
    api.gettingStarted.facts,
    "the install's setup progress",
    () => ({}),
  ).refuses(ADMIN),
  callMutation(
    api.gettingStarted.setHidden,
    "the Getting started list",
    () => ({
      hidden: true,
      version: 0,
    }),
  ).refuses(ADMIN),
  callAction(api.branding.upload, "the install's logo", () => ({
    kind: "logo",
    files: [{ type: "image/png", bytes: pngOf(64, 64) }],
    version: 0,
  })).refuses(ADMIN),
  callMutation(api.branding.removeImage, "a replaced logo", (a) => ({
    assetId: a.row.brandingAssets._id,
    reason: "Not ours to remove.",
    version: 0,
  })).refuses(ADMIN),
  callQuery(
    api.branding.images,
    "the install's branding images",
    () => ({}),
  ).refuses(ADMIN),
  callQuery(api.mcpSettings.status, "the MCP switch", () => ({})).refuses(
    ADMIN,
  ),
  callMutation(api.mcpSettings.save, "the MCP switch", () => ({
    enabled: true,
    version: 0,
  })).refuses(ADMIN),
];

const ATTACKERS = [
  { label: "B's program administrator", memberOfA: false },
  { label: "B's administrator who also reads A", memberOfA: true },
];

describe.each(ATTACKERS)("$label", ({ memberOfA }) => {
  let world: Awaited<ReturnType<typeof seedWorld>>;
  let before: Dump;

  beforeAll(async () => {
    world = await seedWorld(memberOfA);
    before = await dumpDatabase(world.t);
  });

  it.each(CASES.filter((c) => !(memberOfA && c.outsiderOnly)))(
    "$fn: $target",
    async ({ call, expected }) => {
      const outcome = await settle(call(world.attacker, world.a, world.me));
      expect(outcome).toEqual(expected);
      expect(findNamesOfA(outcome, world.a, memberOfA)).toEqual([]);
    },
  );

  // These two run after every case above: vitest runs a file's tests in order.
  it("changes, adds and deletes no row", async () => {
    const changed = listChanges(before, await dumpDatabase(world.t));
    expect(changed.filter((key) => !key.startsWith(STORAGE))).toEqual([]);
  });

  it("deletes no stored file and stores none", async () => {
    const changed = listChanges(before, await dumpDatabase(world.t));
    expect(changed.filter((key) => key.startsWith(STORAGE))).toEqual([]);
  });
});

// A stored retired board group grants nothing, whatever it holds: its own
// read permission (B1), program administration (B2), an owner flag naming an
// aircraft (B3) or the name of the automatic Observers group (B4). A member
// whose only group is one of them is a member with no group: every case
// settles to the recorded no-group outcome, and nothing is written.
describe.each(RETIRED_BOARD_KINDS)(
  "a member of B whose only group is the retired board group %s",
  (kind) => {
    let world: Awaited<ReturnType<typeof seedWorld>>;
    let before: Dump;

    beforeAll(async () => {
      world = await seedWorld(false, kind);
      before = await dumpDatabase(world.t);
    });

    it.each(CASES)("$fn: $target", async ({ fn, call }) => {
      const outcome = await settle(call(world.attacker, world.a, world.me));
      expect(outcome).toEqual(retiredBoardOutcome(fn, kind));
      expect(findNamesOfA(outcome, world.a, false)).toEqual([]);
    });

    it("reads a snapshot of only itself and its own group, with no program", async () => {
      const view = (await world.attacker.query(api.operations.snapshot, {}))!;
      expect(view.activeProgramUuid).toBeUndefined();
      expect(view.members.map((m) => m.id)).toEqual([world.me]);
      expect(view.tracking).toBeUndefined();
      expect(filledCollections(view)).toEqual(["groups", "members"]);
    });

    it("changes, adds and deletes no row or file", async () => {
      expect(listChanges(before, await dumpDatabase(world.t))).toEqual([]);
    });
  },
);

// A member of B who holds no group has no Flight Program, so every call that
// needs one is refused and their snapshot is empty. Characterizes current
// behaviour: this is the answer a retired board group's member must also get
// (ADR-0026), so the table in noGroupOutcomes.ts is recorded before any
// access rule changes.
describe("a member of B with no group", () => {
  let world: Awaited<ReturnType<typeof seedWorld>>;
  let before: Dump;

  beforeAll(async () => {
    world = await seedWorld(false, "none");
    before = await dumpDatabase(world.t);
  });

  it("records an answer for every case and no other function", () => {
    const recorded = [
      ...Object.values(NO_GROUP_REFUSALS).flat(),
      ...NO_GROUP_ANSWERS,
    ].sort();
    expect(recorded).toEqual([...new Set(CASES.map((c) => c.fn))].sort());
  });

  it.each(CASES)("$fn: $target", async ({ fn, call }) => {
    const outcome = await settle(call(world.attacker, world.a, world.me));
    expect(outcome).toEqual(noGroupOutcome(fn));
    expect(findNamesOfA(outcome, world.a, false)).toEqual([]);
  });

  it("reads a snapshot of only itself, with no program", async () => {
    const view = (await world.attacker.query(api.operations.snapshot, {}))!;
    expect(view.activeProgramUuid).toBeUndefined();
    expect(view.members.map((m) => m.id)).toEqual([world.me]);
    expect(view.tracking).toBeUndefined();
    expect(filledCollections(view)).toEqual(["members"]);
  });

  it("changes, adds and deletes no row or file", async () => {
    expect(listChanges(before, await dumpDatabase(world.t))).toEqual([]);
  });
});

// A member of B with maintenance permission manages B's inventory (ADR-0029)
// and nothing of A's: every read of A's stock, locations, vendors and files is
// empty and every write is refused, with the answers B's administrator gets,
// and no row or file changes. The cases above run for an administrator, whose
// refusals come from other checks first, so the inventory has its own list.
describe.each([
  { label: "a member of B with maintenance permission", readsA: false },
  {
    label: "a member of B with maintenance permission who also reads A",
    readsA: true,
  },
])("$label", ({ readsA }) => {
  let world: Awaited<ReturnType<typeof seedWorld>>;
  let before: Dump;
  let theirs: InventoryOfA;

  beforeAll(async () => {
    world = await seedWorld(readsA, "maintenance");
    theirs = await world.t.run(readInventoryOfA);
    before = await dumpDatabase(world.t);
  });

  const CASES_OF_INVENTORY: [
    string,
    (a: InventoryOfA) => Promise<unknown>,
    Outcome,
  ][] = [];
  const attack = (
    name: string,
    call: (client: Client, a: InventoryOfA) => Promise<unknown>,
    expected: Outcome,
  ) =>
    CASES_OF_INVENTORY.push([name, (a) => call(world.attacker, a), expected]);

  attack(
    "saving A's stock lot",
    (c, a) =>
      c.mutation(
        api.management.execute,
        sendInB(buildCommand("record.save", { record: a.stock })),
      ),
    { refused: "Use an explicit Flight Program transfer." },
  );
  attack(
    "saving A's location",
    (c, a) =>
      c.mutation(
        api.management.execute,
        sendInB(buildCommand("record.save", { record: a.location })),
      ),
    { refused: "Use an explicit Flight Program transfer." },
  );
  attack(
    "saving A's vendor",
    (c, a) =>
      c.mutation(
        api.management.execute,
        sendInB(buildCommand("record.save", { record: a.vendor })),
      ),
    { refused: "Use an explicit Flight Program transfer." },
  );
  attack(
    "a new lot at A's location",
    (c, a) =>
      c.mutation(
        api.management.execute,
        sendInB(
          buildCommand("record.save", {
            record: stampB({
              ...a.stock,
              uuid: crypto.randomUUID(),
              version: 0,
            }),
          }),
        ),
      ),
    { refused: "Storage location must belong to this Flight Program." },
  );
  for (const operation of ["receive", "issue", "adjust"])
    attack(
      `${operation} on A's stock lot`,
      (c, a) =>
        c.mutation(
          api.management.execute,
          sendInB(
            buildCommand("stock.move", {
              uuid: a.stock.uuid,
              version: a.stock.version,
              operation,
              quantity: 1,
            }),
          ),
        ),
      { refused: STALE_RECORD },
    );
  attack(
    "a file on A's stock lot",
    (c, a) =>
      c.action(
        api.inventoryFiles.upload,
        stampB({ stockUuid: a.stock.uuid, ...PDF_FILE }),
      ),
    { refused: INVENTORY_ACCESS },
  );
  attack(
    "a file on A's installed component",
    (c, a) =>
      c.action(
        api.inventoryFiles.upload,
        stampB({ stockUuid: a.component.uuid, ...PDF_FILE }),
      ),
    { refused: INVENTORY_ACCESS },
  );
  attack(
    "removing A's stock file",
    (c, a) => c.mutation(api.inventoryFiles.remove, stampB({ id: a.file._id })),
    { refused: ATTACHMENT_NOT_FOUND },
  );
  attack(
    "a link to A's stock file",
    (c, a) =>
      c.mutation(
        FILE_LINKS,
        stampB({ files: [{ kind: "inventoryFile", id: a.file._id }] }),
      ),
    { returned: [null] },
  );
  attack(
    "a link to the file of A's installed component",
    (c, a) =>
      c.mutation(
        FILE_LINKS,
        stampB({ files: [{ kind: "inventoryFile", id: a.componentFile._id }] }),
      ),
    { returned: [null] },
  );

  // A member who reads A may know A exists, as in the cases above.
  const namesOf = (a: InventoryOfA) =>
    readsA ? a.names.filter((name) => name !== PROGRAM_A) : a.names;

  it.each(CASES_OF_INVENTORY)("%s", async (_name, call, expected) => {
    const outcome = await settle(call(theirs));
    expect(outcome).toEqual(expected);
    expect(findNames(outcome, namesOf(theirs))).toEqual([]);
  });

  it("answers a move on A's lot as it answers one on a lot that never existed", async () => {
    const move = (uuid: string) =>
      world.attacker.mutation(
        api.management.execute,
        sendInB(
          buildCommand("stock.move", {
            uuid,
            version: theirs.stock.version,
            operation: "issue",
            quantity: 1,
          }),
        ),
      );
    expect(await settle(move(theirs.stock.uuid))).toEqual(
      await settle(move(crypto.randomUUID())),
    );
  });

  it("reads a snapshot with none of A's inventory", async () => {
    const view = (await world.attacker.query(api.operations.snapshot, {}))!;
    const text = JSON.stringify(view);
    expect(view.activeProgramUuid).toBe(PROGRAM_B);
    expect(view.management).toEqual([]);
    expect(view.inventoryAttachments).toEqual([]);
    expect(findNames({ returned: text }, namesOf(theirs))).toEqual([]);
  });

  it("changes, adds and deletes no row or file", async () => {
    expect(listChanges(before, await dumpDatabase(world.t))).toEqual([]);
  });
});

/** A's stock lot, location, vendor, installed component and their files. */
interface InventoryOfA {
  stock: Payload;
  location: Payload;
  vendor: Payload;
  component: Payload;
  file: { _id: Id<"inventoryFiles"> };
  componentFile: { _id: Id<"inventoryFiles"> };
  names: string[];
}

// A's own rows, plus a vendor the sample program does not seed.
async function readInventoryOfA(ctx: MutationCtx): Promise<InventoryOfA> {
  const vendor = await insertVendorOfA(ctx);
  const rows = (await ctx.db.query("management").collect())
    .filter((r) => r.programUuid === PROGRAM_A)
    .map(parsePayload);
  const ofKind = (kind: string) => rows.find((r) => r.kind === kind)!;
  const component = rows.find(
    (r) => r.kind === "component" && "installed" in r && r.installed,
  )!;
  const stock = ofKind("stock");
  const location = ofKind("location");
  return {
    stock,
    location,
    vendor: vendor as Payload,
    component,
    file: await fileOfA(ctx, stock.uuid),
    componentFile: await fileOfA(ctx, component.uuid),
    names: [stock.uuid, location.uuid, vendor.uuid, component.uuid, PROGRAM_A],
  };
}

// The sample program seeds no vendor.
async function insertVendorOfA(ctx: MutationCtx) {
  const vendor = {
    uuid: crypto.randomUUID(),
    version: 1,
    programUuid: PROGRAM_A,
    kind: "vendor",
    name: "Vendor of A",
    accountNumber: "A-ACCOUNT",
    paymentTerms: "Net 30",
    website: "",
    notes: "",
  };
  await ctx.db.insert("management", {
    uuid: vendor.uuid,
    kind: "vendor",
    programUuid: PROGRAM_A,
    payload: JSON.stringify(vendor),
  });
  return vendor;
}

// A's file on an item: the one the sample holds, or a new one.
async function fileOfA(ctx: MutationCtx, uuid: string) {
  const files = await ctx.db.query("inventoryFiles").collect();
  const found = files.find((f) => f.stockUuid === uuid);
  if (found) return found;
  const id = await ctx.db.insert("inventoryFiles", {
    stockUuid: uuid,
    programUuid: PROGRAM_A,
    storageId: await storePdf(ctx),
    name: "a.pdf",
    type: PDF_TYPE,
    size: PDF.length,
    uploadedAt: Date.now(),
  });
  return (await ctx.db.get(id))!;
}

function findNames(outcome: Outcome | { returned: string }, names: string[]) {
  const text = JSON.stringify(outcome);
  return names.filter((name) => text.includes(name));
}

// An id that names A's record must be refused exactly
// as one whose record is gone, and an anonymous caller must meet the session
// check before any read, or either could tell that A's record exists.
type IdTable =
  | "aircraftFiles"
  | "certificationFiles"
  | "inventoryFiles"
  | "poFiles"
  | "taskEvidence"
  | "workOrderFiles";
type Caller = Pick<Client, "query" | "mutation">;
const ID_CASES: {
  fn: string;
  table: IdTable;
  call: (client: Caller, id: string) => Promise<unknown>;
}[] = [
  {
    fn: "aircraftFiles:archive",
    table: "aircraftFiles",
    call: (c, id) =>
      c.mutation(
        api.aircraftFiles.archive,
        stampB({ id: asId<"aircraftFiles">(id), reason: "Superseded." }),
      ),
  },
  {
    fn: "certifications:remove",
    table: "certificationFiles",
    call: (c, id) =>
      c.mutation(api.certifications.remove, {
        id: asId<"certificationFiles">(id),
      }),
  },
  {
    fn: "inventoryFiles:remove",
    table: "inventoryFiles",
    call: (c, id) =>
      c.mutation(
        api.inventoryFiles.remove,
        stampB({ id: asId<"inventoryFiles">(id) }),
      ),
  },
  {
    fn: "poFiles:remove",
    table: "poFiles",
    call: (c, id) =>
      c.mutation(api.poFiles.remove, stampB({ id: asId<"poFiles">(id) })),
  },
  {
    fn: "taskCards:removeEvidence",
    table: "taskEvidence",
    call: (c, id) =>
      c.mutation(
        api.taskCards.removeEvidence,
        stampB({ id: asId<"taskEvidence">(id) }),
      ),
  },
  {
    fn: "workOrders:removeFile",
    table: "workOrderFiles",
    call: (c, id) =>
      c.mutation(
        api.workOrders.removeFile,
        stampB({ id: asId<"workOrderFiles">(id) }),
      ),
  },
];
// A link to another program's file answers as one to a deleted file does:
// null, not a refusal, since a link request names many files at once.
const LINK_CASES = [
  ["aircraftFiles", "aircraftFile"],
  ["certificationFiles", "certificationFile"],
  ["inventoryFiles", "inventoryFile"],
  ["poFiles", "poFile"],
  ["taskEvidence", "taskEvidence"],
  ["workOrderFiles", "workOrderFile"],
] as const;

describe("an id of A's record", () => {
  let world: Awaited<ReturnType<typeof seedWorld>>;

  beforeAll(async () => {
    world = await seedWorld(false);
  });

  it.each(ID_CASES)(
    "$fn: refused as if the record were gone",
    async ({ table, call }) => {
      const theirs = world.a.row[table]._id;
      const gone = await copyThenDelete(world.t, table, theirs);
      const outsider = await settle(call(world.attacker, theirs));
      expect(outsider).toHaveProperty("refused");
      expect(outsider).toEqual(await settle(call(world.attacker, gone)));
      for (const id of [theirs, gone])
        expect(await settle(call(world.t, id))).toEqual({
          refused: NO_SESSION,
        });
    },
  );

  it.each(LINK_CASES)(
    "fileLinks:links: a link to one of %s answers as for a gone one",
    async (table, kind) => {
      const ask = (client: Caller, id: string) =>
        client.mutation(FILE_LINKS, stampB({ files: [{ kind, id }] }));
      const theirs = world.a.row[table]._id;
      const gone = await copyThenDelete(world.t, table, theirs);
      const outsider = await settle(ask(world.attacker, theirs));
      expect(outsider).toEqual({ returned: [null] });
      expect(outsider).toEqual(await settle(ask(world.attacker, gone)));
      for (const id of [theirs, gone])
        expect(await settle(ask(world.t, id))).toEqual({ refused: NO_SESSION });
    },
  );
});

it("attacks every public function, or says why it need not", async () => {
  const exported = await listPublicFunctions();
  const covered = new Set([
    ...CASES.map((c) => c.fn),
    ...Object.keys(NOT_PROGRAM_SCOPED),
  ]);
  expect(exported.filter((fn) => !covered.has(fn))).toEqual([]);
  expect([...covered].filter((fn) => !exported.includes(fn))).toEqual([]);
});

// The read tools reach a program's records for Ask AI and MCP, whose callers
// are not the app's screens. Only an internal function takes a caller's
// session, so no client can name the tool runner.
it("keeps the read-tool layer internal: it registers no public function", async () => {
  const tools = (await modules["./assistantTools.ts"]()) as Record<
    string,
    unknown
  >;
  expect(typeof tools.runToolCalls).toBe("function");
  expect(await listModuleFunctions("./assistantTools.ts")).toEqual([]);
});

// An account proven another way (an MCP token) arrives with a copy of its user
// row that may be stale. identityViewer reads the account again and refuses a
// disabled one; identitySnapshot trusts the copy it is given, so any other
// caller could give a disabled or demoted account its old view.
it("keeps identitySnapshot behind identityViewer: no other file names it", async () => {
  expect(await filesNaming("identitySnapshot")).toEqual(
    IDENTITY_SNAPSHOT_FILES,
  );
});

it("keeps identitySnapshot a plain function that no client or runQuery can name", async () => {
  const operations = (await modules["./operations.ts"]()) as Record<
    string,
    unknown
  >;
  const snapshot = operations.identitySnapshot as { isInternal?: boolean };
  expect(typeof snapshot).toBe("function");
  expect(isPublicFunction(snapshot)).toBe(false);
  expect(snapshot.isInternal).toBeUndefined();
});

function callQuery<F extends FunctionReference<"query">>(
  fn: F,
  target: string,
  args: ArgsOf<F>,
): Attempt {
  const ref: FunctionReference<"query"> = fn;
  return attempt(fn, "query", target, (c, a, me) => c.query(ref, args(a, me)));
}

function callMutation<F extends FunctionReference<"mutation">>(
  fn: F,
  target: string,
  args: ArgsOf<F>,
): Attempt {
  const ref: FunctionReference<"mutation"> = fn;
  return attempt(fn, "mutation", target, (c, a, me) =>
    c.mutation(ref, args(a, me)),
  );
}

function callAction<F extends FunctionReference<"action">>(
  fn: F,
  target: string,
  args: ArgsOf<F>,
): Attempt {
  const ref: FunctionReference<"action"> = fn;
  return attempt(fn, "action", target, (c, a, me) =>
    c.action(ref, args(a, me)),
  );
}

function attempt(
  fn: FunctionReference<Kind>,
  kind: Kind,
  target: string,
  call: Case["call"],
): Attempt {
  const name = getFunctionName(fn);
  const pin = (expected: Outcome) => ({
    fn: name,
    kind,
    target,
    call,
    expected,
  });
  return {
    refuses: (message) => pin({ refused: message }),
    returns: (value) => pin({ returned: value }),
  };
}

// A refusal is the answer most cases expect, so it becomes a value to compare.
function settle(call: Promise<unknown>): Promise<Outcome> {
  return call.then(
    (value) => ({ returned: value }),
    (error: unknown) => ({ refused: readMessage(error) }),
  );
}

// What a member with no group gets from a case's function: the recorded
// refusal, an empty fleet-position list, or a snapshot with nothing in it.
function noGroupOutcome(fn: string): Outcome {
  if (fn === "operations:snapshot") return { returned: EMPTY_VIEW };
  if (fn === "trackingFleet:positions") return { returned: [] };
  return { refused: REFUSAL_OF[fn] };
}

// The same, for a member whose only group is a retired board group: the one
// difference is that the snapshot also lists the member's own group row,
// which names nothing of any program and grants nothing.
function retiredBoardOutcome(fn: string, kind: RetiredBoardKind): Outcome {
  if (fn !== "operations:snapshot") return noGroupOutcome(fn);
  const { name } = retiredBoardFields(kind, PROGRAM_B, B_AIRCRAFT);
  const own = expect.objectContaining({ name, board: true });
  return {
    returned: expect.objectContaining({ ...EMPTY_LISTS, groups: [own] }),
  };
}

// The snapshot's lists that hold something: for a member with no program,
// only the member themselves.
function filledCollections(view: object): string[] {
  return Object.entries(view)
    .filter(([, value]) => Array.isArray(value) && value.length > 0)
    .map(([name]) => name)
    .sort();
}

function readMessage(error: unknown): string {
  if (error instanceof ConvexError) return String(error.data);
  return error instanceof Error ? error.message : String(error);
}

// A member of A may know A exists, since it can switch to A; no one working
// in B may see any of A's records.
function findNamesOfA(outcome: Outcome, a: ProgramA, memberOfA: boolean) {
  const text = JSON.stringify(outcome);
  const names = memberOfA ? a.recordUuids : [PROGRAM_A, ...a.recordUuids];
  return names.filter((name) => text.includes(name));
}

// The tests pass ids of several tables through one signature.
function asId<T extends TableNames>(id: string): Id<T> {
  return id as Id<T>;
}

// An id of `table` that no row holds any longer: a copy of the row, deleted.
async function copyThenDelete(t: Convex, table: IdTable, id: string) {
  return t.run(async (ctx) => {
    const row = await ctx.db.get(asId<IdTable>(id));
    const { _id, _creationTime, ...fields } = row!;
    const copy = await ctx.db.insert(table, fields as never);
    await ctx.db.delete(copy);
    return copy as string;
  });
}

function stampA<T extends object>(fields: T) {
  return { ...fields, programUuid: PROGRAM_A };
}

function stampB<T extends object>(fields: T) {
  return { ...fields, programUuid: PROGRAM_B };
}

function sendInB(payload: unknown) {
  return stampB({ payload: JSON.stringify(payload) });
}

function parsePayload(row: { payload: string }) {
  return JSON.parse(row.payload) as Payload;
}

function readVersion(row: { payload: string }) {
  const { uuid, version } = parsePayload(row);
  return { uuid, version };
}

function buildCommand(action: string, fields: object) {
  return {
    action,
    requestUuid: crypto.randomUUID(),
    reason: "Ours",
    ...fields,
  };
}

function buildCancel(row: { payload: string }) {
  const command = { kind: "cancel", requestUuid: crypto.randomUUID() };
  return { ...command, reason: "Not needed.", ...readVersion(row) };
}

function buildChecklistSave(a: ProgramA, changes: object) {
  const record = parsePayload(a.row.checklists);
  return { record: { ...record, ...changes }, baseVersion: record.version };
}

function buildPlanSave(a: ProgramA, changes: Partial<Payload>) {
  const plan = { ...parsePayload(a.row.flightPlans), ...changes };
  return { plan, baseVersion: plan.version };
}

function copyAircraft(a: ProgramA, changes: object) {
  return {
    ...stripSystemFields(a.row.aircraft),
    programUuid: undefined,
    ...changes,
  };
}

function describeManual(aircraftUuid: string) {
  return {
    aircraftUuid,
    title: "Manual",
    documentNumber: "",
    revision: "1",
    revisionDate: "",
    filename: "manual.pdf",
    size: PDF.length,
    pageCount: 1,
  };
}

function buildSearch(aircraft: Doc<"aircraft">) {
  const assets = searchAssets({ aircraft: [aircraft] }, aircraft.uuid);
  return blankSearch(aircraft.uuid, assets);
}

function buildFlight(me: Id<"users">, aircraftUuid: string, plan?: string) {
  const input = { ...FLIGHT, aircraftUuid, pilotId: me, flightPlanUuid: plan };
  const flight = { kind: "flight" as const, uuid: crypto.randomUUID(), input };
  return stampB({ ...flight, authorId: me, baseVersion: 0 });
}

function buildReview(flight: Doc<"flights">, aircraftUuid: string) {
  const { pilotId, startTime, hobbsOn, landings, cycles, origin } = flight;
  const { destination, operation, flightRules, remarks, discrepancy } = flight;
  return stampB({
    uuid: flight.uuid,
    requestUuid: crypto.randomUUID(),
    decision: "reject" as const,
    reason: "Not our flight.",
    input: {
      aircraftUuid,
      pilotId,
      startTime,
      hobbsOn,
      landings,
      cycles,
      origin,
      destination,
      operation,
      flightRules,
      remarks,
      discrepancy,
    },
  });
}

function stripSystemFields<T extends { _id: string; _creationTime: number }>(
  doc: T,
) {
  const { _id, _creationTime, ...fields } = doc;
  return fields;
}

async function seedWorld(
  memberOfA: boolean,
  role: "admin" | "none" | "maintenance" | RetiredBoardKind = "admin",
) {
  const t = convexTest(schema, modules);
  await seedSampleProgram(t);
  const people = await t.run(async (ctx) => {
    const groups = await addProgramB(ctx);
    const alice = await addUser(ctx, ALICE_EMAIL, [groups.aAdmins], PROGRAM_A);
    await addFilesOfA(ctx, alice.id);
    await switchTrackingOn(ctx);
    const mine = role === "none" ? [] : [pickGroupOfB(groups, role)];
    const attackerGroups = memberOfA ? [...mine, groups.aReaders] : mine;
    const email = "attacker@example.test";
    const attacker = await addUser(ctx, email, attackerGroups, PROGRAM_B);
    return { alice, attacker };
  });
  await addRecordsOfA(t, t.withIdentity(people.alice));
  const a = await t.run((ctx) => readProgramA(ctx, people.alice.id));
  const attacker = t.withIdentity(people.attacker);
  return { t, a, me: people.attacker.id, attacker };
}

function pickGroupOfB(
  groups: Awaited<ReturnType<typeof addProgramB>>,
  role: "admin" | "maintenance" | RetiredBoardKind,
) {
  if (role === "admin") return groups.bAdmins;
  return role === "maintenance" ? groups.bMechanics : groups.retired[role];
}

// On, so the tracking cases meet the aircraft checks and not the off switch.
async function switchTrackingOn(ctx: MutationCtx) {
  await ctx.db.insert("trackingSettings", {
    settings: { ...DEFAULT_TRACKING_SETTINGS, enabled: true },
    flightawareKey: SEALED_PLACEHOLDER,
    updatedAt: 0,
  });
}

async function seedSampleProgram(t: Convex) {
  const email = ROOT_EMAIL;
  const root = { name: "Root", email, active: true, isAdmin: true };
  await t.run((ctx) => ctx.db.insert("users", { ...root, groupIds: [] }));
  await t.mutation(internal.sampleProgram.seed, { email });
  const files = await t.run(async (ctx) => {
    const stored = [];
    for (let i = 0; i < SAMPLE_PDFS; i++)
      stored.push({ storageId: await storePdf(ctx), size: PDF.length });
    return stored;
  });
  await t.mutation(internal.sampleProgram.attach, { files, email });
}

// Program B copies A's program and first aircraft, so every shape a case
// sends is valid in B and only the program boundary can refuse it.
async function addProgramB(ctx: MutationCtx) {
  const program = (await ctx.db.query("programs").first())!;
  const aircraft = (await ctx.db.query("aircraft").first())!;
  const name = "Program B";
  await ctx.db.insert("programs", {
    ...stripSystemFields(program),
    uuid: PROGRAM_B,
    name,
  });
  await ctx.db.insert(
    "aircraft",
    stampB({
      ...stripSystemFields(aircraft),
      uuid: B_AIRCRAFT,
      registration: "N0B",
      program: name,
    }),
  );
  const aGroups = await ctx.db
    .query("groups")
    .withIndex("program", (q) => q.eq("programUuid", PROGRAM_A))
    .collect();
  const bAdmins = await ctx.db.insert("groups", {
    programUuid: PROGRAM_B,
    name: "B administrators",
    programAdmin: true,
    aircraftIds: [],
    permissions: ["read", "flight", "discrepancy", "resolve", "maintenance"],
  });
  const bMechanics = await ctx.db.insert("groups", {
    programUuid: PROGRAM_B,
    name: "B mechanics",
    aircraftIds: [],
    permissions: ["read", "maintenance"],
  });
  const retired = {} as Record<RetiredBoardKind, Id<"groups">>;
  for (const kind of RETIRED_BOARD_KINDS)
    retired[kind] = await ctx.db.insert(
      "groups",
      retiredBoardFields(kind, PROGRAM_B, B_AIRCRAFT),
    );
  const aAdmins = aGroups.find((g) => g.programAdmin)!._id;
  const aReaders = aGroups.find(
    (g) =>
      !g.programAdmin &&
      !g.owner &&
      !g.board &&
      g.permissions.join() === "read",
  )!._id;
  return { bAdmins, bMechanics, retired, aAdmins, aReaders };
}

async function addUser(
  ctx: MutationCtx,
  email: string,
  groupIds: Id<"groups">[],
  activeProgramUuid: string,
) {
  const name = email.split("@")[0];
  const id = await ctx.db.insert("users", {
    name,
    email,
    active: true,
    isAdmin: false,
    groupIds,
    activeProgramUuid,
  });
  await syncMemberships(ctx, id);
  const expirationTime = Date.now() + SESSION_MS;
  const session = await ctx.db.insert("authSessions", {
    userId: id,
    expirationTime,
  });
  return { id, subject: `${id}|${session}` };
}

// SAMPLE seeds none of these; each is the target of a case.
async function addFilesOfA(
  ctx: MutationCtx & { storage: StorageActionWriter },
  alice: Id<"users">,
) {
  const aircraftUuid = (await ctx.db.query("aircraft").first())!.uuid;
  const file = { type: PDF_TYPE, size: PDF.length, uploadedAt: Date.now() };
  const certificate = { userId: alice, kind: "ap", name: "certificate.pdf" };
  const form337 = {
    aircraftUuid,
    category: "form-337" as const,
    name: "337.pdf",
  };
  await ctx.db.insert("certificationFiles", {
    ...certificate,
    ...file,
    storageId: await storePdf(ctx),
  });
  await ctx.db.insert("aircraftFiles", {
    ...form337,
    ...file,
    storageId: await storePdf(ctx),
  });
  const storageId = await storePdf(ctx);
  await ctx.db.insert("aircraftPhotos", { aircraftUuid, storageId });
  // A replaced logo: install-wide, so only a system administrator removes it.
  const logo = pngOf(64, 64);
  await ctx.db.insert("brandingAssets", {
    kind: "logo",
    assetVersion: "0123456789abcdef",
    storageId: await ctx.storage.store(new Blob([logo], { type: "image/png" })),
    sha256: "a".repeat(64),
    contentType: "image/png",
    bytes: logo.byteLength,
    width: 64,
    height: 64,
    uploadedAt: Date.now(),
    uploadedBy: alice,
  });
  const name = ADDRESS.organization;
  await ctx.db.insert(
    "savedAddresses",
    stampA({
      uuid: ADDRESS_UUID,
      version: 1,
      name,
      nameKey: name.toLowerCase(),
      address: ADDRESS,
    }),
  );
}

// Alice writes these through the app, so their stored shape is the real one.
async function addRecordsOfA(t: Convex, alice: Client) {
  const { aircraft, inspection } = await t.run(async (ctx) => ({
    aircraft: (await ctx.db.query("aircraft").first())!,
    inspection: (await ctx.db.query("inspections").first())!,
  }));
  const sendInA = (payload: unknown) =>
    stampA({ payload: JSON.stringify(payload) });
  const { make, model } = aircraft;
  const row = { id: "1", componentType: "Engine", partNumber: "P1", model };
  const template = { name: "Engines", make, model, rows: [row] };
  await alice.mutation(
    api.componentTemplates.save,
    sendInA({ ...template, uuid: crypto.randomUUID(), version: 0 }),
  );
  const draft = draftPartsRequest(inspection.uuid);
  await alice.mutation(
    api.partsRequests.execute,
    sendInA({ kind: "save", requestUuid: crypto.randomUUID(), draft }),
  );
  const manual = sendInA(describeManual(aircraft.uuid));
  await alice.mutation(api.manuals.beginUpload, { ...manual, sha256: SHA256 });
  await alice.mutation(
    api.expiringItems.save,
    sendInA({
      action: "save",
      item: {
        uuid: EXPIRING_UUID,
        programUuid: PROGRAM_A,
        kind: "insurance",
        label: "Hull policy",
        expiresOn: "2030-01-01",
        version: 0,
      },
    }),
  );
}

function draftPartsRequest(inspectionUuid: string) {
  const line = { partNumber: "P1", description: "Filter", quantity: 1 };
  return {
    uuid: crypto.randomUUID(),
    version: 0,
    source: { kind: "inspection", uuid: inspectionUuid },
    mode: "parts",
    date: "2026-01-01",
    engineer: "Alice",
    priority: "P2 Routine",
    requiredBy: "",
    currency: "USD",
    lines: [{ ...line, uuid: crypto.randomUUID() }],
  };
}

function storePdf(ctx: { storage: StorageActionWriter }) {
  return ctx.storage.store(new Blob([PDF], { type: PDF_TYPE }));
}

// The first row of every table a case reads is A's: the seed adds B's program,
// aircraft and group after A's rows.
async function readProgramA(ctx: MutationCtx, alice: Id<"users">) {
  const firsts = await Promise.all(
    TABLES.map(async (table) => [table, await ctx.db.query(table).first()]),
  );
  const groups = await ctx.db
    .query("groups")
    .withIndex("program", (q) => q.eq("programUuid", PROGRAM_A))
    .collect();
  const management = await ctx.db.query("management").collect();
  return {
    row: Object.fromEntries(firsts) as FirstRows,
    alice,
    adminGroup: groups.find((g) => g.programAdmin)!._id,
    stock: management.map(parsePayload).find((r) => r.kind === "stock")!,
    recordUuids: await listRecordUuids(ctx),
  };
}

// Program uuids are left out: B's fills B's own answers, and findNamesOfA treats
// A's apart.
async function listRecordUuids(ctx: MutationCtx): Promise<string[]> {
  const tables = TABLES.filter((table) => table !== "programs");
  const rows = await Promise.all(
    tables.map((table) => ctx.db.query(table).collect()),
  );
  return rows
    .flat()
    .flatMap((row) => ("uuid" in row ? [row.uuid] : []))
    .filter((uuid) => uuid !== B_AIRCRAFT);
}

async function dumpDatabase(t: Convex): Promise<Dump> {
  return t.run(async (ctx) => {
    const tables = await Promise.all(
      TABLES.map(async (table) =>
        (await ctx.db.query(table).collect())
          .filter((row) => !isOwnAllowance(row))
          .map((row) => keyRow(table, row)),
      ),
    );
    const files = await ctx.db.system.query(STORAGE).collect();
    return Object.fromEntries([
      ...tables.flat(),
      ...files.map((file) => keyRow(STORAGE, file)),
    ]);
  });
}

// Characterizes current behaviour: Spruce sync spends one of B's own hourly
// syncs before it looks the purchase order up. That counter is B's, not A's.
function isOwnAllowance(row: object) {
  return "key" in row && row.key === `spruce:sync:program:${PROGRAM_B}`;
}

function keyRow(table: string, row: { _id: string }): [string, string] {
  return [`${table}/${row._id}`, JSON.stringify(row)];
}

function listChanges(before: Dump, after: Dump): string[] {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...keys].filter((key) => before[key] !== after[key]);
}

async function listPublicFunctions(): Promise<string[]> {
  const paths = Object.keys(modules).filter(
    (path) => !path.startsWith("./_generated/"),
  );
  const names = await Promise.all(paths.map(listModuleFunctions));
  return names.flat().sort();
}

async function listModuleFunctions(path: string): Promise<string[]> {
  const module = path.slice("./".length, -".ts".length);
  const exports = Object.entries((await modules[path]()) as object);
  return exports
    .filter(([, value]) => isPublicFunction(value))
    .map(([name]) => `${module}:${name}`);
}

// The files whose code contains the name: a comment may warn against it,
// which is no use of it. Only comments that start a line are dropped, so a
// "/*" inside a string cannot hide code and a trailing comment still counts.
async function filesNaming(name: string): Promise<string[]> {
  const named = await Promise.all(
    Object.entries(sources).map(async ([path, load]) => {
      const code = (await load())
        .replace(/^\s*\/\*[\s\S]*?\*\//gm, "")
        .replace(/^\s*\/\/.*$/gm, "");
      return code.includes(name) ? path : undefined;
    }),
  );
  return named.filter((path): path is string => path !== undefined).sort();
}

// Convex's builders mark what they register. Reading the marks, not the
// builder's name, also finds a function made with a custom builder.
function isPublicFunction(value: unknown): boolean {
  if (typeof value !== "function") return false;
  const marks = value as { isPublic?: boolean; isHttp?: boolean };
  return marks.isPublic === true || marks.isHttp === true;
}
