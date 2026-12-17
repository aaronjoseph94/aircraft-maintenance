/**
 * Responsibility: Pins the demo adapter's discrepancy resolution, deferral
 *   and parts, checklist, job-card and flight-plan saves, template deletion,
 *   component templates, flight review, aircraft totals corrected below
 *   recorded compliance, an aircraft save that would leave an inspection
 *   unreadable, a component's baseline saved below recorded compliance and
 *   its overhaul with a past service date, AD changes, attachments, manual
 *   edits, saved addresses, FAA monitor commands, program selection,
 *   membership and group saves, recurring parts lists, certificate filing
 *   and approval, purchase-order receipts, and the flight-type list checks
 *   and changes, the organization's save and full read, the branding's
 *   changes, and the records time zone's changes and the numbering year it
 *   gives, the legal drafts it reads, and the refused password reset and
 *   change, against the server's rules: the same refusals, stored records and
 *   change-log rows (including who may correct AD compliance and a closed
 *   work order's correction, logged as a revision), and its Ask
 *   AI and AI tool connection methods, which only refuse or say off.
 * Layer: Test. Vitest suite with fake IndexedDB; never shipped in the build.
 * Dependencies: src/data/store.ts (the demo workspace), ./local, ./demo
 *   (seed), ./demoSettings, ./errors, src/domain (assistantCap,
 *   assistantSettings, mcpTokens, model, fleet, flights,
 *   flightTypes, organization, branding, settingVersions, recordsTimeZone,
 *   legalTemplates,
 *   airworthiness,
 *   rejection,
 *   attachments, checklists, taskCards, flightPlans,
 *   deleteInspectionTemplates, management, workOrders, purchaseOrders, manuals,
 *   addresses, faa, reportBacklog, accountRules), convex/values
 *   (ConvexError), tests/fixtures.
 *
 * Before Batch 269 the demo resolved without the resolve permission or a
 * length limit, stored the text untrimmed, said "Describe the repair." and
 * "Already resolved.", and crashed on a missing report. Before Batch 300 its
 * flight review skipped the administrator, aircraft, crew, problem-report,
 * reason-length and (on a rejection) reading checks, said "Provide a
 * meaningful explanation.", moved a flight to the aircraft a correction named,
 * and crashed on a missing flight. Before Batch 296 its AD, deferral,
 * resolution, parts, checklist, job-card, flight-plan and template-deletion
 * rows named no Flight Program, a resolution row held the whole report after,
 * where the server keeps the resolved fields, and it logged no component
 * template save or setup. Before T12's final round its flight submission,
 * flight review and work-order rows named none either.
 * Before Batch 273 it took any number of attachments. Before Batch 285 it
 * audited a manual edit's whole record, saved addresses without
 * the administrator check or the 200 cap and with its own messages, kept an
 * FAA monitor's run and error on configure, and ignored an unknown candidate.
 * Before Batch 292 it said "Select at least one group with read access." and
 * "Select groups within this Flight Program.", and saved a group with a name
 * over 100 characters, write permissions without read, or no Flight Program,
 * untrimmed and with repeats. Before a later fix it logged no FAA
 * command or program selection, said "Permission denied." and had no monitor
 * cap, let anyone create an account unnormalized, kept unknown group ids,
 * said "PO access denied." and logged evidence without the card, and saved
 * an Edit access name untrimmed, blank or over 150 characters.
 */
import "fake-indexeddb/auto";
import { describe, expect, it, vi } from "vitest";
import { readQueue, readSnapshot, saveSnapshot } from "./local";
import { demoSnapshot, withDemoRole } from "./demo";
import type {
  Aircraft,
  Flight,
  FlightInput,
  Operation,
  Snapshot,
} from "../domain/model";
import { localDate, totalSeconds } from "../domain/model";
import { aircraftInputSchema } from "../domain/fleet";
import { capMonth } from "../domain/assistantCap";
import { MCP_NEEDS_LIVE_ACCOUNT } from "../domain/mcpTokens";
import {
  ASSISTANT_UNAVAILABLE_MESSAGE,
  DEFAULT_ASSISTANT_SETTINGS,
} from "../domain/assistantSettings";
import { PRIVACY_TEMPLATE, TERMS_TEMPLATE } from "../domain/legalTemplates";
import { applyFlight } from "../domain/flights";
import {
  adAuditRecord,
  adTaskStatus,
  blankAD,
  blankADTask,
  type AD,
  type ADCompliance,
} from "../domain/airworthiness";
import { ConvexError } from "convex/values";
import {
  applyFlightTypeCommand,
  flightTypeListFrom,
  flightTypeListSchema,
  type FlightTypeCommand,
} from "../domain/flightTypes";
import { newestVersion, SettingPayloadError } from "../domain/settingVersions";
import { recordsTimeZonePayloadSchema } from "../domain/recordsTimeZone";
import { appendDemoSetting, demoInstallProfile } from "./demoSettings";
import { Rejection, STALE_RECORD_MESSAGE } from "../domain/rejection";
import {
  ACCOUNT_NAME_MAX_LENGTH,
  DEMO_HAS_NO_PASSWORDS,
} from "../domain/accountRules";
import { MAX_ATTACHMENTS } from "../domain/attachments";
import {
  MAX_OPEN_REPORTS_PER_MEMBER,
  REPORT_LIMIT_REFUSAL,
} from "../domain/reportBacklog";
import { saveTaskCard, taskCardFieldsSchema } from "../domain/taskCards";
import { emptyChecklist } from "../domain/checklists";
import type { FlightPlan } from "../domain/flightPlans";
import { templateDeletionPreview } from "../domain/deleteInspectionTemplates";
import { newWorkTask, saveWorkOrder } from "../domain/workOrders";
import { requestDraftSchema } from "../domain/partsRequests";
import { poDraftSchema, poSchema } from "../domain/purchaseOrders";
import type { ManagementCommand } from "../domain/management";
import type { Manual } from "../domain/manuals";
import type { Group } from "../domain/model";
import { addressSchema } from "../domain/addresses";
import {
  organizationIdentity,
  organizationSchema,
} from "../domain/organization";
import { DEFAULT_BRANDING, type BrandingCommand } from "../domain/branding";
import { MAX_ENABLED_FAA_MONITORS, type FaaMonitor } from "../domain/faa";
import type { Backend } from "./backend";
import { errorText } from "./errors";
import {
  retiredBoardGroup,
  withRetiredBoardMember,
} from "../../tests/fixtures/retiredBoardGroups";
import { taskCardCommand } from "../../tests/fixtures/taskCards";
import { templateDeletionFixture } from "../../tests/fixtures/templateDeletion";
import {
  workOrderCommand,
  workOrderComponent,
} from "../../tests/fixtures/workOrders";

const REPORT = "demo-report";
const LENGTH = "Describe the repair in 1–5000 characters.";

// A demo workspace over its own copy of the seed, online.
async function demo(namespace: string, edit: (s: Snapshot) => void = () => {}) {
  vi.stubGlobal("navigator", { onLine: true });
  const seed = demoSnapshot();
  edit(seed);
  await saveSnapshot(namespace + ":all", seed);
  const { useWorkspace } = await import("./store");
  await useWorkspace.getState().initialize(namespace, true);
  useWorkspace.setState({ online: true });
  return {
    backend: useWorkspace.getState().backend!,
    stored: async () => (await readSnapshot(namespace + ":all"))!,
  };
}

it("resolves with the trimmed repair and audits it as the server does: the program, the resolved fields", async () => {
  const { backend, stored } = await demo("demo-resolve");
  const before = (await stored()).discrepancies.find((d) => d.uuid === REPORT);
  await backend.resolve(REPORT, "  Reseated the connector ");
  const s = await stored();
  const after = s.discrepancies.find((d) => d.uuid === REPORT)!;
  expect(after).toEqual({
    ...before,
    status: "resolved",
    resolution: "Reseated the connector",
    resolvedBy: s.user.id,
    resolvedAt: expect.any(Number),
  });
  expect(s.audit[0]).toEqual({
    uuid: expect.any(String),
    programUuid: "demo-program",
    actorId: s.user.id,
    at: after.resolvedAt,
    action: "discrepancy.resolved",
    entityUuid: REPORT,
    aircraftUuid: after.aircraftUuid,
    reason: "  Reseated the connector ",
    before: JSON.stringify(before),
    after: JSON.stringify({
      status: "resolved",
      resolution: "Reseated the connector",
      resolvedBy: s.user.id,
      resolvedAt: after.resolvedAt,
    }),
  });
});

it("defers and audits it as the server does: the program, the placard, the deferral", async () => {
  const { backend, stored } = await demo("demo-defer");
  const before = (await stored()).discrepancies.find((d) => d.uuid === REPORT);
  await backend.deferDiscrepancy({
    uuid: REPORT,
    foundOn: localDate(before!.createdAt),
    deferredOn: localDate(),
    deferral: { type: "91.213d", placard: " LDG LT INOP ", notHazard: true },
  });
  const s = await stored();
  const after = s.discrepancies.find((d) => d.uuid === REPORT)!;
  expect(after).toEqual({
    ...before,
    deferral: {
      type: "91.213d",
      placard: "LDG LT INOP",
      notHazard: true,
      foundOn: localDate(before!.createdAt),
      deferredOn: localDate(),
      deferredAt: expect.any(Number),
      deferredBy: s.user.id,
      deferredByName: s.user.name,
      expiresOn: undefined,
    },
  });
  expect(s.audit[0]).toEqual({
    uuid: expect.any(String),
    programUuid: "demo-program",
    actorId: s.user.id,
    at: after.deferral!.deferredAt,
    action: "discrepancy.deferred",
    entityUuid: REPORT,
    aircraftUuid: after.aircraftUuid,
    reason: "LDG LT INOP",
    before: JSON.stringify(before),
    after: JSON.stringify(after.deferral),
  });
});

it("saves a report's parts and audits it as the server does, with the program", async () => {
  const { backend, stored } = await demo("demo-parts");
  const before = (await stored()).discrepancies.find((d) => d.uuid === REPORT);
  await backend.saveDiscrepancyParts(REPORT, 0, []);
  const s = await stored();
  const after = s.discrepancies.find((d) => d.uuid === REPORT)!;
  expect(after).toEqual({ ...before, requiredParts: [], partsVersion: 1 });
  expect(s.audit[0]).toEqual({
    uuid: expect.any(String),
    programUuid: "demo-program",
    actorId: s.user.id,
    at: expect.any(Number),
    action: "discrepancy.parts",
    entityUuid: REPORT,
    aircraftUuid: after.aircraftUuid,
    reason: "Required parts updated",
    before: JSON.stringify(before),
    after: JSON.stringify(after),
  });
});

it("saves a checklist and audits it as the server does: the program, the counts", async () => {
  const { backend, stored } = await demo("demo-checklist");
  const aircraftUuid = (await stored()).aircraft[0].uuid;
  const record = {
    uuid: crypto.randomUUID(),
    version: 0,
    programUuid: "demo-program",
    aircraftUuid,
    sourceName: "demo.fmd",
    updatedAt: 0,
    updatedBy: "",
    document: emptyChecklist(),
  };
  await backend.saveChecklist({ record, baseVersion: 0 });
  const s = await stored();
  const saved = s.checklists!.find((c) => c.uuid === record.uuid)!;
  expect(s.audit[0]).toEqual({
    uuid: expect.any(String),
    programUuid: "demo-program",
    actorId: s.user.id,
    at: saved.updatedAt,
    action: "checklist.saved",
    entityUuid: record.uuid,
    aircraftUuid,
    after: JSON.stringify({
      version: 1,
      name: "New checklist",
      lists: 0,
      entries: 0,
      checks: 0,
    }),
  });
});

it("saves a job card and audits it as the server does, with the program", async () => {
  const { backend, stored } = await demo("demo-task-card");
  const command = taskCardCommand();
  await backend.taskCard(command);
  const s = await stored();
  const saved = s.taskCards!.find((t) => t.uuid === command.uuid)!;
  expect(s.audit[0]).toEqual({
    uuid: expect.any(String),
    programUuid: "demo-program",
    actorId: s.user.id,
    at: saved.updatedAt,
    action: "taskCard.save",
    entityUuid: command.uuid,
    aircraftUuid: command.fields.aircraftUuid,
    before: undefined,
    after: JSON.stringify(saved),
  });
  expect(s.audit[0]).not.toHaveProperty("reason");
});

it("keeps the date a job card save filled in as the person's, as the server does", async () => {
  const { backend, stored } = await demo("demo-task-card-keep");
  const command = taskCardCommand();
  await backend.taskCard(command);
  const card = async () =>
    (await stored()).taskCards!.find((t) => t.uuid === command.uuid)!;
  const filled = await card();
  expect(filled.completionDateFilled).toBe(true);
  await backend.taskCard({
    ...command,
    version: filled.version,
    fields: taskCardFieldsSchema.parse(filled),
    keepCompletionDate: true,
  });
  const kept = await card();
  expect(kept.completionDate).toBe(filled.completionDate);
  expect(kept).not.toHaveProperty("completionDateFilled");
  expect((await stored()).audit[0]).toMatchObject({
    action: "taskCard.save",
    before: JSON.stringify(filled),
    after: JSON.stringify(kept),
  });
});

it("keeps a signed job card's date when the technician signs again, as the server does", async () => {
  const { backend, stored } = await demo("demo-task-card-resign");
  const command = taskCardCommand();
  const card = async () =>
    (await stored()).taskCards!.find((t) => t.uuid === command.uuid)!;
  const signAt = async (at: string) => {
    vi.setSystemTime(Date.parse(at));
    const { version } = await card();
    await backend.taskCard({
      action: "sign",
      uuid: command.uuid,
      version,
      kind: "technician",
    });
  };
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    vi.setSystemTime(Date.parse("2026-12-01T18:00:00Z"));
    await backend.taskCard(command);
    await signAt("2026-12-01T19:00:00Z");
    const signed = await card();
    await signAt("2026-12-05T18:00:00Z");
    expect(await card()).toMatchObject({
      version: signed.version + 1,
      completionDate: signed.completionDate,
      completionDateFilled: true,
    });
    expect(signed.completionDate).toBe("2026-12-01");
  } finally {
    vi.useRealTimers();
  }
});

it("saves and cancels a flight plan, auditing each as the server does, with the program", async () => {
  const { backend, stored } = await demo("demo-flight-plan");
  const plan = flightPlan(demoSnapshot().aircraft[0]);
  await backend.savePlan({ plan, baseVersion: 0 });
  const saved = (await stored()).flightPlans!.find(
    (p) => p.uuid === plan.uuid,
  )!;
  await backend.savePlan({
    plan: { ...saved, status: "cancelled" },
    baseVersion: 1,
  });
  const s = await stored();
  const cancelled = s.flightPlans!.find((p) => p.uuid === plan.uuid)!;
  const entry = (action: string, before: unknown, after: unknown) => ({
    uuid: expect.any(String),
    programUuid: "demo-program",
    actorId: s.user.id,
    at: expect.any(Number),
    action,
    entityUuid: plan.uuid,
    aircraftUuid: plan.aircraftUuid,
    before: before && JSON.stringify(before),
    after: JSON.stringify(after),
  });
  expect(s.audit.slice(0, 2)).toEqual([
    entry("plan.cancelled", saved, cancelled),
    entry("plan.saved", undefined, saved),
  ]);
});

it("deletes templates, auditing each card, then each template, as the server does, with the program", async () => {
  const f = templateDeletionFixture();
  const { backend, stored } = await demo("demo-template-deletion", (seed) =>
    Object.assign(seed, f.s),
  );
  await backend.deleteInspectionTemplates(
    templateDeletionPreview(f.s, [f.template.uuid]),
  );
  const s = await stored();
  const entry = (record: { uuid: string }, fields: object) => ({
    uuid: expect.any(String),
    programUuid: "demo-program",
    actorId: s.user.id,
    at: expect.any(Number),
    entityUuid: record.uuid,
    ...fields,
    before: JSON.stringify(record),
  });
  expect(s.audit.slice(0, 2)).toEqual([
    entry(f.template, {
      action: "inspectionTemplate.deleted",
      reason: "Deleted template and associated reusable job cards.",
    }),
    entry(f.task, {
      action: "taskCard.deletedWithTemplate",
      aircraftUuid: f.task.aircraftUuid,
      reason: "Deleted with its inspection template.",
    }),
  ]);
});

it("audits a component template save and each setup it adds, as the server does", async () => {
  const { backend, stored } = await demo("demo-component-template");
  const a = demoSnapshot().aircraft[0];
  const row = {
    id: "1",
    parentId: "",
    componentType: "Engine" as const,
    partNumber: "P1",
    model: "Engine",
    manufacturer: "",
  };
  const template = { uuid: crypto.randomUUID(), version: 0, name: "Kit" };
  await backend.saveComponentTemplate({
    ...template,
    make: a.make,
    model: a.model,
    rows: [row],
  });
  await backend.applyComponentTemplate({
    templateUuid: template.uuid,
    version: 1,
    aircraftUuid: a.uuid,
    rowIds: ["1"],
  });
  const s = await stored();
  const [setup] = s.componentSetups!;
  const entry = (fields: object) => ({
    uuid: expect.any(String),
    programUuid: "demo-program",
    actorId: s.user.id,
    at: expect.any(Number),
    ...fields,
  });
  expect(s.audit.slice(0, 2)).toEqual([
    entry({
      action: "component.setupImported",
      entityUuid: setup.uuid,
      aircraftUuid: a.uuid,
      after: JSON.stringify(setup),
    }),
    entry({
      action: "componentTemplate.save",
      entityUuid: template.uuid,
      after: JSON.stringify(s.componentTemplates![0]),
    }),
  ]);
});

// A proposed plan as a PDF import produces it.
function flightPlan(aircraft: Aircraft): FlightPlan {
  return {
    uuid: crypto.randomUUID(),
    version: 0,
    aircraftUuid: aircraft.uuid,
    registration: aircraft.registration,
    departureAt: "2026-10-14T14:15:00Z",
    origin: "MYNN",
    destination: "KTPA",
    alternate: "",
    durationMinutes: 130,
    cycles: 1,
    landings: 1,
    flightRules: "I",
    aircraftType: "C441",
    flightType: "G",
    speed: "N0255",
    level: "F270",
    route: "DCT",
    pilotText: "",
    equipment: "",
    otherInformation: "",
    sourceName: "plan.pdf",
    sourceHash: "a".repeat(64),
    status: "proposed",
    createdAt: 0,
  };
}

it.each([
  [
    "a member without the resolve permission",
    REPORT,
    "Fixed",
    "You do not have permission for this aircraft.",
    (s: Snapshot) => (s.user = { ...s.members[1] }),
  ],
  ["a blank repair", REPORT, "  ", LENGTH, undefined],
  [
    "a repair over 5000 characters",
    REPORT,
    "x".repeat(5001),
    LENGTH,
    undefined,
  ],
  [
    "a resolved report",
    REPORT,
    "Again",
    "This report is already resolved.",
    (s: Snapshot) => (s.discrepancies[0].status = "resolved"),
  ],
  ["a missing report", "missing", "Fixed", "Report not found.", undefined],
])(
  "refuses %s with the server's message and changes nothing",
  async (_, uuid, resolution, message, edit) => {
    const { backend, stored } = await demo(
      `demo-refuse-${uuid}-${message}`,
      edit,
    );
    const before = await stored();
    const error = await backend.resolve(uuid, resolution).catch((e) => e);
    expect(error).toBeInstanceOf(Rejection);
    expect(error).toMatchObject({ message });
    expect(await stored()).toEqual(before);
  },
);

const REASON = "Checked against the paper log";
const BANNER_TOW = "Banner tow";
const FERRY = "Maintenance/ferry";
const SEASON_ENDED = "Banner towing ended with the 2026 season";
const HOUR_MS = 3_600_000;
const HOUR_SECONDS = 3600;

// Over a year old, so a hand-logged copy would be held for review.
function importedFlight(s: Snapshot): Operation {
  const a = s.aircraft[0];
  return {
    programUuid: "demo-program",
    uuid: crypto.randomUUID(),
    authorId: s.user.id,
    kind: "flight",
    baseVersion: a.version,
    imported: true,
    input: {
      aircraftUuid: a.uuid,
      pilotId: s.user.id,
      startTime: new Date(Date.now() - 400 * 86400000).toISOString(),
      hobbsOn: a.currentHobbs + 3600,
      landings: 1,
      cycles: 0,
      origin: "AAA",
      destination: "BBB",
      operation: "Private (Part 91)",
      flightRules: "VFR",
      remarks: "",
      discrepancy: "",
    },
  };
}

// Saves one demo version of the list per command, as the demo's saves do.
function changeDemoList(s: Snapshot, commands: FlightTypeCommand[]) {
  for (const command of commands) {
    const row = newestVersion(s.settingVersions ?? {}, "flightType");
    const change = applyFlightTypeCommand(flightTypeListFrom(row), command);
    appendDemoSetting(s, "flightType", {
      expectedVersion: row?.version ?? 0,
      savedBy: s.user.id,
      reason: change.reason,
      schema: flightTypeListSchema,
      payload: change.list,
      action: change.action,
      before: change.before,
      after: change.after,
    });
  }
}

// A flight `hoursAgo` hours back, an hour past the stored Hobbs reading.
async function nextDemoFlight(
  stored: () => Promise<Snapshot>,
  operation: string,
  hoursAgo: number,
): Promise<Operation> {
  const { user, aircraft } = await stored();
  const a = aircraft[0];
  return {
    programUuid: "demo-program",
    uuid: crypto.randomUUID(),
    authorId: user.id,
    kind: "flight",
    baseVersion: a.version,
    input: {
      aircraftUuid: a.uuid,
      pilotId: user.id,
      startTime: new Date(Date.now() - hoursAgo * HOUR_MS).toISOString(),
      hobbsOn: a.currentHobbs + HOUR_SECONDS,
      landings: 1,
      cycles: 0,
      origin: "AAA",
      destination: "BBB",
      operation,
      flightRules: "VFR",
      remarks: "",
      discrepancy: "",
    },
  };
}

// N206DF flew at 11:00; a flight at 09:00 synced later and is held for review.
function heldFlight(s: Snapshot) {
  const opening = s.aircraft[0];
  const input: FlightInput = {
    aircraftUuid: opening.uuid,
    pilotId: "demo-pilot",
    startTime: "2026-10-03T09:00:00Z",
    hobbsOn: opening.currentHobbs + 3600,
    landings: 1,
    cycles: 1,
    origin: "AAA",
    destination: "BBB",
    operation: "Private (Part 91)",
    flightRules: "VFR",
    remarks: "",
    discrepancy: "",
  };
  const flight = (changes: Partial<Flight>): Flight => ({
    ...input,
    uuid: crypto.randomUUID(),
    authorId: "demo-pilot",
    submittedAt: 0,
    status: "accepted",
    hobbsOff: opening.currentHobbs,
    tachOff: opening.currentTach,
    ...changes,
  });
  const later = flight({
    uuid: "demo-later",
    startTime: "2026-10-03T11:00:00Z",
    hobbsOn: opening.currentHobbs + 7200,
  });
  const held = flight({
    uuid: "demo-held",
    status: "review",
    reviewReason: "Aircraft totals changed after this entry was started.",
    hobbsOff: later.hobbsOn,
  });
  s.aircraft[0] = applyFlight(opening, later);
  s.flights = [later, held];
  return input;
}

it("reviews a held flight: replays the aircraft and audits the review and each move", async () => {
  let input!: FlightInput;
  const { backend, stored } = await demo("demo-review", (seed) => {
    input = heldFlight(seed);
  });
  const before = await stored();
  const [later, held] = before.flights;
  const corrected = { ...input, remarks: "Paper log" };
  await backend.review(held.uuid, "accept", REASON, corrected);
  const s = await stored();
  const reviewed = {
    ...held,
    ...corrected,
    status: "accepted",
    reviewReason: REASON,
    hobbsOff: before.aircraft[0].baselineHobbs,
  };
  expect(s.flights).toEqual([{ ...later, hobbsOff: input.hobbsOn }, reviewed]);
  expect(s.aircraft[0]).toMatchObject({
    currentHobbs: later.hobbsOn,
    landings: before.aircraft[0].baselineLandings + 2,
    version: 2,
  });
  const [moved, review] = s.audit;
  expect(review).toMatchObject({
    action: "flight.reviewed",
    entityUuid: held.uuid,
    programUuid: "demo-program",
    aircraftUuid: held.aircraftUuid,
    actorId: s.user.id,
    reason: REASON,
    before: JSON.stringify(held),
  });
  expect(JSON.parse(review.after!)).toEqual(reviewed);
  expect(moved).toMatchObject({
    action: "flight.resequenced",
    entityUuid: later.uuid,
    programUuid: "demo-program",
    reason:
      "Starting readings recalculated after the flight of 2026-10-03 09:00 UTC was accepted.",
    before: JSON.stringify({ hobbsOff: later.hobbsOff }),
    after: JSON.stringify({ hobbsOff: input.hobbsOn }),
  });
});

it("saves aircraft totals lowered below an inspection and an installation, the engine keeping what it read, as the server does", async () => {
  const engine = workOrderComponent();
  const LOWERED_SECONDS = 2340 * 3600;
  const { backend, stored } = await demo("demo-aircraft-lowered", (seed) => {
    const a = seed.aircraft[0];
    seed.management = [engine];
    seed.inspections = [
      {
        ...seed.inspections[0],
        aircraftUuid: a.uuid,
        lastSeconds: totalSeconds(a),
        lastCycles: a.cycles,
      },
    ];
  });
  const before = await stored();
  const a = before.aircraft[0];
  await backend.fleet({
    requestUuid: crypto.randomUUID(),
    reason: REASON,
    action: "aircraft.save",
    aircraft: {
      ...aircraftInputSchema.parse(a),
      adjustmentSeconds: a.adjustmentSeconds - LOWERED_SECONDS,
    },
  });
  const s = await stored();
  const carried = LOWERED_SECONDS - engine.installedSeconds;
  const saved = s.aircraft.find((x) => x.uuid === a.uuid)!;
  expect(totalSeconds(saved)).toBe(totalSeconds(a) - LOWERED_SECONDS);
  expect(s.inspections).toEqual(before.inspections);
  expect(s.management).toEqual([
    {
      ...engine,
      installedSeconds: 0,
      timeSinceNew: engine.timeSinceNew + carried,
      timeSinceOverhaul: engine.timeSinceOverhaul! + carried,
      version: engine.version + 1,
    },
  ]);
  expect(
    s.audit
      .slice(0, 2)
      .map((r) => r.action)
      .sort(),
  ).toEqual(["aircraft.updated", "component.aircraft_baseline_adjusted"]);
});

describe("a stored component's baseline and service date", () => {
  const HOURS = 3600;
  const engine = {
    ...workOrderComponent(),
    programUuid: "demo-program",
    installed: false,
    aircraftUuid: "",
    partsLocation: "Shelf 1",
  };
  const requirement = {
    programUuid: "demo-program",
    kind: "componentRequirement" as const,
    uuid: "engine-requirement",
    version: 0,
    componentUuid: engine.uuid,
    aircraftUuid: "",
    requirementType: "Inspection Requirement" as const,
    description: "Inspect engine",
    notes: "",
    intervalSeconds: 100 * HOURS,
    timeBasis: "TSN" as const,
    timeLimitMode: "FROM_LAST_COMPLIED" as const,
    cycleLimitMode: "ABSOLUTE" as const,
    calendarIntervalUnit: "MONTHS" as const,
    lastSeconds: 60 * HOURS,
    lastDate: "2025-01-15",
    dueSeconds: 160 * HOURS,
    warningSeconds: 10 * HOURS,
    warningCycles: 10,
    warningCalendarMonths: 1,
  };
  const seeded = (namespace: string) =>
    demo(namespace, (seed) => {
      seed.inspections = [];
      seed.management = [engine, requirement];
    });
  const baseline = (reason: string): ManagementCommand => ({
    requestUuid: crypto.randomUUID(),
    reason,
    action: "component.baseline",
    uuid: engine.uuid,
    version: engine.version,
    date: localDate(),
    installedSeconds: engine.installedSeconds,
    installedCycles: engine.installedCycles,
    timeSinceNew: 40 * HOURS,
    timeSinceOverhaul: 20 * HOURS,
    timeSinceRepair: null,
    cyclesSinceNew: engine.cyclesSinceNew,
    serviceDaysBase: engine.serviceDaysBase,
  });

  it("saves a baseline below recorded compliance, leaving it and logging the change, as the server does", async () => {
    const { backend, stored } = await seeded("demo-baseline-below");
    const command = baseline(REASON);
    await backend.manage(command);
    const s = await stored();
    expect(s.management?.find((r) => r.uuid === engine.uuid)).toMatchObject({
      timeSinceNew: 40 * HOURS,
      version: engine.version + 1,
    });
    expect(s.management?.find((r) => r.uuid === requirement.uuid)).toEqual(
      requirement,
    );
    expect(s.audit[0]).toMatchObject({
      action: "component.baseline",
      entityUuid: engine.uuid,
      reason: REASON,
      programUuid: "demo-program",
    });
    expect(JSON.parse(s.audit[0].before!)).toMatchObject({
      timeSinceNew: engine.timeSinceNew,
    });
    expect(JSON.parse(s.audit[0].after!)).toMatchObject({
      timeSinceNew: 40 * HOURS,
    });
  });
  it("refuses a short reason and stores nothing, as the server does", async () => {
    const { backend, stored } = await seeded("demo-baseline-short");
    const before = await stored();
    await expect(backend.manage(baseline("short"))).rejects.toThrow(
      "Provide a baseline source or reason of at least 10 characters.",
    );
    expect(await stored()).toEqual(before);
  });
  it("saves an overhaul with a past service date, dated on it, as the server does", async () => {
    const { backend, stored } = await seeded("demo-service-past");
    await backend.manage({
      requestUuid: crypto.randomUUID(),
      reason: REASON,
      action: "component.service",
      uuid: engine.uuid,
      version: engine.version,
      operation: "overhaul",
      date: "2026-01-10",
    });
    const s = await stored();
    expect(s.management?.find((r) => r.uuid === engine.uuid)).toMatchObject({
      timeSinceOverhaul: 0,
      calendarOverhaulDate: "2026-01-10",
    });
    expect(
      s.management?.find((r) => r.kind === "componentMovement"),
    ).toMatchObject({ action: "OVERHAUL", date: "2026-01-10" });
    expect(s.audit[0]).toMatchObject({
      action: "component.service.overhaul",
      entityUuid: engine.uuid,
    });
  });
});

it("refuses unticking Helicopter under an inspection on the collective hourmeter and writes nothing, as the server does", async () => {
  const { backend, stored } = await demo("demo-aircraft-unreadable", (seed) => {
    seed.aircraft[0] = {
      ...seed.aircraft[0],
      helicopter: true,
      currentCyclicHobbs: 100 * 3600,
    };
    seed.inspections = [
      {
        uuid: "phase",
        aircraftUuid: seed.aircraft[0].uuid,
        reference: "Phase 2",
        description: "Phase inspection",
        dueSeconds: 200 * 3600,
        usageMeter: "collective",
      },
    ];
  });
  const before = await stored();
  await expect(
    backend.fleet({
      requestUuid: crypto.randomUUID(),
      reason: REASON,
      action: "aircraft.save",
      aircraft: {
        ...aircraftInputSchema.parse(before.aircraft[0]),
        helicopter: false,
      },
    }),
  ).rejects.toThrow(
    "Saving would leave no collective hourmeter reading for the inspections measured on it: Phase 2. Change or remove those inspections under Inspections first, or keep Helicopter selected with a Collective hourmeter reading.",
  );
  const s = await stored();
  expect(s.aircraft).toEqual(before.aircraft);
  expect(s.audit).toEqual(before.audit);
});

it("logs a submitted flight and problem report under the aircraft's program, as the server does", async () => {
  const { backend, stored } = await demo("demo-submit");
  const { user, aircraft } = await stored();
  const a = aircraft[0];
  const entry = () => ({
    programUuid: "demo-program",
    uuid: crypto.randomUUID(),
    authorId: user.id,
  });
  await backend.submit({
    ...entry(),
    kind: "flight",
    baseVersion: a.version,
    input: {
      aircraftUuid: a.uuid,
      pilotId: user.id,
      startTime: new Date(Date.now() - 3600000).toISOString(),
      hobbsOn: a.currentHobbs + 3600,
      landings: 1,
      cycles: 0,
      origin: "AAA",
      destination: "BBB",
      operation: "Private (Part 91)",
      flightRules: "VFR",
      remarks: "",
      discrepancy: "",
    },
  });
  await backend.submit({
    ...entry(),
    kind: "discrepancy",
    aircraftUuid: a.uuid,
    description: "Landing light out",
  });
  const [report, flight] = (await stored()).audit;
  const logged = { programUuid: "demo-program", aircraftUuid: a.uuid };
  expect(flight).toMatchObject({ ...logged, action: "flight.created" });
  expect(report).toMatchObject({ ...logged, action: "discrepancy.created" });
});

it("checks a demo flight's type against the demo's own list, as the server does", async () => {
  const { backend, stored } = await demo("demo-flight-types", (seed) =>
    changeDemoList(seed, [
      { action: "add", label: BANNER_TOW },
      { action: "retire", id: "maintenance-ferry" },
    ]),
  );
  await backend.submit(await nextDemoFlight(stored, BANNER_TOW, 3));
  // Retired after the entry was queued: it syncs as logged.
  await backend.submit(await nextDemoFlight(stored, FERRY, 2));
  const refused = await backend
    .submit(await nextDemoFlight(stored, "Glider tow", 1))
    .catch((e) => e);
  expect(refused).toBeInstanceOf(ConvexError);
  expect(refused).toMatchObject({
    data: "“Glider tow” is not a type of operation on this install. Edit the entry and choose one from the list.",
  });
  const operations = (await stored()).flights.map((f) => f.operation);
  expect(operations.slice(-2)).toEqual([BANNER_TOW, FERRY]);
});

it("refuses a demo review that changes a flight to a retired type, and keeps a held flight's own", async () => {
  let input!: FlightInput;
  const { backend, stored } = await demo("demo-review-types", (seed) => {
    input = { ...heldFlight(seed), operation: FERRY };
    seed.flights[1].operation = FERRY;
    changeDemoList(seed, [
      { action: "add", label: BANNER_TOW },
      { action: "retire", id: "banner-tow" },
      { action: "retire", id: "maintenance-ferry" },
    ]);
  });
  const before = await stored();
  const retyped = { ...input, operation: BANNER_TOW };
  await expect(
    backend.review("demo-held", "accept", REASON, retyped),
  ).rejects.toThrow(
    "“Banner tow” is retired. Choose a current type of operation.",
  );
  expect((await stored()).flights).toEqual(before.flights);
  await backend.review("demo-held", "accept", REASON, input);
  const held = (await stored()).flights.find((f) => f.uuid === "demo-held");
  expect(held).toMatchObject({ status: "accepted", operation: FERRY });
});

it("changes the demo's list through the same rules and shows it in every view", async () => {
  const { backend, stored } = await demo("demo-change-types");
  const { useWorkspace } = await import("./store");
  const retire: FlightTypeCommand = {
    action: "retire",
    id: "banner-tow",
    reason: SEASON_ENDED,
  };
  await backend.flightTypes({
    command: { action: "add", label: BANNER_TOW },
    version: 0,
  });
  await backend.flightTypes({ command: retire, version: 1 });
  const s = await stored();
  expect(s.settingVersions?.flightType?.map((row) => row.version)).toEqual([
    2, 1,
  ]);
  const [retired, added] = s.audit;
  expect(retired).toMatchObject({
    action: "flightType.retired",
    entityUuid: "flight-type",
    actorId: s.user.id,
    reason: SEASON_ENDED,
  });
  expect(added).toMatchObject({ action: "flightType.added" });
  expect(retired.programUuid).toBeUndefined();
  const tow = { id: "banner-tow", label: BANNER_TOW, retired: false };
  expect(JSON.parse(retired.before!)).toEqual(tow);
  expect(JSON.parse(retired.after!)).toEqual({ ...tow, retired: true });
  const banner = { id: "banner-tow", label: BANNER_TOW, retired: true };
  // Every demo role's view carries demoInstallProfile of the full snapshot.
  const profile = useWorkspace.getState().snapshot?.installProfile;
  expect(profile).toEqual(demoInstallProfile(s));
  expect(profile?.flightTypes?.types).toContainEqual(banner);
  await expect(
    backend.flightTypes({
      command: { action: "add", label: "Glider tow" },
      version: 1,
    }),
  ).rejects.toThrow(STALE_RECORD_MESSAGE);
  // Stale even when the command would change nothing now, as on the server.
  await expect(
    backend.flightTypes({
      command: { action: "restore", id: "private-91" },
      version: 1,
    }),
  ).rejects.toThrow(STALE_RECORD_MESSAGE);
  await expect(
    backend.flightTypes({
      command: { action: "retire", id: "private-91" },
      version: 2,
    }),
  ).rejects.toThrow("Make another type the default before retiring this one.");
  expect((await stored()).settingVersions).toEqual(s.settingVersions);
});

it("refuses a demo list change from anyone but a system administrator", async () => {
  const { backend, stored } = await demo("demo-types-refused", (seed) => {
    seed.user = { ...seed.user, isAdmin: false };
  });
  const before = (await stored()).settingVersions;
  await expect(
    backend.flightTypes({
      command: { action: "add", label: BANNER_TOW },
      version: 0,
    }),
  ).rejects.toThrow("Administrator permission required.");
  expect((await stored()).settingVersions).toEqual(before);
});

it("keeps email sending off in the demo and refuses every change, storing nothing", async () => {
  const { backend, stored } = await demo("demo-email");
  const before = await stored();
  expect(await backend.emailSettings()).toEqual({
    source: "none",
    fromAddress: null,
    sender: null,
    version: 0,
    lastTest: null,
  });
  const refusal =
    "Email settings need the connected app. Demo mode never stores API keys.";
  await expect(
    backend.saveEmailSettings({
      apiKey: "re_demo",
      fromAddress: "alerts@example.com",
      version: 0,
    }),
  ).rejects.toThrow(refusal);
  await expect(backend.sendTestEmail()).rejects.toThrow(refusal);
  await expect(backend.removeEmailSettings(0)).rejects.toThrow(refusal);
  expect(await stored()).toEqual(before);
});

it("keeps Ask AI off in the demo: no answer, no key, nothing stored and nothing queued", async () => {
  const { backend, stored } = await demo("demo-assistant");
  const { useWorkspace } = await import("./store");
  const before = await stored();
  expect(await backend.assistantStatus()).toEqual({
    settings: DEFAULT_ASSISTANT_SETTINGS,
    configured: false,
    spentUsd: 0,
    nearCap: false,
    month: capMonth(Date.now()),
  });
  expect(await backend.assistantAvailability()).toStrictEqual({ on: false });
  await expect(
    backend.askAssistant("And the next one?", [
      { question: "Which aircraft are due?", answer: "N206MA." },
    ]),
  ).rejects.toThrow(ASSISTANT_UNAVAILABLE_MESSAGE);
  await expect(
    backend.saveAssistantSettings({
      ...DEFAULT_ASSISTANT_SETTINGS,
      enabled: true,
    }),
  ).rejects.toThrow("Connect to the live app to set up Ask AI.");
  await expect(
    backend.updateAssistantKey({ key: "synthetic-demo-key-0000", version: 0 }),
  ).rejects.toThrow("Connect to the live app to set up Ask AI.");
  expect(await stored()).toEqual(before);
  expect(useWorkspace.getState().queue).toEqual([]);
  expect(await readQueue("demo-assistant")).toEqual([]);
});

it("keeps AI tool connections off in the demo: no token, no switch, nothing stored and nothing queued", async () => {
  const { backend, stored } = await demo("demo-mcp");
  const { useWorkspace } = await import("./store");
  const before = await stored();
  expect(await backend.mcpConnections()).toEqual({
    enabled: false,
    endpoint: null,
    tokens: [],
  });
  expect(await backend.mcpSettings()).toEqual({ enabled: false, version: 0 });
  await expect(backend.createMcpToken("Desk assistant")).rejects.toThrow(
    MCP_NEEDS_LIVE_ACCOUNT,
  );
  await expect(backend.revokeMcpToken("token-1")).rejects.toThrow(
    MCP_NEEDS_LIVE_ACCOUNT,
  );
  await expect(
    backend.saveMcpSettings({ enabled: true, version: 0 }),
  ).rejects.toThrow(MCP_NEEDS_LIVE_ACCOUNT);
  expect(await stored()).toEqual(before);
  expect(useWorkspace.getState().queue).toEqual([]);
  expect(await readQueue("demo-mcp")).toEqual([]);
});

// The demo has no administrator of its own to publish, so it reads the
// shipped drafts, as version 0, which the page labels the demo's.
it("reads each shipped legal draft as version 0 in the demo", async () => {
  const { backend } = await demo("demo-legal");
  expect(await backend.legalText("privacyNotice")).toEqual({
    version: 0,
    text: PRIVACY_TEMPLATE,
    savedAt: 0,
  });
  expect((await backend.legalText("termsOfUse"))?.text).toBe(TERMS_TEMPLATE);
});

it("lists no legal text versions and refuses to publish one in the demo", async () => {
  const { backend, stored } = await demo("demo-legal-publish");
  const before = await stored();
  expect(await backend.legalVersions("termsOfUse")).toEqual([]);
  await expect(
    backend.publishLegalText({
      kind: "termsOfUse",
      text: "Our terms.",
      reason: "First version",
      version: 0,
    }),
  ).rejects.toThrow(
    "Publishing needs the connected app. In the demo, an install's administrator publishes its own.",
  );
  expect(await stored()).toEqual(before);
});

it("appends nothing for a demo command that changes nothing", async () => {
  const { backend, stored } = await demo("demo-quiet-types");
  const retireFerry: FlightTypeCommand = {
    action: "retire",
    id: "maintenance-ferry",
  };
  await backend.flightTypes({ command: retireFerry, version: 0 });
  const before = await stored();
  const quiet: FlightTypeCommand[] = [
    retireFerry,
    { action: "restore", id: "private-91" },
    { action: "makeDefault", id: "private-91" },
    { action: "move", id: "commercial-135", to: 2 },
  ];
  for (const command of quiet)
    await backend.flightTypes({ command, version: 1 });
  const after = await stored();
  expect(after.settingVersions).toEqual(before.settingVersions);
  expect(after.audit).toEqual(before.audit);
});

it("fails a demo flight and review on a damaged list, as the server does, never reading the defaults", async () => {
  const { backend, stored } = await demo("demo-damaged-types", (seed) => {
    heldFlight(seed);
    seed.settingVersions = {
      flightType: [
        { version: 1, savedAt: 1, savedBy: "system", payload: "not json" },
      ],
    };
  });
  const before = await stored();
  const refused = await backend
    .submit(await nextDemoFlight(stored, "Private (Part 91)", 1))
    .catch((e) => e);
  // Held in the Sync center for a retry once the list is repaired.
  expect(refused).toBeInstanceOf(ConvexError);
  expect(refused).toMatchObject({
    data: "The stored flightType setting, version 1, cannot be read.",
  });
  const held = before.flights.find((f) => f.uuid === "demo-held")!;
  await expect(
    backend.review("demo-held", "accept", REASON, held),
  ).rejects.toBeInstanceOf(SettingPayloadError);
  const after = await stored();
  expect(after.flights).toEqual(before.flights);
  expect(after.audit).toEqual(before.audit);
});

// The Import logbook button needs flight permission on the aircraft, so an
// entry marked imported skips the one-year hold only for a user who has it.
it("refuses an imported flight without flight permission and stores nothing, as the server does", async () => {
  const { backend, stored } = await demo("demo-import-refused", (seed) => {
    seed.user.isAdmin = false;
    seed.user.groupIds = ["demo-pilots"];
    seed.groups[0].permissions = ["read", "discrepancy"];
  });
  const before = await stored();
  const refused = await backend.submit(importedFlight(before)).catch((e) => e);
  expect(refused).toBeInstanceOf(ConvexError);
  expect(refused).toMatchObject({ data: "Flight Program access denied." });
  const after = await stored();
  expect([after.flights, after.audit]).toEqual([before.flights, before.audit]);
});

it("takes a permitted import unheld and audits it as a logbook import, as the server does", async () => {
  const { backend, stored } = await demo("demo-import-permitted");
  const operation = importedFlight(await stored());
  expect(await backend.submit(operation)).toEqual({ status: "accepted" });
  const after = await stored();
  expect(after.flights.at(-1)).toMatchObject({
    uuid: operation.uuid,
    status: "accepted",
  });
  expect(after.audit[0]).toMatchObject({
    action: "flight.created",
    entityUuid: operation.uuid,
    reason: "Logbook import",
  });
});

it("refuses a report past the member's open-report limit as a ConvexError, as the server does", async () => {
  const { backend, stored } = await demo("demo-report-limit", (seed) => {
    seed.discrepancies = Array.from(
      { length: MAX_OPEN_REPORTS_PER_MEMBER },
      (_, i) => ({
        uuid: `open-${i}`,
        aircraftUuid: seed.aircraft[0].uuid,
        description: "Short",
        status: "open" as const,
        authorId: seed.user.id,
        createdAt: 0,
      }),
    );
  });
  const { user, aircraft } = await stored();
  const refused = await backend
    .submit({
      programUuid: "demo-program",
      uuid: crypto.randomUUID(),
      authorId: user.id,
      kind: "discrepancy",
      aircraftUuid: aircraft[0].uuid,
      description: "One more",
    })
    .catch((e) => e);
  expect(refused).toBeInstanceOf(ConvexError);
  expect(refused).toMatchObject({ data: REPORT_LIMIT_REFUSAL });
  expect((await stored()).discrepancies).toHaveLength(
    MAX_OPEN_REPORTS_PER_MEMBER,
  );
});

it("refuses a queued flight's malformed field in plain words, as the server does", async () => {
  const { backend, stored } = await demo("demo-flight-field");
  const before = await stored();
  const { user, aircraft } = before;
  const refused = await backend
    .submit({
      programUuid: "demo-program",
      uuid: crypto.randomUUID(),
      authorId: user.id,
      kind: "flight",
      baseVersion: aircraft[0].version,
      input: {
        aircraftUuid: aircraft[0].uuid,
        pilotId: user.id,
        startTime: new Date(Date.now() - 3600000).toISOString(),
        hobbsOn: aircraft[0].currentHobbs + 3600,
        landings: 1.5,
        cycles: 0,
        origin: "AAA",
        destination: "BBB",
        operation: "Private (Part 91)",
        flightRules: "VFR",
        remarks: "",
        discrepancy: "",
      },
    })
    .catch((e: unknown) => e);
  expect(refused).toBeInstanceOf(ConvexError);
  expect(refused).toMatchObject({
    data: "Landings must be a whole number from 0 to 1,000.",
  });
  expect(await stored()).toEqual(before);
});

// The server receives FlightForm's cleared fields absent; the demo, undefined.
it.each([
  ["left out", {}],
  ["set undefined", { copilotId: undefined, tachOn: undefined }],
])(
  "clears the copilot and a reading the review has %s, as the server does",
  async (_, cleared) => {
    let input!: FlightInput;
    const { backend, stored } = await demo(`demo-clear-${_}`, (seed) => {
      input = heldFlight(seed);
      seed.flights[1].copilotId = seed.user.id;
      seed.flights[1].tachOn = seed.aircraft[0].currentTach + 3600;
    });
    const opening = (await stored()).aircraft[0];
    await backend.review("demo-held", "accept", REASON, {
      ...input,
      ...cleared,
    });
    const s = await stored();
    const flight = s.flights.find((f) => f.uuid === "demo-held")!;
    expect(flight.copilotId).toBeUndefined();
    expect(flight.tachOn).toBeUndefined();
    expect(s.aircraft[0].currentTach).toBe(opening.currentTach);
    const log = s.audit.find((e) => e.action === "flight.reviewed")!;
    expect(JSON.parse(log.after!)).toEqual(flight);
  },
);

it.each([
  [
    "a member who is not an administrator",
    {},
    (s: Snapshot) => (s.user = { ...s.members[1] }),
    "Flight Program administrator required.",
  ],
  [
    "a short reason",
    { reason: "ok" },
    undefined,
    "Provide a meaningful review explanation.",
  ],
  [
    "a reason over 5000 characters",
    { reason: "x".repeat(5001) },
    undefined,
    "Provide a meaningful review explanation.",
  ],
  ["a missing flight", { uuid: "missing" }, undefined, "Flight not found."],
  [
    "a change of aircraft",
    { input: { aircraftUuid: "demo-208" } },
    undefined,
    "A correction cannot change aircraft.",
  ],
  [
    "a change to the problem report",
    { input: { discrepancy: "Loose cowling" } },
    undefined,
    "Use the discrepancy workflow to update problem reports.",
  ],
  [
    "an unknown pilot",
    { input: { pilotId: "ghost" } },
    undefined,
    "Pilot not found.",
  ],
  [
    "a new copilot outside the Flight Program",
    { input: { copilotId: "outsider" } },
    (s: Snapshot) =>
      s.members.push({ ...s.members[1], id: "outsider", groupIds: [] }),
    "Pilot must belong to this Flight Program.",
  ],
  [
    "a rejection without the aircraft's reading",
    { decision: "reject" as const, input: { hobbsOn: undefined } },
    undefined,
    "The hobbs reading is required for this aircraft.",
  ],
])(
  "refuses a review with %s, with the server's message, and changes nothing",
  async (_, change, edit, message) => {
    let input!: FlightInput;
    const { backend, stored } = await demo(`demo-review-${message}`, (seed) => {
      input = heldFlight(seed);
      edit?.(seed);
    });
    const before = await stored();
    const error = await backend
      .review(
        "uuid" in change ? change.uuid : "demo-held",
        "decision" in change ? change.decision : "accept",
        "reason" in change ? change.reason : REASON,
        { ...input, ...("input" in change ? change.input : {}) },
      )
      .catch((e) => e);
    expect(error).toBeInstanceOf(Rejection);
    expect(error).toMatchObject({ message });
    expect(await stored()).toEqual(before);
  },
);

it("audits AD changes as the server does: with the program, newest first", async () => {
  const { backend, stored } = await demo("demo-ad");
  const before = await stored();
  const aircraftUuid = before.aircraft[0].uuid;
  const source = (number: string) => ({
    ...blankAD(aircraftUuid).source,
    number,
    subject: "Inspect",
  });
  await backend.saveAD({
    kind: "import",
    aircraftUuid,
    entries: [source("2099-02-02"), source("2099-01-01")].map((s) => ({
      source: s,
      componentUuid: "",
    })),
  });
  const s = await stored();
  const saved = (number: string) =>
    s.airworthiness!.find((r) => r.source.number === number)!;
  const row = (r: AD) => ({
    uuid: expect.any(String),
    programUuid: r.programUuid,
    actorId: s.user.id,
    at: expect.any(Number),
    action: "ad.import",
    entityUuid: r.uuid,
    aircraftUuid,
    reason: undefined,
    before: undefined,
    after: JSON.stringify(adAuditRecord(r)),
  });
  expect(saved("2099-01-01").programUuid).toBe("demo-program");
  expect(s.audit).toEqual([
    row(saved("2099-01-01")),
    row(saved("2099-02-02")),
    ...before.audit,
  ]);
});

const COMPLIANCE_UUID = "7b0d1a52-6c1e-4f3a-9a52-1d3c5e7f9a01";
const CORRECTION_UUID = "7b0d1a52-6c1e-4f3a-9a52-1d3c5e7f9a02";

// A recorded compliance of the demo's 206, due 100 hours on.
function adWithCompliance(): AD {
  const r = blankAD("demo-206");
  r.version = 1;
  r.programUuid = "demo-program";
  r.source.number = "2026-01-01";
  r.source.subject = "Inspect";
  r.applicability = "Applicable";
  r.reviewRequired = false;
  const task = {
    ...blankADTask(),
    description: "Inspect",
    recurrence: "Recurring" as const,
    intervalHours: 100,
    dueHours: 2440,
  };
  r.tasks = [task];
  r.history = [
    {
      uuid: COMPLIANCE_UUID,
      taskUuid: task.uuid,
      date: "2026-01-02",
      hours: 2340,
      cycles: null,
      method: "Inspected per paragraph (g)",
      serviceBulletin: "",
      terminatedBy: "",
      workOrderUuid: "",
      mechanic: "Mechanic",
      certificate: "A&P 123",
      evidence: "Logbook page 4",
      recordedAt: 0,
      recordedBy: "",
    },
  ];
  return r;
}

const CORRECTION_REASON = "Hours copied from the wrong logbook page";
// Shorter than the 2,440 h the compliance gives, as a person may set it.
const HAND_SET_LIMIT = 2400;
const correctionOf = (r: AD) => ({
  kind: "correct" as const,
  uuid: r.uuid,
  version: r.version,
  corrects: r.history[0].uuid,
  reason: CORRECTION_REASON,
  entry: { ...r.history[0], uuid: CORRECTION_UUID, hours: 2330 },
});

it.each<[string, Group["permissions"], string | undefined]>([
  [
    "lets a member with maintenance on the aircraft correct AD compliance, as the server does",
    ["read", "maintenance"],
    undefined,
  ],
  [
    "refuses a correction to a member without maintenance on the aircraft, with the server's message, and changes nothing",
    ["read"],
    "Aircraft maintenance permission required.",
  ],
])("%s", async (_, permissions, refusal) => {
  const ad = adWithCompliance();
  const { backend, stored } = await demo(
    `demo-correct-${permissions.length}`,
    (seed) => {
      seed.airworthiness = [ad];
      seed.groups.push({
        id: "demo-members",
        name: "Members",
        programUuid: "demo-program",
        aircraftIds: ["demo-206"],
        permissions,
      });
      seed.user = { ...seed.user, isAdmin: false, groupIds: ["demo-members"] };
    },
  );
  const before = await stored();
  const command = correctionOf(ad);
  if (refusal) {
    const error = await backend.saveAD(command).catch((e) => e);
    expect(error).toBeInstanceOf(Rejection);
    expect(error).toMatchObject({ message: refusal });
    expect(await stored()).toEqual(before);
    return;
  }
  await backend.saveAD(command);
  const s = await stored();
  const saved = s.airworthiness!.find((r) => r.uuid === ad.uuid)!;
  expect(saved.history).toHaveLength(2);
  expect(saved.history[1]).toMatchObject({
    corrects: COMPLIANCE_UUID,
    correctionReason: CORRECTION_REASON,
    hours: 2330,
  });
  expect(saved.tasks[0].dueHours).toBe(2430);
  expect(s.audit[0]).toMatchObject({
    action: "ad.correct",
    actorId: s.user.id,
    entityUuid: ad.uuid,
    programUuid: "demo-program",
    reason: CORRECTION_REASON,
  });
});

// ADR-0027: only a correction that changes a field the due is worked out
// from recalculates the limits, here as the server does.
it.each<[string, Partial<ADCompliance>, number]>([
  [
    "keeps a limit set by hand through a correction of the evidence text",
    // correctionOf changes the hours, so this one gives the original's back.
    { evidence: "Logbook page 5", hours: 2340 },
    HAND_SET_LIMIT,
  ],
  [
    "recalculates a limit set by hand when the correction changes the hours",
    { hours: 2330 },
    2430,
  ],
])("%s", async (name, patch, dueHours) => {
  const ad = adWithCompliance();
  ad.tasks[0].dueHours = HAND_SET_LIMIT;
  const { backend, stored } = await demo(
    `demo-correct-limit-${name.length}`,
    (seed) => {
      seed.airworthiness = [ad];
    },
  );
  const command = correctionOf(ad);
  await backend.saveAD({ ...command, entry: { ...command.entry, ...patch } });
  const saved = (await stored()).airworthiness!.find(
    (r) => r.uuid === ad.uuid,
  )!;
  expect(saved.history).toHaveLength(2);
  expect(saved.tasks[0].dueHours).toBe(dueHours);
});

// ADR-0027, as the server pins it: the action repeats by hours alone, so a
// correction of the cycles or the date moves no limit it counts from, and the
// limits a person set by hand stay.
const HAND_SET_DATE = "2026-09-01";
const SECOND_UUID = "7b0d1a52-6c1e-4f3a-9a52-1d3c5e7f9a03";
// The AD with limits set by hand (they read Overdue on 2026-12-01) and the
// entries `more` gives after its first, whose correction is `patch`.
async function correctWithHandSetLimits(
  namespace: string,
  patch: Partial<ADCompliance>,
  more: (ad: AD) => ADCompliance[] = () => [],
) {
  const ad = adWithCompliance();
  ad.history.push(...more(ad));
  Object.assign(ad.tasks[0], {
    dueHours: HAND_SET_LIMIT,
    dueDate: HAND_SET_DATE,
  });
  const { backend, stored } = await demo(namespace, (seed) => {
    seed.airworthiness = [ad];
  });
  const command = correctionOf(ad);
  await backend.saveAD({ ...command, entry: { ...command.entry, ...patch } });
  const s = await stored();
  const saved = s.airworthiness!.find((r) => r.uuid === ad.uuid)!;
  return {
    saved,
    limits: [saved.tasks[0].dueHours, saved.tasks[0].dueDate],
    status: adTaskStatus(s, saved, saved.tasks[0], "2026-12-01"),
  };
}

it.each<[string, Partial<ADCompliance>, [number, string], string]>([
  [
    "keeps hand-set limits through a correction of the cycles",
    { hours: 2340, cycles: 7 },
    [HAND_SET_LIMIT, HAND_SET_DATE],
    "Overdue",
  ],
  [
    "keeps hand-set limits through a correction of the date",
    { hours: 2340, date: "2026-01-03" },
    [HAND_SET_LIMIT, HAND_SET_DATE],
    "Overdue",
  ],
  [
    "recalculates hand-set limits when the correction changes the hours",
    { hours: 2330 },
    [2430, ""],
    "Scheduled",
  ],
])(
  "%s on an action with no day interval",
  async (name, patch, limits, status) => {
    const done = await correctWithHandSetLimits(
      `demo-correct-unused-${name.length}`,
      patch,
    );
    expect(done.saved.history).toHaveLength(2);
    expect(done.limits).toEqual(limits);
    expect(done.status).toBe(status);
  },
);

// Another entry taking over the setting is judged the same way: the first
// entry, dated past the second, sets the due. Both are at 2,340 h.
it.each<[string, Partial<ADCompliance>, [number, string], string]>([
  [
    "keeps hand-set limits when the entry that takes over gives the same limits",
    { hours: 2340, date: "2026-03-11" },
    [HAND_SET_LIMIT, HAND_SET_DATE],
    "Overdue",
  ],
  [
    "recalculates hand-set limits when the entry that takes over gives other limits",
    { hours: 2330, date: "2026-03-11" },
    [2430, ""],
    "Scheduled",
  ],
])("%s", async (name, patch, limits, status) => {
  const done = await correctWithHandSetLimits(
    `demo-correct-takeover-${name.length}`,
    patch,
    (ad) => [{ ...ad.history[0], uuid: SECOND_UUID, date: "2026-03-10" }],
  );
  expect(done.saved.history).toHaveLength(3);
  expect(done.limits).toEqual(limits);
  expect(done.status).toBe(status);
});

const FULL = "This record already has the maximum of 25 attachments.";
const SIGNED = { userId: "demo-admin", name: "Alex Morgan", at: 1 };
const STORED = { name: "old.pdf", size: 1, uploadedAt: 0, url: "" };
const pdf = () =>
  new File(["%PDF-1.4"], "scan.pdf", { type: "application/pdf" });
const full = <T>(file: (i: number) => T) =>
  Array.from({ length: MAX_ATTACHMENTS }, (_, i) => file(i));

// The seed plus an open job card signed on its step, by its technician and by
// its inspector; an open work order; a component; and a draft purchase order.
function withRecords(s: Snapshot) {
  s.taskCards = [];
  s.workOrders = [];
  s.management = [workOrderComponent()];
  const card = saveTaskCard(s, taskCardCommand());
  s.taskCards = [
    {
      ...card,
      technicianSignoff: SIGNED,
      inspectionSignoff: SIGNED,
      stepSignoffs: { [card.steps[0].uuid]: SIGNED },
    },
  ];
  saveWorkOrder(s, workOrderCommand());
  s.purchaseOrders = [
    poSchema.parse({
      uuid: "po",
      version: 0,
      vendor: "Vendor",
      vendorContact: "",
      shipTo: "Hangar",
      expectedDate: "",
      currency: "USD",
      shippingCents: 0,
      notes: "",
      lines: [
        {
          uuid: "line",
          stockUuid: "",
          locationUuid: "store",
          partNumber: "TIRE",
          description: "Tire",
          quantity: 1,
          unitCents: 0,
          kind: "part",
        },
      ],
      programUuid: "demo-program",
      number: "PO-1",
      phase: "draft",
      revision: 0,
      createdAt: 0,
      updatedAt: 0,
      shipments: [],
      receipts: [],
      history: [],
    }),
  ];
}

it("logs a receipt's file on the order and on each item it received, as the server does (T3)", async () => {
  const { backend, stored } = await demo("demo-po-file", (seed) => {
    withRecords(seed);
    seed.purchaseOrders![0].receipts = [
      {
        uuid: "receipt",
        date: "2026-01-01",
        invoice: "",
        notes: "",
        actorId: seed.user.id,
        lines: [
          {
            lineUuid: "line",
            quantity: 1,
            condition: "new",
            itemUuids: ["tire-lot"],
            serials: [],
          },
        ],
      },
    ];
  });
  await backend.attachPOFile("po", "receipt", pdf());
  const file = { name: "scan.pdf", size: pdf().size };
  expect((await stored()).audit.slice(0, 2).reverse()).toMatchObject([
    {
      action: "purchaseOrder.attachment",
      entityUuid: "po",
      programUuid: "demo-program",
      reason: "Receipt attachment uploaded",
      after: JSON.stringify({ ...file, receiptUuid: "receipt" }),
    },
    {
      action: "inventory.attachment",
      entityUuid: "tire-lot",
      programUuid: "demo-program",
      reason: "Receipt attachment from PO-1",
      after: JSON.stringify(file),
    },
  ]);
});

it("files evidence on a signed job card: every signoff cleared, at a new version", async () => {
  const { backend, stored } = await demo("demo-evidence", (seed) => {
    withRecords(seed);
    // Another card's full set of files does not limit this one.
    seed.taskEvidence = full((i) => ({
      ...STORED,
      uuid: `file-${i}`,
      taskCardUuid: "another-card",
      category: "photo" as const,
    }));
  });
  const card = (await stored()).taskCards![0];
  await backend.attachTaskEvidence(card.uuid, "parts-traceability", pdf());
  const s = await stored();
  const evidence = s.taskEvidence!.at(-1)!;
  expect(evidence).toMatchObject({
    taskCardUuid: card.uuid,
    category: "parts-traceability",
    name: "scan.pdf",
    url: expect.stringMatching(/^data:application\/pdf;base64,/),
  });
  expect(s.taskCards).toEqual([
    {
      ...card,
      technicianSignoff: null,
      inspectionSignoff: null,
      stepSignoffs: {},
      version: card.version + 1,
      updatedAt: evidence.uploadedAt,
    },
  ]);
  expect(s.audit[0]).toMatchObject({
    action: "taskCard.evidence",
    entityUuid: card.uuid,
    aircraftUuid: card.aircraftUuid,
    before: JSON.stringify(card),
    after: JSON.stringify({
      ...s.taskCards![0],
      evidenceName: "scan.pdf",
      category: "parts-traceability",
    }),
  });
});

it.each<
  [string, (s: Snapshot) => void, (backend: Backend, s: Snapshot) => unknown]
>([
  [
    "a job card",
    (s) =>
      (s.taskEvidence = full((i) => ({
        ...STORED,
        uuid: `file-${i}`,
        taskCardUuid: s.taskCards![0].uuid,
        category: "photo",
      }))),
    (backend, s) =>
      backend.attachTaskEvidence(s.taskCards![0].uuid, "photo", pdf()),
  ],
  [
    "a work order",
    (s) =>
      (s.workOrderAttachments = full((i) => ({
        ...STORED,
        uuid: `file-${i}`,
        workOrderUuid: s.workOrders![0].uuid,
      }))),
    (backend, s) => backend.attachWorkOrderFile(s.workOrders![0].uuid, pdf()),
  ],
  [
    "an inventory item",
    (s) =>
      (s.inventoryAttachments = full((i) => ({
        ...STORED,
        uuid: `file-${i}`,
        stockUuid: "engine",
        type: "application/pdf",
      }))),
    (backend) => backend.attachInventoryFile("engine", pdf()),
  ],
  [
    "a purchase order",
    (s) =>
      (s.purchaseOrderFiles = full((i) => ({
        ...STORED,
        uuid: `file-${i}`,
        poUuid: "po",
        type: "application/pdf",
      }))),
    (backend) => backend.attachPOFile("po", undefined, pdf()),
  ],
])(
  "refuses another attachment on %s that holds the maximum, as the server does",
  async (record, fill, attach) => {
    const { backend, stored } = await demo(`demo-full-${record}`, (seed) => {
      withRecords(seed);
      fill(seed);
    });
    const before = await stored();
    const error = await Promise.resolve(attach(backend, before)).catch(
      (e) => e,
    );
    expect(error).toBeInstanceOf(Rejection);
    expect(error).toMatchObject({ message: FULL });
    expect(await stored()).toEqual(before);
  },
);

it.each<
  [string, string, (backend: Backend, s: Snapshot, file: File) => unknown]
>([
  [
    "job-card evidence",
    "PDF, JPEG or PNG",
    (backend, s, file) =>
      backend.attachTaskEvidence(s.taskCards![0].uuid, "photo", file),
  ],
  [
    "a work-order attachment",
    "PDF, JPEG or PNG",
    (backend, s, file) =>
      backend.attachWorkOrderFile(s.workOrders![0].uuid, file),
  ],
  [
    "an aircraft photo",
    "JPEG, PNG or WebP",
    (backend, s, file) => backend.uploadAircraftPhoto(s.aircraft[0].uuid, file),
  ],
  [
    "a license copy",
    "PDF, JPEG, PNG, WebP, HEIC or HEIF",
    (backend, s, file) => backend.uploadCertification(s.user.id, "pilot", file),
  ],
])(
  "refuses %s whose first bytes are not its declared type, naming its %s types as the server does",
  async (upload, types, attach) => {
    const { backend, stored } = await demo(`demo-renamed-${upload}`, (seed) =>
      withRecords(seed),
    );
    const before = await stored();
    const renamed = new File(["<html><body>x</body></html>"], "IMG_1.jpg", {
      type: "image/jpeg",
    });
    const error = await Promise.resolve(attach(backend, before, renamed)).catch(
      (e) => e,
    );
    expect(error).toBeInstanceOf(Rejection);
    expect(error).toMatchObject({
      message: `This file's contents do not match its type. Choose a ${types} file.`,
    });
    expect(await stored()).toEqual(before);
  },
);

const MANUAL: Manual = {
  uuid: "manual",
  aircraftUuid: "demo-206",
  title: "Pilot handbook",
  documentNumber: "PH-1",
  revision: "A",
  revisionDate: "2026-01-01",
  applicability: {
    kind: "aircraft",
    manufacturer: "Cessna",
    model: "206",
    partNumber: "",
  },
  filename: "handbook.pdf",
  size: 10,
  pageCount: 2,
  uploadedAt: 1,
  uploadedBy: "demo-admin",
};

it("refuses a manual whose first bytes are not a PDF's, keeping nothing, as the server does", async () => {
  const { backend, stored } = await demo("demo-manual-disguised");
  const before = await stored();
  const body = "<html>....";
  const disguised = new File([body], "handbook.pdf", {
    type: "application/pdf",
  });
  const { uuid: _uuid, uploadedAt: _at, uploadedBy: _by, ...input } = MANUAL;
  await expect(
    backend.uploadManual({ ...input, size: body.length }, disguised),
  ).rejects.toThrow("Uploaded file is not a PDF.");
  expect(await stored()).toEqual(before);
});

it("audits a manual edit with the six editable fields before, as the server does", async () => {
  const { backend, stored } = await demo("demo-manual-edit", (seed) => {
    seed.manuals = [MANUAL];
  });
  const edit = {
    title: "Pilot handbook",
    documentNumber: "PH-2",
    revision: "B",
    revisionDate: "2026-02-01",
    aircraftUuid: "demo-208",
  };
  await backend.editManual(MANUAL.uuid, edit);
  const s = await stored();
  expect(s.manuals).toEqual([{ ...MANUAL, ...edit, applicability: undefined }]);
  expect(s.audit[0]).toMatchObject({
    action: "manual.edit",
    entityUuid: MANUAL.uuid,
    aircraftUuid: "demo-206",
    before: JSON.stringify({
      title: "Pilot handbook",
      documentNumber: "PH-1",
      revision: "A",
      revisionDate: "2026-01-01",
      aircraftUuid: "demo-206",
      applicability: MANUAL.applicability,
    }),
    after: JSON.stringify(edit),
  });
});

const PROGRAM = "demo-program";
const address = (uuid: string, name: string, version = 0) => ({
  uuid,
  version,
  name,
  address: addressSchema.parse({
    street: "123 Main St",
    city: "Wichita",
    region: "KS",
    postalCode: "67209",
    country: "USA",
    contactName: "Receiving",
    email: "receiving@example.com",
    phone: "316 555 0100",
  }),
});
const kept = (uuid: string, name: string, programUuid = PROGRAM) => ({
  ...address(uuid, name, 1),
  programUuid,
});

it("saves an address as its next version, named and confirmed", async () => {
  const { backend, stored } = await demo("demo-address");
  const saved = await backend.saveAddress(PROGRAM, address("a", " Hangar "));
  expect(saved).toEqual({
    ...address("a", "Hangar", 1),
    address: {
      ...address("a", "").address,
      addressName: "Hangar",
      confirmed: true,
    },
    programUuid: PROGRAM,
  });
  expect((await stored()).savedAddresses).toEqual([saved]);
});

it("audits an address edit as the server does: the program, before and after", async () => {
  const { backend, stored } = await demo("demo-address-audit");
  const first = await backend.saveAddress(PROGRAM, address("a", "Hangar"));
  const second = await backend.saveAddress(PROGRAM, {
    ...address("a", "Depot", 1),
  });
  const [edit, create] = (await stored()).audit;
  expect(create).toMatchObject({
    action: "address.saved",
    entityUuid: "a",
    programUuid: PROGRAM,
    before: undefined,
    after: JSON.stringify(first),
  });
  expect(edit).toMatchObject({
    action: "address.saved",
    programUuid: PROGRAM,
    before: JSON.stringify(first),
    after: JSON.stringify(second),
  });
  const history = await backend.auditPage({
    entityUuid: "a",
    cursor: null,
    numItems: 10,
  });
  expect(history.page.map((e) => e.uuid)).toEqual([edit.uuid, create.uuid]);
});

it.each<[string, (s: Snapshot) => void, ReturnType<typeof address>, string]>([
  [
    "a member who is not a program administrator",
    (s) => (s.user = { ...s.members[1], activeProgramUuid: PROGRAM }),
    address("a", "Hangar"),
    "Flight Program administrator required.",
  ],
  [
    "an incomplete entry",
    () => {},
    { ...address("a", "Hangar"), name: " " },
    "Enter an address name and complete the recipient name, address, email and phone fields.",
  ],
  [
    "an address of another program",
    (s) => (s.savedAddresses = [kept("a", "Hangar", "second")]),
    address("a", "Hangar", 1),
    "Address not found in this Flight Program.",
  ],
  [
    "a stale version",
    (s) => (s.savedAddresses = [kept("a", "Hangar")]),
    address("a", "Hangar"),
    "Address changed. Reopen it before saving.",
  ],
  [
    "a name another address uses",
    (s) => (s.savedAddresses = [kept("a", "Hangar")]),
    address("b", "HANGAR"),
    "An address with this name already exists in this program. Select it or use another name.",
  ],
  [
    "a new address beyond the 200 a program keeps",
    (s) =>
      (s.savedAddresses = Array.from({ length: 200 }, (_, i) =>
        kept(`kept-${i}`, `Hangar ${i}`),
      )),
    address("new", "Another hangar"),
    "A Flight Program can keep up to 200 saved addresses. Edit an existing address instead.",
  ],
])(
  "refuses an address save for %s with the server's message and changes nothing",
  async (_, edit, input, message) => {
    const { backend, stored } = await demo(`demo-address-${message}`, edit);
    const before = await stored();
    const error = await backend.saveAddress(PROGRAM, input).catch((e) => e);
    expect(error).toBeInstanceOf(Rejection);
    expect(error).toMatchObject({ message });
    expect(await stored()).toEqual(before);
  },
);

const MONITOR: FaaMonitor = {
  aircraftUuid: "demo-206",
  enabled: false,
  terms: [],
  error: "The FAA did not answer.",
  runId: "run-1",
  candidates: [],
};

it("configures an FAA monitor as the server does: the run and its error reset", async () => {
  const { backend, stored } = await demo("demo-faa-configure", (seed) => {
    seed.faaMonitors = [MONITOR];
  });
  await backend.faaCommand({
    kind: "configure",
    aircraftUuid: MONITOR.aircraftUuid,
    enabled: true,
    terms: ["IO-540"],
  });
  expect((await stored()).faaMonitors).toEqual([
    {
      ...MONITOR,
      enabled: true,
      terms: ["IO-540"],
      runId: "",
      error: "Settings changed. Run a check to verify coverage.",
    },
  ]);
});

// The demo once logged no FAA command or program selection, worded the
// permission refusal its own way and had no monitor cap.
it("audits an FAA command and a program selection as the server does", async () => {
  const { backend, stored } = await demo("demo-faa-audit");
  const command = {
    kind: "configure" as const,
    aircraftUuid: MONITOR.aircraftUuid,
    enabled: true,
    terms: ["IO-540"],
  };
  await backend.faaCommand(command);
  await backend.selectProgram(PROGRAM);
  const [selected, configured] = (await stored()).audit;
  expect(configured).toMatchObject({
    action: "faa.configure",
    entityUuid: MONITOR.aircraftUuid,
    aircraftUuid: MONITOR.aircraftUuid,
    programUuid: PROGRAM,
    after: JSON.stringify(command),
  });
  expect(selected).toMatchObject({
    action: "program.selected",
    entityUuid: PROGRAM,
    programUuid: PROGRAM,
  });
});

it("refuses a 26th monitored aircraft with the server's cap", async () => {
  const { backend, stored } = await demo("demo-faa-cap", (seed) => {
    const [first] = seed.aircraft;
    for (let i = 0; i < MAX_ENABLED_FAA_MONITORS; i++) {
      seed.aircraft.push({ ...first, uuid: `other-${i}` });
      (seed.faaMonitors ??= []).push({
        ...MONITOR,
        aircraftUuid: `other-${i}`,
        enabled: true,
      });
    }
  });
  const before = await stored();
  const error = await backend
    .faaCommand({
      kind: "configure",
      aircraftUuid: MONITOR.aircraftUuid,
      enabled: true,
      terms: [],
    })
    .catch((e) => e);
  expect(error).toBeInstanceOf(Rejection);
  expect(error).toMatchObject({
    message: `A Flight Program can monitor at most ${MAX_ENABLED_FAA_MONITORS} aircraft daily. Turn off monitoring on another aircraft first.`,
  });
  expect(await stored()).toEqual(before);
});

it.each<[string, (backend: Backend) => Promise<unknown>]>([
  [
    "Aircraft maintenance permission required.",
    (backend) =>
      backend.faaCommand({
        kind: "configure",
        aircraftUuid: "unknown-aircraft",
        enabled: true,
        terms: [],
      }),
  ],
  [
    "Candidate not found.",
    (backend) =>
      backend.faaCommand({
        kind: "review",
        aircraftUuid: MONITOR.aircraftUuid,
        id: "unknown",
        reason: "Not applicable",
      }),
  ],
  [
    "Flight Program access denied.",
    (backend) => backend.selectProgram("unknown-program"),
  ],
])(
  "refuses with the server's Rejection %s and changes nothing",
  async (message, run) => {
    const { backend, stored } = await demo(`demo-refuse-${message}`, (seed) => {
      seed.faaMonitors = [MONITOR];
    });
    const before = await stored();
    const error = await run(backend).catch((e) => e);
    expect(error).toBeInstanceOf(Rejection);
    expect(error).toMatchObject({ message });
    expect(await stored()).toEqual(before);
  },
);

it.each<[string, (s: Snapshot) => void, string]>([
  [
    "Inventory administrator access required.",
    (s) => {
      withRecords(s);
      s.user = { ...s.user, isAdmin: false, groupIds: [] };
    },
    "po",
  ],
  ["PO not found.", withRecords, "no-such-po"],
])(
  "refuses a purchase-order file with the server's %s",
  async (message, edit, poUuid) => {
    const { backend, stored } = await demo(`demo-po-file-${poUuid}`, edit);
    const before = await stored();
    const error = await backend
      .attachPOFile(poUuid, undefined, pdf())
      .catch((e) => e);
    expect(error).toMatchObject({ message });
    expect(await stored()).toEqual(before);
  },
);

it("creates an account as the server does: administrators only, email and name normalized", async () => {
  const password = "a-long-demo-password-1";
  const { backend, stored } = await demo("demo-create-user");
  const id = await backend.createUser(
    " New@Example.TEST ",
    " New User ",
    password,
  );
  expect((await stored()).members.find((m) => m.id === id)).toMatchObject({
    email: "new@example.test",
    name: "New User",
  });
  const member = await demo("demo-create-user-member", (seed) => {
    seed.user = { ...seed.user, isAdmin: false };
  });
  const before = await member.stored();
  const error = await member.backend
    .createUser("other@example.test", "Other", password)
    .catch((e) => e);
  expect(error).toMatchObject({
    message: "Administrator permission required.",
  });
  expect(await member.stored()).toEqual(before);
});

it("refuses a group id no group has, as the server does", async () => {
  const { backend, stored } = await demo("demo-unknown-group");
  const before = await stored();
  const pilot = before.members.find((m) => !m.isAdmin)!;
  const error = await backend
    .updateUser({ ...pilot, groupIds: [...pilot.groupIds, "no-such-group"] })
    .catch((e) => e);
  expect(error).toBeInstanceOf(Rejection);
  expect(error).toMatchObject({ message: "Group not found." });
  expect(await stored()).toEqual(before);
});

it("trims a name saved under Edit access and refuses a blank or long one, as the server does", async () => {
  const { backend, stored } = await demo("demo-member-name");
  const before = await stored();
  const pilot = before.members.find((m) => !m.isAdmin)!;
  for (const name of ["   ", "x".repeat(ACCOUNT_NAME_MAX_LENGTH + 1)])
    await expect(backend.updateUser({ ...pilot, name })).rejects.toThrow(
      "Enter a name of up to 150 characters.",
    );
  expect(await stored()).toEqual(before);
  await backend.updateUser({ ...pilot, name: " Jordan Q. Lee " });
  expect((await stored()).members.find((m) => m.id === pilot.id)?.name).toBe(
    "Jordan Q. Lee",
  );
});

// The seed plus a write-only group in the program and a group elsewhere.
function withGroups(s: Snapshot) {
  const group = (id: string, fields: Partial<Group>): Group => ({
    id,
    name: id,
    programUuid: PROGRAM,
    aircraftIds: [],
    permissions: ["read"],
    ...fields,
  });
  s.groups.push(
    group("writers", { permissions: ["flight"] }),
    group("elsewhere", { programUuid: "second" }),
  );
}

const PILOT = "demo-pilot";
it.each<[string, (backend: Backend) => Promise<unknown>, string]>([
  [
    "a group of another program",
    (backend) =>
      backend.updateProgramAccess(PILOT, PROGRAM, ["elsewhere"], false),
    "Users can only be assigned groups in this Flight Program.",
  ],
  [
    "no group",
    (backend) => backend.updateProgramAccess(PILOT, PROGRAM, [], false),
    "Select at least one permission group or remove program access.",
  ],
  [
    "groups without read access",
    (backend) =>
      backend.updateProgramAccess(PILOT, PROGRAM, ["writers"], false),
    "Select a group with read access.",
  ],
  [
    "groups without read access, adding someone",
    (backend) =>
      backend.addExistingProgramUser("jordan@example.test", PROGRAM, [
        "writers",
      ]),
    "Select a group with read access.",
  ],
  [
    "a group of another program, adding someone",
    (backend) =>
      backend.addExistingProgramUser("jordan@example.test", PROGRAM, [
        "demo-pilots",
        "elsewhere",
      ]),
    "Users can only be assigned groups in this Flight Program.",
  ],
])(
  "refuses a member's access with %s, with the server's message",
  async (label, run, message) => {
    const { backend, stored } = await demo(`demo-access-${label}`, withGroups);
    const before = await stored();
    const error = await run(backend).catch((e) => e);
    expect(error).toBeInstanceOf(Rejection);
    expect(error).toMatchObject({ message });
    expect(await stored()).toEqual(before);
  },
);

it("creates a program user with the email and name normalized and the groups once each", async () => {
  const { backend, stored } = await demo("demo-create-user");
  const id = await backend.createProgramUser(
    " Sam@Example.TEST ",
    " Sam Rivera ",
    "correct horse battery staple 42",
    PROGRAM,
    ["demo-pilots", "demo-pilots"],
  );
  expect((await stored()).members.at(-1)).toEqual({
    id,
    email: "sam@example.test",
    name: "Sam Rivera",
    active: true,
    isAdmin: false,
    activeProgramUuid: PROGRAM,
    groupIds: ["demo-pilots"],
  });
});

const GROUP = {
  name: "Mechanics",
  programUuid: PROGRAM,
  aircraftIds: ["demo-206"],
  permissions: ["read", "maintenance"] as Group["permissions"],
};

it("saves a group as the server stores it: name trimmed, no repeats, flags false", async () => {
  const { backend, stored } = await demo("demo-group-save");
  await backend.saveGroup({
    ...GROUP,
    name: "  Mechanics ",
    aircraftIds: ["demo-206", "demo-206"],
    permissions: ["read", "maintenance", "read"],
  });
  const s = await stored();
  const saved = s.groups.at(-1)!;
  expect(saved).toEqual({
    ...GROUP,
    programAdmin: false,
    owner: false,
    id: expect.any(String),
  });
  expect(saved).not.toHaveProperty("board");
  expect(s.audit[0]).toMatchObject({
    action: "group.saved",
    entityUuid: saved.id,
    programUuid: PROGRAM,
    after: JSON.stringify(saved),
  });
  // Tagged with its program, the row is in the administrator's history.
  const history = await backend.auditPage({ cursor: null, numItems: 10 });
  expect(history.page.map((e) => e.uuid)).toContain(s.audit[0].uuid);
});

it("refuses a new board group and any edit of a stored one, as the server does, and changes nothing", async () => {
  const { backend, stored } = await demo("demo-retired-board", (seed) => {
    seed.groups = [
      ...seed.groups,
      retiredBoardGroup("B1", PROGRAM, "demo-206"),
    ];
  });
  const before = await stored();
  await expect(backend.saveGroup({ ...GROUP, board: true })).rejects.toThrow(
    "Board groups are no longer available.",
  );
  for (const board of [undefined, false, true])
    await expect(
      backend.saveGroup({ ...GROUP, id: "retired-B1", board }),
    ).rejects.toThrow(
      "Board groups no longer grant access. Delete this group instead of editing it.",
    );
  const after = await stored();
  expect(after.groups).toEqual(before.groups);
  expect(after.audit).toEqual(before.audit);
});

it("logs program access changes under the program, as the server does", async () => {
  const { backend, stored } = await demo("demo-access-audit");
  const id = await backend.createProgramUser(
    "sam@example.test",
    "Sam Rivera",
    "correct horse battery staple 42",
    PROGRAM,
    ["demo-pilots"],
  );
  await backend.updateProgramAccess(id, PROGRAM, ["demo-pilots"], false);
  expect(
    (await stored()).audit
      .slice(0, 2)
      .map((e) => [e.action, e.entityUuid, e.programUuid]),
  ).toEqual([
    ["user.program_access_changed", id, PROGRAM],
    ["user.created", id, PROGRAM],
  ]);
});

it.each<[string, Partial<typeof GROUP> & { allAircraft?: boolean }, string]>([
  [
    "a name over 100 characters",
    { name: "x".repeat(101) },
    "Group name is required.",
  ],
  [
    "write permissions without read",
    { permissions: ["flight"] },
    "Write permissions also require read access.",
  ],
  [
    "no Flight Program",
    { programUuid: undefined, aircraftIds: [], allAircraft: true },
    "Select a Flight Program for this group.",
  ],
])(
  "refuses a group with %s, as the server does",
  async (_, fields, message) => {
    const { backend, stored } = await demo(`demo-group-${message}`);
    const before = await stored();
    const error = await backend
      .saveGroup({ ...GROUP, ...fields })
      .catch((e) => e);
    expect(error).toBeInstanceOf(Rejection);
    expect(error).toMatchObject({ message });
    expect(await stored()).toEqual(before);
  },
);

it("logs a work-order save under the aircraft's program, as the server does", async () => {
  const { backend, stored } = await demo("demo-work-order");
  const command = workOrderCommand();
  await backend.workOrder(command);
  const [row] = (await stored()).audit;
  expect(row).toMatchObject({
    action: "workOrder.save",
    entityUuid: command.uuid,
    programUuid: "demo-program",
    aircraftUuid: command.fields.aircraftUuid,
  });
});

// An order completed with one logbook item, saved as version 2.
async function closedDemoOrder() {
  const { backend, stored } = await demo(`demo-closed-order-${Math.random()}`);
  const command = workOrderCommand();
  const check = {
    ...newWorkTask({ kind: "manual", uuid: "manual" }, "Cabin check"),
    includeInLogbook: true,
  };
  command.tasks = [check];
  await backend.workOrder(command);
  const closing = {
    ...command,
    version: 1,
    tasks: [{ ...check, status: "completed" as const }],
    fields: {
      ...command.fields,
      status: "completed" as const,
      completionDate: new Date().toISOString().slice(0, 10),
      releaseOutcome: "Returned to service",
    },
  };
  await backend.workOrder(closing);
  return { backend, stored, closing: { ...closing, version: 2 } };
}

it("corrects a closed work order through a save and logs it as a revision, as the server does", async () => {
  const { backend, stored, closing } = await closedDemoOrder();
  const before = (await stored()).workOrders![0];
  await backend.workOrder({
    ...closing,
    fields: { ...closing.fields, supervisor: "Corrected supervisor" },
    // Padded: the row and the revision hold it trimmed, as the server's do.
    reason: "  Typo correction  ",
    workPerformed: "Corrected wording",
  });
  const s = await stored();
  expect(s.workOrders![0]).toMatchObject({
    supervisor: "Corrected supervisor",
    revisedWorkPerformed: "Corrected wording",
    version: 3,
  });
  expect(s.workOrders![0].revisions).toHaveLength(1);
  expect(s.workOrders![0].revisions![0].reason).toBe("Typo correction");
  expect(s.audit[0]).toMatchObject({
    action: "workOrder.revise",
    reason: "Typo correction",
    entityUuid: closing.uuid,
    programUuid: "demo-program",
    aircraftUuid: closing.fields.aircraftUuid,
  });
  // The row holds the order, not its revision history, as the server's does.
  expect(JSON.parse(s.audit[0].before!)).not.toHaveProperty("revisions");
  expect(JSON.parse(s.audit[0].after!)).not.toHaveProperty("revisions");
  expect(JSON.parse(s.audit[0].before!)).toMatchObject({ version: 2 });
  expect(JSON.parse(s.audit[0].after!)).toMatchObject({
    version: 3,
    supervisor: "Corrected supervisor",
  });
  expect(before.supervisor).not.toBe("Corrected supervisor");
});

it("trims the revise command's reason in the revision and the change-log row, and asks for one in words", async () => {
  const { backend, stored, closing } = await closedDemoOrder();
  const revise = (reason: string) => ({
    action: "revise" as const,
    uuid: closing.uuid,
    version: closing.version,
    reason,
    fields: {
      supervisor: "Revised supervisor",
      scope: closing.fields.scope,
      releaseOutcome: closing.fields.releaseOutcome,
      workPerformed: "Revised wording",
    },
  });
  const error = await backend.workOrder(revise("   ")).catch((e) => e);
  expect(error).toBeInstanceOf(Rejection);
  expect(error).toMatchObject({
    message: "A reason is required to change a closed work order.",
  });
  await backend.workOrder(revise("  Padded  "));
  const s = await stored();
  expect(s.workOrders![0].revisions![0].reason).toBe("Padded");
  expect(s.audit[0]).toMatchObject({
    action: "workOrder.revise",
    reason: "Padded",
  });
});

it("refuses a closed work order save that changes a locked field or says the order is open, and keeps the record", async () => {
  const { backend, stored, closing } = await closedDemoOrder();
  const kept = await stored();
  const refused = async (command: typeof closing) => {
    const error = await backend.workOrder(command).catch((e) => e);
    expect(error).toBeInstanceOf(Rejection);
    expect(await stored()).toEqual(kept);
    return (error as Error).message;
  };
  const retitled = { ...closing.tasks[0], description: "Something else" };
  expect(await refused({ ...closing, reason: "Why", tasks: [retitled] })).toBe(
    "Only the header, item notes, parts delay, manual reference and work performed wording can change on a closed work order.",
  );
  expect(
    await refused({
      ...closing,
      reason: "Why",
      fields: { ...closing.fields, status: "open" as never },
    }),
  ).toBe("A closed work order's status cannot change.");
  expect(await refused({ ...closing, fields: { ...closing.fields } })).toBe(
    "A reason is required to change a closed work order.",
  );
});

it("serves each open work order once when a recurring parts list is saved", async () => {
  let order = "";
  const { backend, stored } = await demo("demo-recurring", (seed) => {
    const ad = blankAD("demo-206");
    ad.applicability = "Applicable";
    ad.reviewRequired = false;
    ad.tasks = [{ ...blankADTask(), recurrence: "Recurring" }];
    seed.airworthiness = [ad];
    seed.workOrders = [];
    seed.taskCards = [];
    const command = workOrderCommand();
    command.tasks = [
      newWorkTask({ kind: "airworthiness", uuid: ad.tasks[0].uuid }, "AD"),
    ];
    order = saveWorkOrder(seed, command).uuid;
  });
  const task = (await stored()).airworthiness![0].tasks[0];
  await backend.partsRequest({
    kind: "save",
    requestUuid: crypto.randomUUID(),
    draft: requestDraftSchema.parse({
      uuid: "list",
      version: 0,
      source: { kind: "airworthiness", uuid: task.uuid },
      recurring: true,
      mode: "parts",
      date: "2026-10-20",
      engineer: "Tech",
      priority: "P2 Routine",
      requiredBy: "",
      currency: "USD",
      lines: [
        { uuid: "filter", partNumber: "F", description: "Filter", quantity: 1 },
      ],
    }),
  });
  const s = await stored();
  expect(
    s.partsRequests!.map((r) => [r.templateUuid, r.source.workOrderUuid]),
  ).toEqual([
    [undefined, ""],
    ["list", order],
  ]);
  expect(
    s.audit.filter((a) => a.action === "partsRequest.recurring"),
  ).toHaveLength(1);
});

it("saves engine limits per aircraft and audits engineTrend.limits on the aircraft, as the server does", async () => {
  const { backend, stored } = await demo("demo-engine-limits");
  const aircraftUuid = (await stored()).aircraft[0].uuid;
  expect(await backend.engineTrends(aircraftUuid)).toEqual({
    trends: [],
    limits: { chtMaxF: 435, oilPressureMinPsi: 25 },
  });
  await backend.engineTrend(aircraftUuid, {
    action: "limits",
    limits: { chtMaxF: 420, oilPressureMinPsi: 30 },
  });
  const s = await stored();
  expect(s.engineTrendLimits).toEqual([
    { chtMaxF: 420, oilPressureMinPsi: 30, aircraftUuid },
  ]);
  expect(s.audit[0]).toMatchObject({
    action: "engineTrend.limits",
    entityUuid: aircraftUuid,
    aircraftUuid,
  });
  expect((await backend.engineTrends(aircraftUuid)).limits).toEqual({
    chtMaxF: 420,
    oilPressureMinPsi: 30,
  });
});

it("files a certificate as pending and approves it as the server does, never the approver's own", async () => {
  const { backend, stored } = await demo("demo-certificates");
  const filed = { kind: "mechanic" as const, number: "M-1", issuedOn: "" };
  await backend.saveCertifications("demo-pilot", [filed]);
  await backend.saveCertifications("demo-admin", [filed]);
  const pilotOf = (s: Snapshot) =>
    s.members.find((m) => m.id === "demo-pilot")!;
  expect(pilotOf(await stored()).certifications).toEqual([
    { ...filed, pending: true },
  ]);
  expect(await backend.certificatesAwaitingApproval()).toEqual([
    { userId: "demo-pilot", name: "Jordan Lee", certificate: filed },
  ]);
  await expect(backend.approveCertificate("demo-admin", filed)).rejects.toThrow(
    /nobody their own/,
  );
  await backend.approveCertificate("demo-pilot", filed);
  const s = await stored();
  expect(pilotOf(s)).toMatchObject({
    certifications: [filed],
    licenseNumber: "M-1",
  });
  expect(
    s.audit
      .filter((a) => a.entityUuid === "demo-pilot")
      .map((a) => [a.action, a.before, a.after]),
  ).toEqual([
    [
      "user.certification_approved",
      JSON.stringify({ ...filed, pending: true }),
      JSON.stringify(filed),
    ],
    [
      "user.certification_filed",
      "null",
      JSON.stringify({ ...filed, pending: true }),
    ],
  ]);
});

it("refuses a received component's usage past the cap as the server does, saving nothing", async () => {
  const { backend, stored } = await demo("demo-po-usage", (seed) => {
    seed.management = [
      ...(seed.management ?? []),
      {
        uuid: "store",
        version: 1,
        programUuid: "demo-program",
        kind: "location",
        name: "Store",
        address: "",
        contact: "",
      },
    ];
  });
  const order = poDraftSchema.parse({
    uuid: "po-usage",
    version: 0,
    vendor: "Vendor",
    vendorContact: "",
    shipTo: "Hangar",
    expectedDate: "",
    currency: "USD",
    shippingCents: 0,
    notes: "",
    lines: [
      {
        uuid: "line",
        locationUuid: "store",
        partNumber: "PUMP",
        description: "Pump",
        quantity: 1,
        unitCents: 100,
        kind: "component",
      },
    ],
  });
  await backend.purchaseOrder({
    kind: "save",
    requestUuid: crypto.randomUUID(),
    drafts: [order],
  });
  await backend.purchaseOrder({
    kind: "issue",
    requestUuid: crypto.randomUUID(),
    uuid: order.uuid,
    version: 1,
    reason: "",
  });
  const before = await stored();
  for (const [hours, cycles] of [
    [1_000_000.1, 1],
    [1, 1_000_001],
  ]) {
    const refusal = await backend
      .purchaseOrder({
        kind: "receive",
        requestUuid: crypto.randomUUID(),
        uuid: order.uuid,
        version: 2,
        date: localDate(),
        invoice: "INV-1",
        notes: "",
        lines: [
          {
            lineUuid: "line",
            quantity: 1,
            condition: "new",
            serials: [{ serial: "S1", hours, cycles }],
          },
        ],
      })
      .catch((error: unknown) => error);
    expect(errorText(refusal)).toBe(
      "Enter TSN, TSO and TSR of at most 1,000,000 hours, and cycles since new of at most 1,000,000.",
    );
    expect(await stored()).toEqual(before);
  }
});

const SKYLINE = organizationSchema.parse({
  name: "Skyline Aviation",
  address: {
    street: "1 Hangar Way",
    contactName: "Pat Doe",
    phone: "3165550100",
  },
});

it("saves the organization in the demo by the same rules", async () => {
  const { backend, stored } = await demo("demo-organization");
  const { useWorkspace } = await import("./store");
  expect(await backend.organizationRecord()).toEqual({
    organization: null,
    version: 0,
    damaged: false,
  });
  expect(
    await backend.saveOrganization({ organization: SKYLINE, version: 0 }),
  ).toEqual({ version: 1 });
  const s = await stored();
  expect(s.settingVersions?.organization?.map((row) => row.version)).toEqual([
    1,
  ]);
  expect(s.audit[0]).toMatchObject({
    action: "organization.updated",
    entityUuid: "organization",
    actorId: s.user.id,
    before: "{}",
  });
  expect(s.audit[0].programUuid).toBeUndefined();
  const profile = useWorkspace.getState().snapshot?.installProfile;
  expect(profile).toEqual(demoInstallProfile(s));
  expect(profile?.organization).toEqual(organizationIdentity(SKYLINE));
  expect(JSON.stringify(profile)).not.toContain("Pat Doe");
  expect(await backend.organizationRecord()).toEqual({
    organization: SKYLINE,
    version: 1,
    savedAt: s.settingVersions!.organization![0].savedAt,
    savedBy: s.user.name,
    damaged: false,
  });
  await expect(
    backend.saveOrganization({
      organization: { ...SKYLINE, name: "Other" },
      version: 0,
    }),
  ).rejects.toThrow(STALE_RECORD_MESSAGE);
  expect(
    await backend.saveOrganization({ organization: SKYLINE, version: 1 }),
  ).toEqual({ version: 1 });
  expect((await stored()).settingVersions).toEqual(s.settingVersions);
});

it("refuses a demo organization that breaks a field rule, or an over-long reason, and stores nothing", async () => {
  const { backend, stored } = await demo("demo-organization-rules");
  const before = await stored();
  await expect(
    backend.saveOrganization({
      organization: { ...SKYLINE, website: "javascript:alert(1)" },
      version: 0,
    }),
  ).rejects.toThrow("Enter a valid website address.");
  await expect(
    backend.saveOrganization({
      organization: { ...SKYLINE, name: "\u2067Skyline" },
      version: 0,
    }),
  ).rejects.toThrow(
    "Remove the hidden characters, such as reading-direction marks.",
  );
  await expect(
    backend.saveOrganization({
      organization: SKYLINE,
      version: 0,
      reason: "x".repeat(501),
    }),
  ).rejects.toThrow("Keep the reason to 500 characters.");
  const after = await stored();
  expect(after.settingVersions).toEqual(before.settingVersions);
  expect(after.audit).toEqual(before.audit);
});

const NOT_ADMINS: [string, (seed: Snapshot) => void][] = [
  [
    "a member who is not an administrator",
    (seed) => {
      seed.user = { ...seed.user, isAdmin: false };
    },
  ],
  [
    "the owner view",
    (seed) => Object.assign(seed, withDemoRole(seed, "owner")),
  ],
  [
    "a member whose only group is a retired board group that stores administrator rights",
    (seed) => Object.assign(seed, withRetiredBoardMember(seed, "B2")),
  ],
];

it.each(NOT_ADMINS)(
  "refuses the demo organization's save and full read to %s",
  async (label, edit) => {
    const { backend, stored } = await demo(`demo-org-${label}`, edit);
    const before = (await stored()).settingVersions;
    await expect(
      backend.saveOrganization({ organization: SKYLINE, version: 0 }),
    ).rejects.toThrow("Administrator permission required.");
    await expect(backend.organizationRecord()).rejects.toThrow(
      "Administrator permission required.",
    );
    expect((await stored()).settingVersions).toEqual(before);
  },
);

it("reports the demo's setup facts from demo state, with email, legal texts and backups unavailable", async () => {
  const { backend, stored } = await demo("demo-getting-started-facts");
  const zone = demoInstallProfile(await stored()).records.timeZone;
  expect(await backend.gettingStartedFacts()).toEqual({
    organization: { done: false, name: null },
    recordsDefaults: {
      timeZone: zone.zone,
      timeZoneConfirmed: zone.confirmed,
    },
    email: "unavailable",
    legal: "unavailable",
    programCount: 1,
    peopleAssigned: true,
    latestOffsiteCopy: "unavailable",
    hidden: false,
    version: 0,
  });
  await backend.saveOrganization({ organization: SKYLINE, version: 0 });
  expect((await backend.gettingStartedFacts()).organization).toEqual({
    done: true,
    name: "Skyline Aviation",
  });
});

it("counts no people while only inactive accounts hold a Flight Program's group", async () => {
  const { backend } = await demo("demo-getting-started-people", (seed) => {
    seed.members = seed.members.map((m) =>
      m.id === seed.user.id ? m : { ...m, active: false },
    );
    seed.user = { ...seed.user, groupIds: [] };
    seed.members = seed.members.map((m) =>
      m.id === seed.user.id ? { ...m, groupIds: [] } : m,
    );
  });
  expect((await backend.gettingStartedFacts()).peopleAssigned).toBe(false);
});

it("counts no people while active accounts hold only groups with no Flight Program", async () => {
  const { backend } = await demo("demo-getting-started-unassigned", (seed) => {
    seed.groups.push({
      id: "unassigned-group",
      name: "Unassigned",
      aircraftIds: [],
      permissions: ["read"],
    });
    seed.user = { ...seed.user, groupIds: ["unassigned-group"] };
    seed.members = seed.members.map((m) =>
      m.id === seed.user.id ? seed.user : { ...m, active: false },
    );
  });
  expect((await backend.gettingStartedFacts()).peopleAssigned).toBe(false);
});

it("counts no people while active accounts hold only a retired board group (ADR-0026)", async () => {
  const { backend } = await demo("demo-getting-started-retired", (seed) => {
    seed.groups.push({
      id: "retired-board",
      name: "Board (read-only)",
      programUuid: seed.programs![0].uuid,
      board: true,
      aircraftIds: [],
      permissions: ["read"],
    });
    seed.user = { ...seed.user, groupIds: ["retired-board"] };
    seed.members = seed.members.map((m) =>
      m.id === seed.user.id ? seed.user : { ...m, active: false },
    );
  });
  expect((await backend.gettingStartedFacts()).peopleAssigned).toBe(false);
});

it("hides and shows Getting started for the whole demo, audited, against its version", async () => {
  const { backend, stored } = await demo("demo-getting-started-hide");
  const { useWorkspace } = await import("./store");
  await backend.setGettingStartedHidden({ hidden: true, version: 0 });
  let s = await stored();
  expect(s.audit[0]).toMatchObject({
    action: "gettingStarted.hidden",
    entityUuid: "getting-started",
    actorId: s.user.id,
    before: JSON.stringify({ hidden: false }),
    after: JSON.stringify({ hidden: true }),
  });
  expect(
    useWorkspace.getState().snapshot?.installProfile?.gettingStarted,
  ).toEqual({ hidden: true });
  expect(await backend.gettingStartedFacts()).toMatchObject({
    hidden: true,
    version: 1,
  });
  await expect(
    backend.setGettingStartedHidden({ hidden: false, version: 0 }),
  ).rejects.toThrow(STALE_RECORD_MESSAGE);
  await backend.setGettingStartedHidden({ hidden: false, version: 1 });
  s = await stored();
  expect(s.audit[0].action).toBe("gettingStarted.shown");
  expect(demoInstallProfile(s).gettingStarted).toEqual({ hidden: false });
});

it.each(NOT_ADMINS)(
  "refuses the demo's setup facts and hiding to %s",
  async (label, edit) => {
    const { backend, stored } = await demo(`demo-gs-${label}`, edit);
    const before = (await stored()).settingVersions;
    await expect(backend.gettingStartedFacts()).rejects.toThrow(
      "Administrator permission required.",
    );
    await expect(
      backend.setGettingStartedHidden({ hidden: true, version: 0 }),
    ).rejects.toThrow("Administrator permission required.");
    expect((await stored()).settingVersions).toEqual(before);
  },
);

const PLUM: BrandingCommand = { kind: "accent", accent: "plum" };

it("changes the accent in the demo by the same rules", async () => {
  const { backend, stored } = await demo("demo-branding");
  const { useWorkspace } = await import("./store");
  const profile = () => useWorkspace.getState().snapshot?.installProfile;
  expect(profile()?.branding).toEqual(DEFAULT_BRANDING);
  expect(
    await backend.branding({ command: PLUM, version: 0, reason: " Signs " }),
  ).toEqual({ version: 1 });
  const s = await stored();
  expect(s.settingVersions?.branding).toMatchObject([
    {
      version: 1,
      reason: "Signs",
      payload: JSON.stringify({ accent: "plum" }),
    },
  ]);
  expect(s.audit[0]).toMatchObject({
    action: "branding.accent_updated",
    entityUuid: "branding",
    actorId: s.user.id,
    before: JSON.stringify({ accent: "cobalt" }),
    after: JSON.stringify({ accent: "plum" }),
  });
  expect(s.audit[0].programUuid).toBeUndefined();
  expect(profile()).toEqual(demoInstallProfile(s));
  expect(profile()?.branding).toEqual({ accent: "plum" });
  await expect(
    backend.branding({
      command: { kind: "accent", accent: "slate" },
      version: 0,
    }),
  ).rejects.toThrow(STALE_RECORD_MESSAGE);
  // A form opened before a change is stale even when it would change nothing.
  await expect(backend.branding({ command: PLUM, version: 0 })).rejects.toThrow(
    STALE_RECORD_MESSAGE,
  );
  expect(await backend.branding({ command: PLUM, version: 1 })).toEqual({
    version: 1,
  });
  expect((await stored()).settingVersions).toEqual(s.settingVersions);
});

it("refuses a demo accent outside the presets, or an over-long reason, and stores nothing", async () => {
  const { backend, stored } = await demo("demo-branding-rules");
  const before = await stored();
  await expect(
    backend.branding({
      command: { kind: "accent", accent: "teal" } as unknown as BrandingCommand,
      version: 0,
    }),
  ).rejects.toThrow("Choose one of the accent colors.");
  await expect(
    backend.branding({ command: PLUM, version: 0, reason: "x".repeat(501) }),
  ).rejects.toThrow("Keep the reason to 500 characters.");
  const after = await stored();
  expect(after.settingVersions).toEqual(before.settingVersions);
  expect(after.audit).toEqual(before.audit);
});

it.each(NOT_ADMINS)(
  "refuses the demo branding change and reset to %s",
  async (label, edit) => {
    const { backend, stored } = await demo(`demo-branding-${label}`, edit);
    const before = (await stored()).settingVersions;
    await expect(
      backend.branding({ command: PLUM, version: 0 }),
    ).rejects.toThrow("Administrator permission required.");
    await expect(
      backend.branding({ command: { kind: "reset" }, version: 0 }),
    ).rejects.toThrow("Administrator permission required.");
    expect((await stored()).settingVersions).toEqual(before);
  },
);

it("refuses a demo branding change over a damaged stored value", async () => {
  const damaged = { version: 1, savedAt: 1, savedBy: "x", payload: "{" };
  const { backend, stored } = await demo("demo-branding-damaged", (seed) => {
    seed.settingVersions = { branding: [damaged] };
  });
  await expect(backend.branding({ command: PLUM, version: 1 })).rejects.toThrow(
    "The stored branding setting, version 1, cannot be read.",
  );
  expect((await stored()).settingVersions).toEqual({ branding: [damaged] });
});

it("repairs a damaged demo branding row by a reset, as the server does", async () => {
  const damaged = {
    version: 1,
    savedAt: 1,
    savedBy: "x",
    payload: '{"accent":"RAW-SENTINEL"',
  };
  const { backend, stored } = await demo("demo-branding-reset", (seed) => {
    seed.settingVersions = { branding: [damaged] };
  });
  await expect(
    backend.branding({ command: { kind: "reset" }, version: 0 }),
  ).rejects.toThrow(STALE_RECORD_MESSAGE);
  expect(
    await backend.branding({
      command: { kind: "reset" },
      version: 1,
      reason: " Unreadable ",
    }),
  ).toEqual({ version: 2 });
  const s = await stored();
  expect(s.settingVersions?.branding?.map((row) => row.payload)).toEqual([
    JSON.stringify(DEFAULT_BRANDING),
    damaged.payload,
  ]);
  expect(s.audit[0]).toMatchObject({
    action: "branding.reset",
    entityUuid: "branding",
    actorId: s.user.id,
    reason: "Unreadable",
  });
  expect(JSON.parse(s.audit[0].before!)).toEqual({ damaged: true });
  expect(JSON.parse(s.audit[0].after!)).toEqual({ accent: "cobalt" });
  expect(JSON.stringify(s.audit)).not.toContain("RAW-SENTINEL");
});

// Seeds the demo's records time zone as one administrator's save, in place
// of whatever the seed holds.
function withDemoZone(timeZone: string) {
  return (seed: Snapshot) => {
    delete seed.settingVersions;
    appendDemoSetting(seed, "recordsTimeZone", {
      expectedVersion: 0,
      savedBy: seed.user.id,
      reason: "Seeded",
      schema: recordsTimeZonePayloadSchema,
      payload: { timeZone, confirmed: true, previousTimeZone: timeZone },
      action: "recordsTimeZone.confirmed",
    });
  };
}

it("changes the demo zone by the same rules, and the profile follows", async () => {
  const { backend, stored } = await demo("demo-zone", (seed) => {
    delete seed.settingVersions;
  });
  const { useWorkspace } = await import("./store");
  const zone = () =>
    useWorkspace.getState().snapshot?.installProfile?.records?.timeZone;
  expect(zone()).toMatchObject({
    zone: "America/New_York",
    source: "default",
    confirmed: false,
  });
  const keep = { timeZone: "America/New_York", reason: " Keep ", version: 0 };
  expect(await backend.setRecordsTimeZone(keep)).toBeNull();
  let s = await stored();
  expect(s.audit[0]).toMatchObject({
    action: "recordsTimeZone.confirmed",
    entityUuid: "records-time-zone",
    actorId: s.user.id,
    reason: "Keep",
    before: JSON.stringify({ timeZone: "America/New_York", source: "default" }),
    after: JSON.stringify({ timeZone: "America/New_York" }),
  });
  expect(s.audit[0].programUuid).toBeUndefined();
  await expect(
    backend.setRecordsTimeZone({ ...keep, version: 1 }),
  ).rejects.toThrow("The records time zone is already America/New_York.");
  const chicago = { timeZone: "America/Chicago", reason: "Moved", version: 0 };
  await expect(backend.setRecordsTimeZone(chicago)).rejects.toThrow(
    STALE_RECORD_MESSAGE,
  );
  await expect(
    backend.setRecordsTimeZone({ ...chicago, version: 1, reason: " " }),
  ).rejects.toThrow("Enter the reason for the change.");
  await expect(
    backend.setRecordsTimeZone({ ...chicago, version: 1, timeZone: "+05:30" }),
  ).rejects.toThrow("Choose a time zone from the list.");
  expect((await stored()).settingVersions).toEqual(s.settingVersions);
  await backend.setRecordsTimeZone({ ...chicago, version: 1 });
  s = await stored();
  expect(useWorkspace.getState().snapshot?.installProfile).toEqual(
    demoInstallProfile(s),
  );
  expect(zone()).toMatchObject({
    zone: "America/Chicago",
    source: "stored",
    confirmed: true,
    changes: [
      { kind: "changed", from: "America/New_York", by: "Alex Morgan" },
      { kind: "confirmed", to: "America/New_York", by: "Alex Morgan" },
    ],
  });
  // Exactly what the server's profile may show for the zone and each change.
  expect(Object.keys(zone()!).sort()).toEqual([
    "changes",
    "confirmed",
    "damaged",
    "moreChanges",
    "source",
    "zone",
  ]);
  expect(zone()!.changes.map((change) => Object.keys(change).sort())).toEqual([
    ["at", "by", "from", "kind", "reason", "to"],
    ["at", "by", "kind", "reason", "to"],
  ]);
});

it.each(NOT_ADMINS)("refuses a demo zone change to %s", async (label, edit) => {
  const { backend, stored } = await demo(`demo-zone-${label}`, edit);
  const before = (await stored()).settingVersions;
  await expect(
    backend.setRecordsTimeZone({
      timeZone: "America/Chicago",
      reason: "Moved",
      version: before?.recordsTimeZone?.[0].version ?? 0,
    }),
  ).rejects.toThrow("Administrator permission required.");
  expect((await stored()).settingVersions).toEqual(before);
});

it("replaces a damaged demo zone, logging no before", async () => {
  const { backend, stored } = await demo("demo-zone-damaged", (seed) => {
    seed.settingVersions = {
      recordsTimeZone: [
        { version: 1, savedAt: 1, savedBy: "system", payload: "{SECRET" },
      ],
    };
  });
  const { useWorkspace } = await import("./store");
  expect(
    useWorkspace.getState().snapshot?.installProfile?.records?.timeZone,
  ).toMatchObject({ zone: "America/New_York", damaged: true });
  await backend.setRecordsTimeZone({
    timeZone: "America/New_York",
    reason: "Repair",
    version: 1,
  });
  const [entry] = (await stored()).audit;
  expect(entry).toMatchObject({ action: "recordsTimeZone.confirmed" });
  expect(entry.before).toBeUndefined();
  expect(JSON.stringify(entry)).not.toContain("SECRET");
});

it.each([
  // 00:30 on 1 January 2027 in Kiritimati; still 2026 on almost any device.
  ["Pacific/Kiritimati", "2026-12-31T10:30:00Z", "2027"],
  // 23:30 on 31 December 2026 in New York; already 2027 in UTC.
  ["America/New_York", "2027-01-01T04:30:00Z", "2026"],
])(
  "numbers demo work orders and job cards in the year of %s",
  async (zone, at, year) => {
    const { backend, stored } = await demo(
      `demo-zone-year-${zone}`,
      withDemoZone(zone),
    );
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.parse(at));
    try {
      const order = workOrderCommand();
      await backend.workOrder(order);
      const card = taskCardCommand();
      await backend.taskCard(card);
      const s = await stored();
      const saved = s.workOrders!.find((w) => w.uuid === order.uuid)!;
      expect(saved.number).toBe(`WO-${year}-0001`);
      const savedCard = s.taskCards!.find((t) => t.uuid === card.uuid)!;
      expect(savedCard.cardNumber).toMatch(new RegExp(`^TC-${year}-`));
    } finally {
      vi.useRealTimers();
    }
  },
);

it("numbers job cards a demo task CSV import adds in the records zone's year", async () => {
  const { backend, stored } = await demo(
    "demo-zone-year-csv",
    withDemoZone("Pacific/Kiritimati"),
  );
  const inspection = (await stored()).inspections[0];
  vi.useFakeTimers({ toFake: ["Date"] });
  // 00:30 on 1 January 2027 in Kiritimati; still 2026 on almost any device.
  vi.setSystemTime(Date.parse("2026-12-31T10:30:00Z"));
  try {
    await backend.importTaskCsv({
      csv: "Item code,Task,Zone,Manual reference,PDF page\r\nA1,Check it,,,\r\n",
      targetKind: "inspection",
      targetUuid: inspection.uuid,
      targetVersion: 0,
      reviewed: true,
    });
    const cards = (await stored()).taskCards ?? [];
    expect(cards.map((card) => card.cardNumber)).toEqual(["TC-2027-0001"]);
  } finally {
    vi.useRealTimers();
  }
});

// Demo passwords do not exist, so a request that carries one is refused and
// leaves nothing on the device: not in the snapshot, not in the outbox, which
// holds only flights and problem reports.
it("refuses a password reset and a password change in the demo, storing and queuing nothing", async () => {
  const { backend, stored } = await demo("demo-password-change");
  const before = await stored();

  for (const request of [
    () => backend.changeMyPassword("demo-password-1", "a long unusual phrase"),
    () => backend.resetPassword(before.members[0].id, "a long unusual phrase"),
  ])
    await expect(request()).rejects.toThrow(
      new Error(
        "The local demo has no real accounts or passwords. Configure Convex to manage credentials.",
      ),
    );

  expect(DEMO_HAS_NO_PASSWORDS).toBe(
    "The local demo has no real accounts or passwords. Configure Convex to manage credentials.",
  );
  expect(await stored()).toEqual(before);
  expect(await readQueue("demo-password-change")).toEqual([]);
});
