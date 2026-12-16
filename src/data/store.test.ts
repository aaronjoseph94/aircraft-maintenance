/**
 * Responsibility: Pins the workspace store: outbox queuing and refusals, sync
 *   passes and failures, the logbook photo queue, snapshot order, the install
 *   profile kept with the snapshot, sign-out, and the demo backend commands
 *   run through it.
 * Layer: Test. Vitest suite over fake-indexeddb; never shipped in the build.
 * Dependencies: src/data/store.ts, src/data/local.ts, src/data/demo.ts,
 *   tests/fixtures, convex/values, src/domain (flightTypes, installProfile,
 *   rejection; model for types).
 */
import "fake-indexeddb/auto";
import { it, expect, onTestFinished, vi } from "vitest";
import {
  persistOperation,
  readFavorites,
  readPendingPhotos,
  readQueue,
  readSnapshot,
  saveFavorites,
  savePendingPhoto,
  saveSnapshot,
} from "./local";
import type { Flight, Snapshot } from "../domain/model";
import { DEFAULT_FLIGHT_TYPES, flightTypesOf } from "../domain/flightTypes";
import {
  installProfileOf,
  type InstallProfile,
} from "../domain/installProfile";
import { STALE_RECORD_MESSAGE } from "../domain/rejection";
import { demoSnapshot } from "./demo";
import type { Backend } from "./backend";
import type { Workspace } from "./store";
import type { Value } from "convex/values";
it("automatically flushes preserved entries when login supplies a new snapshot", async () => {
  vi.stubGlobal("navigator", { onLine: true });
  const { useWorkspace } = await import("./store");
  const snapshot = demoSnapshot();
  const namespace = "relogin-test";
  const operation = {
    programUuid: "demo-program",
    kind: "discrepancy" as const,
    uuid: crypto.randomUUID(),
    authorId: snapshot.user.id,
    aircraftUuid: snapshot.aircraft[0].uuid,
    description: "Preserved after logout",
  };
  await persistOperation(namespace, { operation, queuedAt: Date.now() });
  const submit = vi.fn().mockResolvedValue({ status: "accepted" });
  await useWorkspace.getState().initialize(namespace, false);
  // Connection can be established before the authenticated query returns.
  useWorkspace.setState({
    snapshot: null,
    blocked: true,
    online: true,
    connected: true,
    backend: {
      saveCertifications: vi.fn(),
      certificationFiles: vi.fn(),
      certificatesAwaitingApproval: vi.fn(),
      approveCertificate: vi.fn(),
      uploadCertification: vi.fn(),
      certificationFileUrl: vi.fn(),
      deleteCertificationFile: vi.fn(),
      addressChoices: vi.fn(),
      saveAddress: vi.fn(),
      spruceStatus: vi.fn(),
      spruceLink: vi.fn(),
      spruceDisconnect: vi.fn(),
      spruceRefresh: vi.fn(),
      spruceSearch: vi.fn(),
      spruceOrders: vi.fn(),
      spruceSync: vi.fn(),
      partsRequest: vi.fn(),
      searchFAA: vi.fn(),
      updateFaaKey: vi.fn(),
      faaCommand: vi.fn(),
      saveAD: vi.fn(),
      purchaseOrder: vi.fn(),
      costs: vi.fn(),
      addressSettings: vi.fn(),
      latestOffsiteCopy: vi.fn(),
      flightTypes: vi.fn(),
      saveOrganization: vi.fn(),
      organizationRecord: vi.fn(),
      branding: vi.fn(),
      brandingRecord: vi.fn(),
      brandingImages: vi.fn(),
      removeBrandingImage: vi.fn(),
      uploadBrandingImages: vi.fn(),
      setRecordsTimeZone: vi.fn(),
      legalText: vi.fn(),
      legalVersions: vi.fn(),
      publishLegalText: vi.fn(),
      emailSettings: vi.fn(),
      saveEmailSettings: vi.fn(),
      sendTestEmail: vi.fn(),
      removeEmailSettings: vi.fn(),
      gettingStartedFacts: vi.fn(),
      setGettingStartedHidden: vi.fn(),
      setAddressKey: vi.fn(),
      lookupAddress: vi.fn(),
      poFiles: vi.fn(),
      attachPOFile: vi.fn(),
      saveChecklist: vi.fn(),
      saveDiscrepancyParts: vi.fn(),
      saveLogbookPhrases: vi.fn(),
      saveReleaseStatements: vi.fn(),
      importTaskCsv: vi.fn(),
      activateTemplate: vi.fn(),
      deleteInspectionTemplates: vi.fn(),
      saveInspectionTemplates: vi.fn(),
      editManual: vi.fn(),
      saveComponentTemplate: vi.fn(),
      applyComponentTemplate: vi.fn(),
      renameManual: vi.fn(),
      setManualApplicability: vi.fn(),
      uploadManual: vi.fn(),
      openManual: vi.fn(),
      taskCard: vi.fn(),
      attachTaskEvidence: vi.fn(),
      workOrder: vi.fn(),
      resumeWorkOrderTemplates: vi.fn(),
      attachWorkOrderFile: vi.fn(),
      auditPage: vi.fn(),
      auditSummary: vi.fn(),
      historyPage: vi.fn(),
      workOrderHistory: vi.fn(),
      flightsInRange: vi.fn(),
      historyRecords: vi.fn(),
      costReport: vi.fn(),
      removeInventoryFile: vi.fn(),
      removeWorkOrderFile: vi.fn(),
      removeTaskEvidence: vi.fn(),
      removePOFile: vi.fn(),
      attachInventoryFile: vi.fn(),
      savePlan: vi.fn(),
      manage: vi.fn(),
      transferProgram: vi.fn(),
      selectProgram: vi.fn(),
      fleet: vi.fn(),
      submit,
      resolve: vi.fn(),
      deferDiscrepancy: vi.fn(),
      review: vi.fn(),
      createProgramUser: vi.fn(),
      updateProgramAccess: vi.fn(),
      addExistingProgramUser: vi.fn(),
      uploadAircraftPhoto: vi.fn(),
      removeAircraftPhoto: vi.fn(),
      uploadAircraftFile: vi.fn(),
      fileLinks: vi.fn(),
      archiveAircraftFile: vi.fn(),
      createUser: vi.fn(),
      updateUser: vi.fn(),
      groupAccessReview: vi.fn(),
      previewGroupDeletion: vi.fn(),
      deleteGroup: vi.fn(),
      saveGroup: vi.fn(),
      resetPassword: vi.fn(),
      changeMyPassword: vi.fn(),
      alertReads: vi.fn(),
      setUrgentAlertEmails: vi.fn(),
      expiringDate: vi.fn(),
      pushPublicKey: vi.fn(),
      subscribePush: vi.fn(),
      unsubscribePush: vi.fn(),
      pushDeviceHeld: vi.fn(),
      markAlertsRead: vi.fn(),
      forgetAlertReads: vi.fn(),
      setAlertEmails: vi.fn(),
      alertEmailEnabled: vi.fn(),
      engineTrends: vi.fn(),
      engineTrend: vi.fn(),
      trackingLocate: vi.fn(),
      trackingRoute: vi.fn(),
      trackingRefresh: vi.fn(),
      trackingFleet: vi.fn(),
      updateTrackingKey: vi.fn(),
      saveTrackingSettings: vi.fn(),
      askAssistant: vi.fn(),
      assistantStatus: vi.fn(),
      assistantAvailability: vi.fn(),
      saveAssistantSettings: vi.fn(),
      updateAssistantKey: vi.fn(),
      mcpConnections: vi.fn(),
      createMcpToken: vi.fn(),
      revokeMcpToken: vi.fn(),
      mcpSettings: vi.fn(),
      saveMcpSettings: vi.fn(),
    },
  });
  await useWorkspace.getState().flush();
  expect(submit).not.toHaveBeenCalled();
  await useWorkspace.getState().receive(snapshot);
  await vi.waitFor(() => expect(submit).toHaveBeenCalledOnce());
  await vi.waitFor(async () =>
    expect(await readQueue(namespace)).toHaveLength(0),
  );
  vi.unstubAllGlobals();
});
it("syncs only entries from the active Flight Program and preserves other program queues", async () => {
  vi.stubGlobal("navigator", { onLine: true });
  const { useWorkspace } = await import("./store");
  const snapshot = demoSnapshot();
  const namespace = "program-queue-test";
  const operation = (programUuid: string) => ({
    kind: "discrepancy" as const,
    programUuid,
    uuid: crypto.randomUUID(),
    authorId: snapshot.user.id,
    aircraftUuid: "plane-" + programUuid,
    description: "Pending " + programUuid,
  });
  const a = operation("A"),
    b = operation("B");
  await persistOperation(namespace, { operation: a, queuedAt: Date.now() });
  await persistOperation(namespace, { operation: b, queuedAt: Date.now() });
  await useWorkspace.getState().initialize(namespace, false);
  const submit = vi.fn().mockResolvedValue({ status: "accepted" });
  useWorkspace.setState({
    snapshot: { ...snapshot, activeProgramUuid: "A" },
    online: true,
    connected: true,
    blocked: false,
    backend: { ...useWorkspace.getState().backend!, submit },
  });
  await useWorkspace.getState().flush();
  expect(submit).toHaveBeenCalledExactlyOnceWith(a);
  expect((await readQueue(namespace)).map((q) => q.operation.uuid)).toEqual([
    b.uuid,
  ]);
  useWorkspace.setState({ snapshot: { ...snapshot, activeProgramUuid: "B" } });
  await useWorkspace.getState().flush();
  expect(submit).toHaveBeenLastCalledWith(b);
  expect(await readQueue(namespace)).toEqual([]);
  vi.unstubAllGlobals();
});
const discrepancy = (programUuid: string, aircraftUuid = "plane") => ({
  kind: "discrepancy" as const,
  programUuid,
  uuid: crypto.randomUUID(),
  authorId: demoSnapshot().user.id,
  aircraftUuid,
  description: "Pending " + programUuid,
});
async function liveWorkspace(namespace: string, submit: Backend["submit"]) {
  vi.stubGlobal("navigator", { onLine: true });
  const { useWorkspace } = await import("./store");
  await useWorkspace.getState().initialize(namespace, false);
  useWorkspace.setState({
    snapshot: { ...demoSnapshot(), activeProgramUuid: "A" },
    online: true,
    connected: true,
    blocked: false,
    backend: { submit } as unknown as Backend,
  });
  return useWorkspace;
}
it("retries transient sync failures automatically and holds server rejections for attention", async () => {
  const namespace = "sync-errors-test";
  const flaky = discrepancy("A"),
    rejected = discrepancy("A");
  await persistOperation(namespace, { operation: flaky, queuedAt: 1 });
  await persistOperation(namespace, { operation: rejected, queuedAt: 2 });
  const submit = vi.fn(
    async (op: { uuid: string }): Promise<{ status: string }> => {
      if (op.uuid === rejected.uuid)
        throw new Error(
          "[CONVEX M(operations:submit)] [Request ID: x] Server Error\n  Called by client",
        );
      throw new Error("WebSocket closed");
    },
  );
  const workspace = await liveWorkspace(namespace, submit);
  await workspace.getState().flush();
  const queue = await readQueue(namespace);
  expect(queue.find((q) => q.operation.uuid === flaky.uuid)?.error).toBe(
    undefined,
  );
  expect(queue.find((q) => q.operation.uuid === rejected.uuid)?.error).toBe(
    "Something went wrong. Try again, and tell an administrator if it keeps happening.",
  );
  submit.mockClear();
  submit.mockResolvedValue({ status: "accepted" });
  await workspace.getState().flush();
  // The transient failure is resent; the rejected entry waits for the user.
  expect(submit).toHaveBeenCalledExactlyOnceWith(flaky);
  await workspace.getState().flush(true);
  expect(submit).toHaveBeenLastCalledWith(rejected);
  expect(await readQueue(namespace)).toEqual([]);
  vi.unstubAllGlobals();
});
it("keeps a ConvexError's refusal, not the client's wrapper, on a rejected entry", async () => {
  const { ConvexError } = await import("convex/values");
  const namespace = "sync-refusal-text-test";
  const refusal = "Aircraft changed. Reload it and try again.";
  const asText = discrepancy("A"),
    asObject = discrepancy("A");
  await persistOperation(namespace, { operation: asText, queuedAt: 1 });
  await persistOperation(namespace, { operation: asObject, queuedAt: 2 });
  // Shaped as the Convex client throws it: the wrapper is the message and the
  // server's refusal is the data.
  const submit = vi.fn(async (op: { uuid: string }) => {
    const error = new ConvexError<Value>(
      "[CONVEX M(operations:submit)] [Request ID: x] Server Error",
    );
    error.data =
      op.uuid === asText.uuid ? refusal : { code: "x", message: refusal };
    throw error;
  });
  const workspace = await liveWorkspace(namespace, submit);
  await workspace.getState().flush();
  expect((await readQueue(namespace)).map((q) => q.error)).toEqual([
    refusal,
    refusal,
  ]);
  vi.unstubAllGlobals();
});
it("sends an entry queued while a flush is already running", async () => {
  const namespace = "flush-during-sync-test";
  const first = discrepancy("A"),
    second = discrepancy("A");
  await persistOperation(namespace, { operation: first, queuedAt: 1 });
  let release!: () => void;
  const submit = vi.fn(async (op: { uuid: string }) => {
    if (op.uuid === first.uuid)
      await new Promise<void>((resolve) => (release = resolve));
    return { status: "accepted" };
  });
  const workspace = await liveWorkspace(namespace, submit);
  const running = workspace.getState().flush();
  await vi.waitFor(() => expect(submit).toHaveBeenCalledOnce());
  await persistOperation(namespace, { operation: second, queuedAt: 2 });
  await workspace.getState().flush();
  release();
  await running;
  expect(submit).toHaveBeenLastCalledWith(second);
  expect(await readQueue(namespace)).toEqual([]);
  vi.unstubAllGlobals();
});
it("replaces a failed entry with an edited one under a new request id, keeping the old one if the new is refused", async () => {
  const namespace = "replace-entry-test";
  const submit = vi.fn().mockResolvedValue({ status: "accepted" });
  const workspace = await signedInWorkspace(namespace, submit);
  const aircraftUuid = demoSnapshot().aircraft[0].uuid;
  const failed = {
    operation: discrepancy("demo-program", aircraftUuid),
    queuedAt: 1,
    error: "N206DF is grounded: Annual inspection overdue.",
  };
  await persistOperation(namespace, failed);
  workspace.setState({ queue: await readQueue(namespace), connected: false });
  const edited = {
    ...discrepancy("demo-program", aircraftUuid),
    description: "Edited",
  };
  await workspace.getState().replace(failed.operation.uuid, edited);
  expect(workspace.getState().queue.map((q) => q.operation.uuid)).toEqual([
    edited.uuid,
  ]);
  expect(workspace.getState().queue[0].error).toBeUndefined();
  // A refused edit puts the failed entry back, error and all.
  await expect(
    workspace
      .getState()
      .replace(edited.uuid, { ...edited, aircraftUuid: "elsewhere" }),
  ).rejects.toThrow("You cannot add entries for this aircraft.");
  expect(await readQueue(namespace)).toMatchObject([
    { operation: { uuid: edited.uuid }, queuedAt: expect.any(Number) },
  ]);
  vi.unstubAllGlobals();
});

it("moves a failed flight's waiting photos to the flight that replaces it", async () => {
  const namespace = "replace-flight-photo-test";
  const workspace = await signedInWorkspace(namespace);
  workspace.setState({ connected: false });
  const a = demoSnapshot().aircraft[0];
  const failed = demoFlight(a.uuid, 2, a.currentHobbs + 3600, 0);
  await persistOperation(namespace, {
    operation: failed,
    queuedAt: 1,
    error: "Hobbs out does not match the aircraft.",
  });
  workspace.setState({ queue: await readQueue(namespace) });
  const link = { linkedKind: "flight" as const, linkedUuid: failed.uuid };
  await workspace.getState().attachLogbookPhoto(
    { aircraftUuid: a.uuid, ...link },
    new File([new Uint8Array([255, 216])], "line.jpg", {
      type: "image/jpeg",
    }),
  );
  const edited = demoFlight(a.uuid, 1, a.currentHobbs + 3600, 0);
  await workspace.getState().replace(failed.uuid, edited);
  const [moved] = workspace.getState().pendingPhotos;
  expect(moved).toMatchObject({ name: "line.jpg", linkedUuid: edited.uuid });
  expect(moved.key).toMatch(new RegExp(`^${edited.uuid}:`));
  expect(await readPendingPhotos(namespace)).toHaveLength(1);
  vi.unstubAllGlobals();
});

it("shows the stored records when a demo save is stale, so the review compares against them", async () => {
  vi.stubGlobal("navigator", { onLine: true });
  const { useWorkspace } = await import("./store");
  const namespace = "demo-stale-save-test";
  await useWorkspace.getState().initialize(namespace, true);
  useWorkspace.setState({ online: true, connected: true });
  const shown = useWorkspace.getState().snapshot!;
  const inspection = shown.inspections[0];
  // Another tab saved a newer version into the shared demo store.
  const stored = (await readSnapshot(namespace + ":all"))!;
  stored.inspections = stored.inspections.map((i) =>
    i.uuid === inspection.uuid
      ? { ...i, description: "Changed elsewhere", version: 1 }
      : i,
  );
  await saveSnapshot(namespace + ":all", stored);
  await expect(
    useWorkspace.getState().backend!.manage({
      action: "inspection.save",
      requestUuid: crypto.randomUUID(),
      reason: "Mine",
      record: {
        ...inspection,
        materials: "",
        archived: false,
        description: "Mine",
        version: 0,
      },
    }),
  ).rejects.toThrow(STALE_RECORD_MESSAGE);
  const current = useWorkspace
    .getState()
    .snapshot!.inspections.find((i) => i.uuid === inspection.uuid)!;
  expect(current).toMatchObject({
    description: "Changed elsewhere",
    version: 1,
  });
  vi.unstubAllGlobals();
});

it("discards a failed entry from the device outbox", async () => {
  const namespace = "discard-test";
  const entry = discrepancy("A");
  await persistOperation(namespace, {
    operation: entry,
    queuedAt: 1,
    error: "Rejected",
  });
  const workspace = await liveWorkspace(namespace, vi.fn());
  expect(workspace.getState().queue).toHaveLength(1);
  await workspace.getState().discard(entry.uuid);
  expect(workspace.getState().queue).toEqual([]);
  expect(await readQueue(namespace)).toEqual([]);
  vi.unstubAllGlobals();
});
it("ignores a snapshot that finishes loading after a newer sign-out", async () => {
  vi.stubGlobal("navigator", { onLine: true });
  const { useWorkspace } = await import("./store");
  await useWorkspace.getState().initialize("receive-order-test", false);
  const stale = useWorkspace.getState().receive(demoSnapshot());
  await useWorkspace.getState().receive(null);
  await stale;
  expect(useWorkspace.getState().snapshot).toBeNull();
  expect(useWorkspace.getState().blocked).toBe(true);
  vi.unstubAllGlobals();
});
it("applies concurrent demo commands without losing either change", async () => {
  vi.stubGlobal("navigator", { onLine: true });
  const { useWorkspace } = await import("./store");
  await useWorkspace.getState().initialize("demo-serial-test", true);
  useWorkspace.setState({ online: true, connected: false });
  const aircraftUuid = useWorkspace.getState().snapshot!.aircraft[0].uuid;
  const a = discrepancy("demo-program", aircraftUuid),
    b = discrepancy("demo-program", aircraftUuid);
  const backend = useWorkspace.getState().backend!;
  await Promise.all([backend.submit(a), backend.submit(b)]);
  const saved = await readSnapshot("demo-serial-test:all");
  expect(saved!.discrepancies.map((d) => d.uuid)).toEqual(
    expect.arrayContaining([a.uuid, b.uuid]),
  );
  vi.unstubAllGlobals();
});
it("gates flights on grounded aircraft locally and shows the server's grounded rejection in the Sync center", async () => {
  const { ConvexError } = await import("convex/values");
  const namespace = "dispatch-gate-test";
  const snapshot = demoSnapshot();
  snapshot.discrepancies.push({
    uuid: "grounding",
    aircraftUuid: snapshot.aircraft[0].uuid,
    description: "Alternator inoperative",
    status: "open",
    grounding: true,
    authorId: snapshot.user.id,
    createdAt: 0,
  });
  const flight = {
    programUuid: "demo-program",
    kind: "flight" as const,
    uuid: crypto.randomUUID(),
    authorId: snapshot.user.id,
    baseVersion: 0,
    input: {
      aircraftUuid: snapshot.aircraft[0].uuid,
      pilotId: snapshot.user.id,
      startTime: new Date(Date.now() - 3600000).toISOString(),
      hobbsOn: snapshot.aircraft[0].currentHobbs + 3600,
      landings: 1,
      cycles: 0,
      origin: "AAA",
      destination: "BBB",
      operation: "Private (Part 91)" as const,
      flightRules: "VFR" as const,
      remarks: "",
      discrepancy: "",
    },
  };
  const submit = vi.fn(async () => {
    throw new ConvexError("N206DF is grounded: Annual inspection overdue.");
  });
  const workspace = await liveWorkspace(namespace, submit);
  workspace.setState({ snapshot: { ...snapshot } });
  await expect(workspace.getState().enqueue(flight)).rejects.toThrow(
    "N206DF is grounded: Open discrepancy: Alternator inoperative",
  );
  expect(await readQueue(namespace)).toEqual([]);
  // Grounded only at sync time: the server rejection is held for attention.
  await persistOperation(namespace, { operation: flight, queuedAt: 1 });
  await workspace.getState().flush();
  expect((await readQueue(namespace))[0].error).toBe(
    "N206DF is grounded: Annual inspection overdue.",
  );
  vi.unstubAllGlobals();
});
it("removes demo job-card evidence until the card is signed or its work order closed", async () => {
  vi.stubGlobal("navigator", { onLine: true });
  const { useWorkspace } = await import("./store");
  const { taskCardCommand } = await import("../../tests/fixtures/taskCards");
  await useWorkspace.getState().initialize("demo-evidence-test", true);
  useWorkspace.setState({ online: true, connected: true });
  const backend = useWorkspace.getState().backend!;
  const command = taskCardCommand();
  await backend.taskCard(command);
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const photo = new File([png], "photo.png", { type: "image/png" });
  await backend.attachTaskEvidence(command.uuid, "photo", photo);
  const evidence = () => useWorkspace.getState().snapshot!.taskEvidence ?? [];
  const [file] = evidence();
  await backend.removeTaskEvidence(file.uuid);
  expect(evidence()).toEqual([]);
  expect(useWorkspace.getState().snapshot!.audit[0]).toMatchObject({
    action: "taskCard.evidence_removed",
    entityUuid: command.uuid,
  });
  await backend.attachTaskEvidence(command.uuid, "photo", photo);
  const saved = await readSnapshot("demo-evidence-test:all");
  saved!.taskCards!.find((t) => t.uuid === command.uuid)!.technicianSignoff = {
    userId: "tech",
    name: "Tech",
    at: 1,
  };
  const local = await import("./local");
  await local.saveSnapshot("demo-evidence-test:all", saved!);
  await expect(backend.removeTaskEvidence(evidence()[0].uuid)).rejects.toThrow(
    "carries no signoff",
  );
  vi.unstubAllGlobals();
});
it("pages the demo change history with the snapshot's visibility rules", async () => {
  vi.stubGlobal("navigator", { onLine: true });
  const { useWorkspace } = await import("./store");
  await useWorkspace.getState().initialize("demo-history-test", true);
  useWorkspace.setState({ online: true, connected: true });
  const backend = useWorkspace.getState().backend!;
  const aircraftUuid = useWorkspace.getState().snapshot!.aircraft[0].uuid;
  for (let i = 0; i < 3; i++)
    await backend.submit(discrepancy("demo-program", aircraftUuid));
  const first = await backend.auditPage({ cursor: null, numItems: 2 });
  expect(first.page).toHaveLength(2);
  expect(first.isDone).toBe(false);
  const rest = await backend.auditPage({
    cursor: first.continueCursor,
    numItems: 100,
    aircraftUuid,
  });
  expect(rest.isDone).toBe(true);
  expect(rest.page.every((a) => a.aircraftUuid === aircraftUuid)).toBe(true);
  vi.unstubAllGlobals();
});
it("records an AD's due limits before and after a demo edit", async () => {
  vi.stubGlobal("navigator", { onLine: true });
  const { useWorkspace } = await import("./store");
  const { blankAD, blankADTask } = await import("../domain/airworthiness");
  await useWorkspace.getState().initialize("demo-ad-audit-test", true);
  useWorkspace.setState({ online: true, connected: true });
  const backend = useWorkspace.getState().backend!;
  const r = blankAD(useWorkspace.getState().snapshot!.aircraft[0].uuid);
  r.source.number = "2026-09-09";
  r.applicability = "Applicable";
  r.reviewRequired = false;
  r.tasks = [
    {
      ...blankADTask(),
      description: "Inspect fittings",
      recurrence: "One-time",
      dueHours: 2300,
    },
  ];
  await backend.saveAD({ kind: "save", record: r });
  // The demo already holds a reviewed AD per set-up aircraft.
  const saved = useWorkspace
    .getState()
    .snapshot!.airworthiness!.find((x) => x.uuid === r.uuid)!;
  const edit = structuredClone(saved);
  edit.tasks[0].dueHours = 3000;
  // A decided AD is a record: changing it needs a reason (issue #21).
  await expect(backend.saveAD({ kind: "save", record: edit })).rejects.toThrow(
    "reason",
  );
  await backend.saveAD({
    kind: "save",
    record: edit,
    reason: "Due hours corrected from paragraph (g)",
  });
  const [edited, created] = useWorkspace
    .getState()
    .snapshot!.audit.filter((a) => a.action === "ad.save");
  expect(created).toMatchObject({ entityUuid: r.uuid, before: undefined });
  expect(created.reason).toBeUndefined();
  expect(edited.reason).toBe("Due hours corrected from paragraph (g)");
  expect(JSON.parse(created.after!)).toMatchObject({
    source: { number: "2026-09-09" },
    applicability: "Applicable",
    tasks: [{ dueHours: 2300 }],
  });
  expect(JSON.parse(edited.before!)).toMatchObject({
    version: 1,
    tasks: [{ dueHours: 2300 }],
  });
  expect(JSON.parse(edited.after!)).toMatchObject({
    version: 2,
    tasks: [{ dueHours: 3000 }],
  });
  vi.unstubAllGlobals();
});
const demoFlight = (
  aircraftUuid: string,
  hoursAgo: number,
  hobbsOn: number,
  baseVersion: number,
) => ({
  programUuid: "demo-program",
  kind: "flight" as const,
  uuid: crypto.randomUUID(),
  authorId: demoSnapshot().user.id,
  baseVersion,
  input: {
    aircraftUuid,
    pilotId: demoSnapshot().user.id,
    startTime: new Date(Date.now() - hoursAgo * 3600000).toISOString(),
    hobbsOn,
    landings: 1,
    cycles: 0,
    origin: "AAA",
    destination: "BBB",
    operation: "Private (Part 91)" as const,
    flightRules: "VFR" as const,
    remarks: "",
    discrepancy: "",
  },
});
it("audits a demo review with the rebuilt flight and each flight it resequenced", async () => {
  vi.stubGlobal("navigator", { onLine: true });
  const { useWorkspace } = await import("./store");
  await useWorkspace.getState().initialize("demo-review-audit-test", true);
  useWorkspace.setState({ online: true, connected: true });
  const backend = useWorkspace.getState().backend!;
  const a = useWorkspace.getState().snapshot!.aircraft[0];
  const later = demoFlight(a.uuid, 1, a.currentHobbs + 3600, 0);
  await backend.submit(later);
  const earlier = demoFlight(a.uuid, 3, a.currentHobbs + 1800, 1);
  await backend.submit(earlier);
  await backend.review(earlier.uuid, "accept", "Late entry verified", {
    ...earlier.input,
  });
  const { audit } = useWorkspace.getState().snapshot!;
  const reviewed = audit.find((e) => e.action === "flight.reviewed")!;
  expect(JSON.parse(reviewed.after!)).toMatchObject({
    status: "accepted",
    hobbsOff: a.currentHobbs,
    hobbsOn: a.currentHobbs + 1800,
  });
  const resequenced = audit.filter((e) => e.action === "flight.resequenced");
  expect(resequenced).toEqual([
    expect.objectContaining({
      entityUuid: later.uuid,
      aircraftUuid: a.uuid,
      reason: expect.stringContaining("was accepted"),
    }),
  ]);
  expect(JSON.parse(resequenced[0].before!)).toEqual({
    hobbsOff: a.currentHobbs,
  });
  expect(JSON.parse(resequenced[0].after!)).toEqual({
    hobbsOff: a.currentHobbs + 1800,
  });
  vi.unstubAllGlobals();
});
it("applies a demo correction made after a legacy counter event and records what the event changed", async () => {
  vi.stubGlobal("navigator", { onLine: true });
  const { useWorkspace } = await import("./store");
  const namespace = "demo-legacy-counter-test";
  await useWorkspace.getState().initialize(namespace, true);
  useWorkspace.setState({ online: true, connected: true });
  const backend = useWorkspace.getState().backend!;
  const a = useWorkspace.getState().snapshot!.aircraft[0];
  const flight = demoFlight(a.uuid, 3, a.currentHobbs + 3600, 0);
  await backend.submit(flight);
  // A counter event saved by an earlier version: every counter, no change list.
  const saved = (await readSnapshot(namespace + ":all"))!;
  const flown = saved.aircraft.find((x) => x.uuid === a.uuid)!;
  const legacy = {
    at: new Date(Date.now() - 3600000).toISOString(),
    meter: flown.meter,
    adjustmentSeconds: flown.adjustmentSeconds,
    currentHobbs: flown.currentHobbs,
    currentTach: flown.currentTach,
    currentFlightTimeLog: 360000,
    cycles: flown.cycles,
    landings: flown.landings,
  };
  Object.assign(flown, {
    flightTimeLog: true,
    currentFlightTimeLog: 360000,
    counterEvents: [legacy],
  });
  const local = await import("./local");
  await local.saveSnapshot(namespace + ":all", saved);
  await backend.review(flight.uuid, "accept", "Paper log shows 2342.6", {
    ...flight.input,
    hobbsOn: a.currentHobbs + 5040,
    landings: 3,
  });
  const after = useWorkspace
    .getState()
    .snapshot!.aircraft.find((x) => x.uuid === a.uuid)!;
  expect(after).toMatchObject({
    currentHobbs: a.currentHobbs + 5040,
    landings: a.landings + 3,
    currentFlightTimeLog: 360000,
  });
  expect(after.counterEvents).toEqual([
    { ...legacy, changed: ["currentFlightTimeLog"], previous: {} },
  ]);
  vi.unstubAllGlobals();
});
it("keeps renewed demo access after the next demo change", async () => {
  vi.stubGlobal("navigator", { onLine: true });
  const { useWorkspace, renewDemoAccess } = await import("./store");
  const { offlineValid } = await import("../domain/model");
  const local = await import("./local");
  const namespace = "demo-renew-test";
  await useWorkspace.getState().initialize(namespace, true);
  // Eight days pass: both stored demo snapshots carry the old sign-in time.
  for (const key of [namespace, namespace + ":all"]) {
    const s = (await readSnapshot(key))!;
    await local.saveSnapshot(key, {
      ...s,
      authenticatedAt: Date.now() - 8 * 86400000,
    });
  }
  await useWorkspace.getState().initialize(namespace, true);
  useWorkspace.setState({ online: true, connected: true });
  expect(offlineValid(useWorkspace.getState().snapshot!)).toBe(false);
  await renewDemoAccess();
  expect(offlineValid(useWorkspace.getState().snapshot!)).toBe(true);
  const aircraftUuid = useWorkspace.getState().snapshot!.aircraft[0].uuid;
  await useWorkspace
    .getState()
    .backend!.submit(discrepancy("demo-program", aircraftUuid));
  expect(offlineValid(useWorkspace.getState().snapshot!)).toBe(true);
  expect(offlineValid((await readSnapshot(namespace + ":all"))!)).toBe(true);
  vi.unstubAllGlobals();
});
it("removes kept manuals on sign-out, when the session ends and when a snapshot no longer allows them", async () => {
  const { MemoryCacheStorage, pdfBytes, streamedResponse } =
    await import("../../tests/fixtures/cacheStorage");
  const { keepManual, listKeptManuals } = await import("./deviceManuals");
  vi.stubGlobal("navigator", { onLine: true });
  vi.stubGlobal("caches", new MemoryCacheStorage());
  const { useWorkspace } = await import("./store");
  const namespace = "kept-manuals-test";
  const manual = (uuid: string) => ({
    uuid,
    aircraftUuid: "demo-206",
    title: "Manual",
    documentNumber: "",
    revision: "1",
    revisionDate: "",
    filename: "manual.pdf",
    size: 64,
    pageCount: 1,
    uploadedAt: 1,
    uploadedBy: "demo-admin",
  });
  const a = crypto.randomUUID(),
    b = crypto.randomUUID();
  const snapshot = { ...demoSnapshot(), manuals: [manual(a), manual(b)] };
  const keep = (uuid: string) =>
    keepManual({
      namespace,
      snapshot,
      uuid,
      download: async () => streamedResponse(pdfBytes(64)),
    });
  const kept = async () =>
    (await listKeptManuals(namespace, snapshot)).map((m) => m.uuid).sort();
  await useWorkspace.getState().initialize(namespace, false);
  await useWorkspace.getState().receive(snapshot);
  await keep(a);
  await keep(b);
  expect(await kept()).toEqual([a, b].sort());

  // Program switched away from b's aircraft: the next snapshot drops it.
  await useWorkspace.getState().receive({ ...snapshot, manuals: [manual(a)] });
  await vi.waitFor(async () => expect(await kept()).toEqual([a]));

  // The session ended on the server.
  await useWorkspace.getState().receive(null);
  expect(await kept()).toEqual([]);

  await useWorkspace.getState().receive(snapshot);
  await keep(a);
  await useWorkspace.getState().signOutLocal();
  expect(await kept()).toEqual([]);
  vi.unstubAllGlobals();
});

async function signedInWorkspace(namespace: string, submit = vi.fn()) {
  const workspace = await liveWorkspace(namespace, submit);
  workspace.setState({ snapshot: demoSnapshot(), queue: [] });
  return workspace;
}

it("refuses entries the device may not queue", async () => {
  const workspace = await signedInWorkspace("enqueue-refusals-test");
  const own = discrepancy("demo-program", demoSnapshot().aircraft[0].uuid);
  workspace.setState({ blocked: true });
  await expect(workspace.getState().enqueue(own)).rejects.toThrow(
    "Your offline access expired. Reconnect and sign in; pending entries are preserved.",
  );
  workspace.setState({ blocked: false });
  await expect(
    workspace.getState().enqueue({ ...own, authorId: "someone-else" }),
  ).rejects.toThrow("Account does not match this entry.");
  await expect(
    workspace.getState().enqueue({ ...own, aircraftUuid: "elsewhere" }),
  ).rejects.toThrow("You cannot add entries for this aircraft.");
  await expect(
    workspace.getState().enqueue({ ...own, description: " \n " }),
  ).rejects.toThrow("Describe what was observed in 1\u20135000 characters.");
  expect(await readQueue("enqueue-refusals-test")).toEqual([]);
  vi.unstubAllGlobals();
});

it("queues an entry for the active program and reports a held sync", async () => {
  const namespace = "enqueue-saved-test";
  const submit = vi.fn().mockResolvedValue({ status: "review" });
  const workspace = await signedInWorkspace(namespace, submit);
  const { aircraft } = demoSnapshot();
  const { programUuid: _ignored, ...entry } = discrepancy(
    "x",
    aircraft[0].uuid,
  );
  workspace.setState({ connected: false });
  await workspace.getState().enqueue(entry);
  expect(workspace.getState().notice).toBe(
    "Entry saved on this device. It will sync when connected.",
  );
  expect(workspace.getState().queue[0].operation.programUuid).toBe(
    "demo-program",
  );
  workspace.getState().setConnection(true, true);
  await vi.waitFor(() =>
    expect(workspace.getState().notice).toBe(
      "Entry synced and held for administrator review. Aircraft totals are unchanged.",
    ),
  );
  vi.unstubAllGlobals();
});

it("allows one queued flight per flight plan", async () => {
  const workspace = await signedInWorkspace("plan-queue-test");
  const snapshot = demoSnapshot();
  const a = snapshot.aircraft[0];
  const planUuid = crypto.randomUUID();
  const plan = { uuid: planUuid, aircraftUuid: a.uuid, status: "proposed" };
  workspace.setState({
    snapshot: { ...snapshot, flightPlans: [plan as never] },
  });
  const planned = () => {
    const flight = demoFlight(a.uuid, 1, a.currentHobbs + 3600, 0);
    return { ...flight, input: { ...flight.input, flightPlanUuid: planUuid } };
  };
  const pending = { operation: planned(), queuedAt: 1 };
  workspace.setState({ queue: [pending] });
  await expect(workspace.getState().enqueue(planned())).rejects.toThrow(
    "This plan already has a flight pending synchronization.",
  );
  workspace.setState({ queue: [{ ...pending, error: "Rejected" }] });
  await expect(workspace.getState().enqueue(planned())).rejects.toThrow(
    "This plan has a failed flight entry. Discard it in the Sync center before logging the flight again.",
  );
  vi.unstubAllGlobals();
});

it("refuses a new entry with a retired type and keeps an edited entry's own type", async () => {
  const namespace = "retired-type-test";
  const workspace = await signedInWorkspace(namespace);
  const snapshot = demoSnapshot();
  const types = DEFAULT_FLIGHT_TYPES.types.map((t) => ({
    ...t,
    retired: ["Maintenance/ferry", "Commercial (Part 135)"].includes(t.label),
  }));
  const flightTypes = { ...DEFAULT_FLIGHT_TYPES, types };
  workspace.setState({
    snapshot: { ...snapshot, installProfile: { flightTypes } },
  });
  const a = snapshot.aircraft[0];
  const ferry = (operation = "Maintenance/ferry") => {
    const flight = demoFlight(a.uuid, 1, a.currentHobbs + 3600, a.version);
    return { ...flight, input: { ...flight.input, operation } };
  };
  await expect(workspace.getState().enqueue(ferry())).rejects.toThrow(
    "“Maintenance/ferry” is retired. Choose a current type of operation.",
  );
  const queued = { operation: ferry(), queuedAt: 1, error: "Rejected" };
  await persistOperation(namespace, queued);
  workspace.setState({ queue: await readQueue(namespace), connected: false });
  const edited = ferry();
  await workspace.getState().replace(queued.operation.uuid, edited);
  expect(workspace.getState().queue.map((q) => q.operation.uuid)).toEqual([
    edited.uuid,
  ]);
  // Only the entry's own type is kept: another retired one is refused, and
  // the entry is put back.
  await expect(
    workspace.getState().replace(edited.uuid, ferry("Commercial (Part 135)")),
  ).rejects.toThrow("“Commercial (Part 135)” is retired.");
  expect(workspace.getState().queue.map((q) => q.operation.uuid)).toEqual([
    edited.uuid,
  ]);
  // A label the device's list lacks may be newer than the list: the server
  // checks it when the entry syncs.
  const banner = ferry();
  banner.input.operation = "Banner tow";
  await workspace.getState().enqueue(banner);
  expect(workspace.getState().queue).toHaveLength(2);
  vi.unstubAllGlobals();
});

it("keeps the type a started flight was flown under, and only that type", async () => {
  const workspace = await signedInWorkspace("started-type-test");
  const snapshot = demoSnapshot();
  const types = DEFAULT_FLIGHT_TYPES.types.map((t) => ({
    ...t,
    retired: ["Maintenance/ferry", "Commercial (Part 135)"].includes(t.label),
  }));
  const flightTypes = { ...DEFAULT_FLIGHT_TYPES, types };
  workspace.setState({
    snapshot: { ...snapshot, installProfile: { flightTypes } },
    connected: false,
  });
  const a = snapshot.aircraft[0];
  const ended = (operation: string) => {
    const flight = demoFlight(a.uuid, 1, a.currentHobbs + 3600, a.version);
    return { ...flight, input: { ...flight.input, operation } };
  };
  await expect(
    workspace
      .getState()
      .enqueue(ended("Commercial (Part 135)"), "Maintenance/ferry"),
  ).rejects.toThrow("“Commercial (Part 135)” is retired.");
  await workspace
    .getState()
    .enqueue(ended("Maintenance/ferry"), "Maintenance/ferry");
  expect(workspace.getState().queue).toHaveLength(1);
  vi.unstubAllGlobals();
});

// Three legs logged offline on one aircraft, each queued from the stored
// readings the form opened with, then synced through the demo backend.
async function syncOfflineLegs(namespace: string, firstLegHours = 1) {
  vi.stubGlobal("navigator", { onLine: true });
  const { useWorkspace } = await import("./store");
  await useWorkspace.getState().initialize(namespace, true);
  useWorkspace.setState({ online: true, connected: false });
  const a = useWorkspace.getState().snapshot!.aircraft[0];
  const ends = [firstLegHours, firstLegHours + 1, firstLegHours + 2];
  const legs = ends.map((hours, i) =>
    demoFlight(a.uuid, 3 - i, a.currentHobbs + hours * 3600, a.version),
  );
  for (const leg of legs) {
    await useWorkspace.getState().enqueue(leg);
    // The outbox is ordered by queue time, in milliseconds.
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
  const queued = useWorkspace.getState().queue.map((q) => q.operation);
  useWorkspace.getState().setConnection(true, true);
  await vi.waitFor(() => expect(useWorkspace.getState().queue).toEqual([]));
  const s = useWorkspace.getState().snapshot!;
  const status = legs.map((l) => s.flights.find((f) => f.uuid === l.uuid));
  return { a, queued, status, after: s.aircraft[0] };
}

it("queues a pilot's offline legs on one aircraft so they are accepted in order", async () => {
  const { a, queued, status, after } = await syncOfflineLegs("offline-legs");
  expect(queued.map((op) => op.kind === "flight" && op.baseVersion)).toEqual([
    a.version,
    a.version + 1,
    a.version + 2,
  ]);
  expect(status.map((f) => f?.status)).toEqual([
    "accepted",
    "accepted",
    "accepted",
  ]);
  expect(status.map((f) => f?.hobbsOff)).toEqual([
    a.currentHobbs,
    a.currentHobbs + 3600,
    a.currentHobbs + 2 * 3600,
  ]);
  expect(after.currentHobbs).toBe(a.currentHobbs + 3 * 3600);
  vi.unstubAllGlobals();
});

it("holds every later offline leg when the first is held", async () => {
  // 30 hours is longer than any single flight, so the first leg is held.
  const { a, status, after } = await syncOfflineLegs("offline-legs-held", 30);
  expect(status.map((f) => f?.status)).toEqual(["review", "review", "review"]);
  expect(status.slice(1).map((f) => f?.reviewReason)).toEqual([
    "Aircraft totals changed after this entry was started.",
    "Aircraft totals changed after this entry was started.",
  ]);
  expect(after.currentHobbs).toBe(a.currentHobbs);
  vi.unstubAllGlobals();
});

it("keeps the version of a leg whose form opened on other readings", async () => {
  const workspace = await signedInWorkspace("offline-legs-stale");
  workspace.setState({ connected: false });
  const a = demoSnapshot().aircraft[0];
  await workspace
    .getState()
    .enqueue(demoFlight(a.uuid, 2, a.currentHobbs + 3600, a.version));
  await new Promise((resolve) => setTimeout(resolve, 2));
  await workspace
    .getState()
    .enqueue(demoFlight(a.uuid, 1, a.currentHobbs + 7200, a.version + 5));
  expect(
    workspace
      .getState()
      .queue.map(
        (q) => q.operation.kind === "flight" && q.operation.baseVersion,
      ),
  ).toEqual([a.version, a.version + 5]);
  vi.unstubAllGlobals();
});

it("queues the end of a flight the aircraft was grounded after it began", async () => {
  const workspace = await signedInWorkspace("grounded-in-flight");
  workspace.setState({ connected: false });
  const a = demoSnapshot().aircraft[0];
  const leg = demoFlight(a.uuid, 2, a.currentHobbs + 3600, a.version);
  const s = demoSnapshot();
  s.discrepancies.push({
    uuid: "hard-landing",
    aircraftUuid: a.uuid,
    description: "Hard landing",
    status: "open",
    grounding: true,
    authorId: s.user.id,
    createdAt: Date.now() - 3600000,
  });
  workspace.setState({ snapshot: s });
  await workspace.getState().enqueue(leg);
  expect(workspace.getState().queue.map((q) => q.operation.uuid)).toEqual([
    leg.uuid,
  ]);
  const later = demoFlight(a.uuid, 0.5, a.currentHobbs + 7200, a.version);
  await expect(workspace.getState().enqueue(later)).rejects.toThrow(
    "N206DF is grounded",
  );
  vi.unstubAllGlobals();
});

it("clears what the device keeps for the user on sign-out, except other people's unsynced work and device settings", async () => {
  const { MemoryCacheStorage } =
    await import("../../tests/fixtures/cacheStorage");
  vi.stubGlobal("caches", new MemoryCacheStorage());
  const namespace = "sign-out-test";
  const userId = demoSnapshot().user.id;
  const storage: Record<string, string> = {
    [`mr-guided:${namespace}:user`]: "{}",
    [`mr-checks:${namespace}:user:list`]: "{}",
    [`mr-legal:${namespace}:privacyNotice`]: "{}",
    "mr-guided:other:user": "{}",
    "mr-theme": "dark",
  };
  Object.defineProperty(storage, "removeItem", {
    value: (key: string) => delete storage[key],
  });
  vi.stubGlobal("localStorage", storage);
  const own = discrepancy("demo-program");
  const theirs = { ...discrepancy("demo-program"), authorId: "someone-else" };
  await persistOperation(namespace, { operation: own, queuedAt: 1 });
  await persistOperation(namespace, { operation: theirs, queuedAt: 2 });
  await savePendingPhoto(namespace, waitingPhoto("own", userId));
  await savePendingPhoto(namespace, waitingPhoto("theirs", "someone-else"));
  await saveFavorites(`${namespace}:${userId}`, ["demo-206"]);
  const workspace = await signedInWorkspace(namespace);
  workspace.setState({ favorites: ["demo-206"] });

  await workspace.getState().signOutLocal();

  expect(Object.keys(storage).sort()).toEqual([
    "mr-guided:other:user",
    "mr-theme",
  ]);
  const state = workspace.getState();
  expect(state).toMatchObject({ snapshot: null, blocked: true, favorites: [] });
  expect(state.queue.map((q) => q.operation.uuid)).toEqual([theirs.uuid]);
  expect(state.pendingPhotos.map((p) => p.key)).toEqual(["f1:theirs"]);
  expect((await readQueue(namespace)).map((q) => q.operation.uuid)).toEqual([
    theirs.uuid,
  ]);
  expect((await readPendingPhotos(namespace)).map((p) => p.key)).toEqual([
    "f1:theirs",
  ]);
  expect(await readSnapshot(namespace)).toBeUndefined();
  expect(await readFavorites(`${namespace}:${userId}`)).toBeUndefined();
  vi.unstubAllGlobals();
});

it("clears everything else, then says so, when storage refuses to remove a draft on sign-out", async () => {
  const namespace = "sign-out-refused-draft-test";
  const refused = `mr-checks:${namespace}:user:list`;
  const storage: Record<string, string> = {
    [refused]: "{}",
    [`mr-guided:${namespace}:user`]: "{}",
    [`mr-setup:${namespace}:user:demo-206`]: "{}",
  };
  Object.defineProperty(storage, "removeItem", {
    value: (key: string) => {
      if (key === refused)
        throw new DOMException("The operation is insecure.", "SecurityError");
      delete storage[key];
    },
  });
  vi.stubGlobal("localStorage", storage);
  const workspace = await signedInWorkspace(namespace);

  await expect(workspace.getState().signOutLocal()).rejects.toThrow(
    "Browser storage refused to remove 1 form draft(s) from this device.",
  );

  expect(Object.keys(storage)).toEqual([refused]);
  expect(workspace.getState()).toMatchObject({ snapshot: null, blocked: true });
  expect(await readSnapshot(namespace)).toBeUndefined();
  vi.unstubAllGlobals();
});

it("does not put back an entry the server refuses after the user signed out", async () => {
  const { ConvexError } = await import("convex/values");
  const namespace = "sign-out-race-test";
  const entry = discrepancy("A");
  await persistOperation(namespace, { operation: entry, queuedAt: 1 });
  let refuse: (error: Error) => void = () => {};
  const submit = vi.fn(
    () => new Promise<never>((_resolve, reject) => (refuse = reject)),
  );
  const workspace = await liveWorkspace(namespace, submit);
  const flushing = workspace.getState().flush();
  await vi.waitFor(() => expect(submit).toHaveBeenCalled());
  await workspace.getState().signOutLocal();
  refuse(new ConvexError("This aircraft is no longer in your program."));
  await flushing;
  expect(await readQueue(namespace)).toEqual([]);
  vi.unstubAllGlobals();
});

function waitingPhoto(id: string, authorId: string) {
  return {
    key: `f1:${id}`,
    aircraftUuid: "demo-206",
    linkedKind: "flight" as const,
    linkedUuid: "f1",
    authorId,
    programUuid: "demo-program",
    name: "page.jpg",
    type: "image/jpeg",
    size: 1,
    queuedAt: 1,
    blob: new Blob([new Uint8Array([1])], { type: "image/jpeg" }),
  };
}

it("keeps favorites per user and offers demo-only tools only in the demo", async () => {
  const { previewDemoOwner, renewDemoAccess } = await import("./store");
  const local = await import("./local");
  const workspace = await signedInWorkspace("favorites-test");
  const userId = demoSnapshot().user.id;
  await workspace.getState().toggleFavorite("demo-206");
  expect(await local.readFavorites(`favorites-test:${userId}`)).toEqual([
    "demo-206",
  ]);
  await workspace.getState().toggleFavorite("demo-206");
  expect(workspace.getState().favorites).toEqual([]);
  await expect(previewDemoOwner(true)).rejects.toThrow(
    "Owner preview is available in the demo.",
  );
  await expect(renewDemoAccess()).rejects.toThrow(
    "Renewal is available in the demo.",
  );
  vi.unstubAllGlobals();
});

it("keeps a logbook photo on the device until its flight has synced, then uploads it once", async () => {
  const namespace = "photo-queue-test";
  const s = { ...demoSnapshot(), activeProgramUuid: "A" };
  const aircraftUuid = s.aircraft[0].uuid;
  const flightUuid = crypto.randomUUID();
  const uploadAircraftFile = vi.fn().mockResolvedValue(undefined);
  const workspace = await liveWorkspace(namespace, vi.fn());
  workspace.setState({
    snapshot: s,
    connected: false,
    backend: { uploadAircraftFile } as unknown as Backend,
  });
  const target = {
    aircraftUuid,
    linkedKind: "flight" as const,
    linkedUuid: flightUuid,
  };
  const page = new File([new Uint8Array([255, 216])], "line.jpg", {
    type: "image/jpeg",
  });
  await expect(
    workspace.getState().attachLogbookPhoto(
      target,
      new File([], "x.heic", {
        type: "image/heic",
      }),
    ),
  ).rejects.toThrow("HEIC photos are not accepted.");
  // A phone names every camera capture alike: the facing page has the same
  // name as the first line but is a different photo, and both are kept.
  const facing = new File([new Uint8Array([255, 216, 9])], "line.jpg", {
    type: "image/jpeg",
  });
  await workspace.getState().attachLogbookPhoto(target, page);
  await workspace.getState().attachLogbookPhoto(target, facing);
  const queued = workspace.getState().pendingPhotos;
  expect(queued.map((p) => p.size).sort()).toEqual([2, 3]);
  expect(queued[0]).toMatchObject({ authorId: s.user.id, programUuid: "A" });
  expect(queued[0].key).toMatch(new RegExp(`^${flightUuid}:`));
  expect(queued[0].key).not.toBe(queued[1].key);
  expect(uploadAircraftFile).not.toHaveBeenCalled();
  // Connected, but the server does not know the flight yet.
  workspace.getState().setConnection(true, true);
  await workspace.getState().flush();
  expect(uploadAircraftFile).not.toHaveBeenCalled();
  expect(await readPendingPhotos(namespace)).toHaveLength(2);
  const flight: Flight = {
    uuid: flightUuid,
    aircraftUuid,
    authorId: s.user.id,
    pilotId: s.user.id,
    submittedAt: 1,
    status: "accepted",
    startTime: "2026-03-04T10:00:00Z",
    hobbsOn: 3600,
    landings: 1,
    cycles: 1,
    origin: "A",
    destination: "B",
    operation: "Private (Part 91)",
    flightRules: "VFR",
    remarks: "",
    discrepancy: "",
  };
  await workspace.getState().receive({ ...s, flights: [flight] });
  await vi.waitFor(() =>
    expect(workspace.getState().pendingPhotos).toEqual([]),
  );
  expect(uploadAircraftFile).toHaveBeenCalledTimes(2);
  const calls = uploadAircraftFile.mock.calls as [
    string,
    string,
    File,
    object,
  ][];
  for (const [calledAircraft, category, file, link] of calls)
    expect([calledAircraft, category, file.name, file.type, link]).toEqual([
      aircraftUuid,
      "logbook-page",
      "line.jpg",
      "image/jpeg",
      { linkedKind: "flight", linkedUuid: flightUuid },
    ]);
  expect(calls.map(([, , file]) => file.size).sort()).toEqual([2, 3]);
  expect(await readPendingPhotos(namespace)).toEqual([]);
  // With the flight synced and a connection, a photo uploads at once.
  await workspace.getState().attachLogbookPhoto(target, page);
  expect(uploadAircraftFile).toHaveBeenCalledTimes(3);
  expect(workspace.getState().pendingPhotos).toEqual([]);
  vi.unstubAllGlobals();
});

it("uploads a photo of an older record without waiting for it to sync", async () => {
  const namespace = "photo-older-record-test";
  const s = { ...demoSnapshot(), activeProgramUuid: "A" };
  const uploadAircraftFile = vi.fn().mockResolvedValue(undefined);
  const workspace = await liveWorkspace(namespace, vi.fn());
  workspace.setState({
    snapshot: s,
    connected: false,
    backend: { uploadAircraftFile } as unknown as Backend,
  });
  const target = {
    aircraftUuid: s.aircraft[0].uuid,
    linkedKind: "work-order" as const,
    linkedUuid: crypto.randomUUID(),
    olderRecord: true,
  };
  const page = () =>
    new File([new Uint8Array([255, 216])], "signed.jpg", {
      type: "image/jpeg",
    });
  await workspace.getState().attachLogbookPhoto(target, page());
  expect(workspace.getState().pendingPhotos).toMatchObject([
    { olderRecord: true },
  ]);
  expect(workspace.getState().notice).toBe(
    "Photo saved on this device. It will upload when connected.",
  );
  workspace.getState().setConnection(true, true);
  await vi.waitFor(() =>
    expect(workspace.getState().pendingPhotos).toEqual([]),
  );
  await workspace.getState().attachLogbookPhoto(target, page());
  expect(uploadAircraftFile).toHaveBeenCalledTimes(2);
  expect(workspace.getState().pendingPhotos).toEqual([]);
  vi.unstubAllGlobals();
});

it("holds a refused photo for attention, retries it on request and discards it", async () => {
  const { ConvexError } = await import("convex/values");
  const namespace = "photo-refusal-test";
  const s = { ...demoSnapshot(), activeProgramUuid: "A" };
  const aircraftUuid = s.aircraft[0].uuid;
  // The first attempt fails for each photo: a refusal for one, a dropped
  // connection for the other.
  const attempted = new Set<string>();
  const uploadAircraftFile = vi.fn(
    async (_aircraft: string, _category: string, file: File) => {
      if (attempted.has(file.name)) return;
      attempted.add(file.name);
      if (file.name === "signed.jpg")
        throw new ConvexError("Flight not found.");
      throw new Error("WebSocket closed");
    },
  );
  const workspace = await liveWorkspace(namespace, vi.fn());
  workspace.setState({
    snapshot: s,
    connected: false,
    backend: { uploadAircraftFile } as unknown as Backend,
  });
  const order = {
    uuid: crypto.randomUUID(),
    aircraftUuid,
    status: "completed",
  };
  const target = {
    aircraftUuid,
    linkedKind: "work-order" as const,
    linkedUuid: order.uuid,
  };
  const page = (name: string) =>
    new File([new Uint8Array([255, 216])], name, { type: "image/jpeg" });
  await workspace.getState().attachLogbookPhoto(target, page("signed.jpg"));
  await workspace.getState().attachLogbookPhoto(target, page("flaky.jpg"));
  workspace.setState({
    snapshot: { ...s, workOrders: [order as never] },
    connected: true,
  });
  await workspace.getState().flush();
  expect(
    workspace
      .getState()
      .pendingPhotos.map((p) => [p.name, p.error])
      .sort(),
  ).toEqual([
    ["flaky.jpg", undefined],
    ["signed.jpg", "Flight not found."],
  ]);
  // The transient failure is resent; the refused photo waits for the user.
  await workspace.getState().flush();
  expect(workspace.getState().pendingPhotos.map((p) => p.name)).toEqual([
    "signed.jpg",
  ]);
  await workspace.getState().flush(true);
  expect(workspace.getState().pendingPhotos).toEqual([]);
  await workspace
    .getState()
    .attachLogbookPhoto(
      { ...target, linkedUuid: "unknown" },
      page("orphan.jpg"),
    );
  await workspace.getState().flush();
  expect(workspace.getState().pendingPhotos.map((p) => p.name)).toEqual([
    "orphan.jpg",
  ]);
  const [orphan] = workspace.getState().pendingPhotos;
  await workspace.getState().discardPhoto(orphan.key);
  expect(workspace.getState().pendingPhotos).toEqual([]);
  expect(await readPendingPhotos(namespace)).toEqual([]);
  vi.unstubAllGlobals();
});

it("opens a live device copy only in the current program scope format, with its favorites", async () => {
  vi.stubGlobal("navigator", { onLine: true });
  const { useWorkspace } = await import("./store");
  const { programScopeVersion: _old, ...unscoped } = demoSnapshot();
  await saveSnapshot("scope-format-old", unscoped);
  await useWorkspace.getState().initialize("scope-format-old", false);
  expect(useWorkspace.getState()).toMatchObject({
    ready: true,
    snapshot: null,
    favorites: [],
  });
  const current = { ...demoSnapshot(), programScopeVersion: 1 as const };
  await saveSnapshot("scope-format-current", current);
  await saveFavorites(`scope-format-current:${current.user.id}`, ["a1"]);
  await useWorkspace.getState().initialize("scope-format-current", false);
  expect(useWorkspace.getState()).toMatchObject({
    ready: true,
    snapshot: current,
    favorites: ["a1"],
  });
  vi.unstubAllGlobals();
});

// A snapshot as the server sends it: in the current program scope format,
// and never with the install profile.
function serverSnapshot(syncedAt = 1): Snapshot {
  const { installProfile: _none, ...snapshot } = demoSnapshot();
  return { ...snapshot, programScopeVersion: 1, syncedAt };
}

// Profiles told apart by the version of the flight-type list they report.
function profileAt(version: number): InstallProfile {
  const profile = installProfileOf({}, {});
  return { ...profile, versions: { ...profile.versions, flightType: version } };
}

async function openWorkspace(namespace: string, online = true) {
  vi.stubGlobal("navigator", { onLine: online });
  const { useWorkspace } = await import("./store");
  await useWorkspace.getState().initialize(namespace, false);
  useWorkspace.setState({ online, connected: false });
  return useWorkspace;
}

// Each device write of a snapshot is applied at once, in call order as
// IndexedDB applies them, but reports back only when the test releases it.
async function holdSnapshotWrites() {
  const device = await import("./local");
  const write = device.saveSnapshot;
  const releases: (() => void)[] = [];
  const spy = vi
    .spyOn(device, "saveSnapshot")
    .mockImplementation(async (...args) => {
      await write(...args);
      await new Promise<void>((release) => releases.push(release));
    });
  onTestFinished(() => spy.mockRestore());
  return releases;
}

// The favorites read that showing a snapshot starts with waits for the test.
async function holdFavoritesRead() {
  const device = await import("./local");
  const read = device.readFavorites;
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  const spy = vi
    .spyOn(device, "readFavorites")
    .mockImplementation(async (key) => {
      await held;
      return read(key);
    });
  onTestFinished(() => spy.mockRestore());
  return release;
}

it("keeps a profile that arrives before the snapshot, and shows both", async () => {
  const namespace = "profile-first-test";
  const workspace = await openWorkspace(namespace);
  const snapshot = serverSnapshot();
  await workspace.getState().receiveProfile(profileAt(1));
  expect(workspace.getState().snapshot).toBeNull();
  expect(await readSnapshot(namespace)).toBeUndefined();
  await workspace.getState().receive(snapshot);
  const kept = { ...snapshot, installProfile: profileAt(1) };
  expect(workspace.getState().snapshot).toEqual(kept);
  expect(await readSnapshot(namespace)).toEqual(kept);
  vi.unstubAllGlobals();
});

it("patches a profile into the snapshot shown and into its device copy", async () => {
  const namespace = "profile-patch-test";
  const workspace = await openWorkspace(namespace);
  const snapshot = serverSnapshot();
  await workspace.getState().receive(snapshot);
  expect(workspace.getState().snapshot).toBe(snapshot);
  for (const profile of [profileAt(1), profileAt(2)]) {
    await workspace.getState().receiveProfile(profile);
    const kept = { ...snapshot, installProfile: profile };
    expect(workspace.getState().snapshot).toEqual(kept);
    expect(await readSnapshot(namespace)).toEqual(kept);
  }
  vi.unstubAllGlobals();
});

it("carries the cached profile into each later snapshot", async () => {
  const namespace = "profile-carried-test";
  await saveSnapshot(namespace, {
    ...serverSnapshot(),
    installProfile: profileAt(1),
  });
  const workspace = await openWorkspace(namespace);
  for (const snapshot of [serverSnapshot(2), serverSnapshot(3)]) {
    await workspace.getState().receive(snapshot);
    const kept = { ...snapshot, installProfile: profileAt(1) };
    expect(workspace.getState().snapshot).toEqual(kept);
    expect(await readSnapshot(namespace)).toEqual(kept);
  }
  vi.unstubAllGlobals();
});

it("keeps the profile a snapshot carries, as a demo view does", async () => {
  const namespace = "profile-carried-by-snapshot-test";
  const workspace = await openWorkspace(namespace);
  for (const profile of [profileAt(1), profileAt(2)]) {
    const view = { ...serverSnapshot(), installProfile: profile };
    await workspace.getState().receive(view);
    expect(workspace.getState().snapshot).toBe(view);
    expect(await readSnapshot(namespace)).toEqual(view);
  }
  vi.unstubAllGlobals();
});

it("keeps the newest snapshot and the newest profile when their device writes overlap", async () => {
  const namespace = "profile-overlap-test";
  const workspace = await openWorkspace(namespace);
  const releases = await holdSnapshotWrites();
  const { receive, receiveProfile } = workspace.getState();
  const [a, b] = [serverSnapshot(1), serverSnapshot(2)];
  const calls = [receive(a)];
  await vi.waitFor(() => expect(releases).toHaveLength(1));
  calls.push(receiveProfile(profileAt(1)));
  await vi.waitFor(() => expect(releases).toHaveLength(2));
  calls.push(receive(b));
  await vi.waitFor(() => expect(releases).toHaveLength(3));
  // Newest first: a call that finishes late must not show what it carried.
  for (const release of releases.reverse()) release();
  await Promise.all(calls);
  const kept = { ...b, installProfile: profileAt(1) };
  expect(workspace.getState().snapshot).toEqual(kept);
  expect(await readSnapshot(namespace)).toEqual(kept);
  vi.unstubAllGlobals();
});

it("shows a snapshot still being cached with the profile that arrives meanwhile, then syncs", async () => {
  const namespace = "profile-carries-snapshot-test";
  const snapshot = serverSnapshot();
  const entry = discrepancy(snapshot.activeProgramUuid!);
  await persistOperation(namespace, { operation: entry, queuedAt: 1 });
  await saveFavorites(`${namespace}:${snapshot.user.id}`, ["demo-206"]);
  const submit = vi.fn().mockResolvedValue({ status: "accepted" });
  const workspace = await openWorkspace(namespace);
  workspace.setState({
    connected: true,
    backend: { submit } as unknown as Backend,
  });
  const releases = await holdSnapshotWrites();
  const arriving = workspace.getState().receive(snapshot);
  await vi.waitFor(() => expect(releases).toHaveLength(1));
  const patched = workspace.getState().receiveProfile(profileAt(1));
  await vi.waitFor(() => expect(releases).toHaveLength(2));
  for (const release of releases.reverse()) release();
  await Promise.all([arriving, patched]);
  const kept = { ...snapshot, installProfile: profileAt(1) };
  expect(workspace.getState()).toMatchObject({
    snapshot: kept,
    favorites: ["demo-206"],
    blocked: false,
  });
  expect(await readSnapshot(namespace)).toEqual(kept);
  await vi.waitFor(() => expect(submit).toHaveBeenCalledExactlyOnceWith(entry));
  vi.unstubAllGlobals();
});

it("never puts the device's older profile back over one the server sent", async () => {
  const namespace = "profile-newest-test";
  await saveSnapshot(namespace, {
    ...serverSnapshot(),
    installProfile: profileAt(1),
  });
  const workspace = await openWorkspace(namespace);
  const releases = await holdSnapshotWrites();
  // The snapshot is on its way to the device with the copy's older profile
  // when the server's newer one arrives.
  const snapshot = serverSnapshot(2);
  const arriving = workspace.getState().receive(snapshot);
  await vi.waitFor(() => expect(releases).toHaveLength(1));
  const patched = workspace.getState().receiveProfile(profileAt(2));
  await vi.waitFor(() => expect(releases).toHaveLength(2));
  for (const release of releases.reverse()) release();
  await Promise.all([arriving, patched]);
  vi.restoreAllMocks();
  const kept = { ...snapshot, installProfile: profileAt(2) };
  expect(workspace.getState().snapshot).toEqual(kept);
  expect(await readSnapshot(namespace)).toEqual(kept);

  const later = serverSnapshot(3);
  await workspace.getState().receive(later);
  expect(workspace.getState().snapshot?.installProfile).toEqual(profileAt(2));
  // A reload opens the device copy before the server answers.
  await workspace.getState().initialize(namespace, false);
  expect(workspace.getState().snapshot).toEqual({
    ...later,
    installProfile: profileAt(2),
  });
  vi.unstubAllGlobals();
});

// After a sign-out the workspace takes nothing until the namespace opens
// again, as the reload that follows a sign-out does.
async function signOutAndReopen(workspace: Workspace) {
  await workspace.signOutLocal();
  await workspace.initialize(workspace.namespace, false);
}

it.each([
  ["the session ends", (workspace: Workspace) => workspace.receive(null)],
  ["the user signs out and the namespace reopens", signOutAndReopen],
])("drops the profile with the snapshot when %s", async (ending, end) => {
  const namespace = `profile-dropped-test:${ending}`;
  const workspace = await openWorkspace(namespace);
  await workspace.getState().receive(serverSnapshot());
  await workspace.getState().receiveProfile(profileAt(1));
  await end(workspace.getState());
  expect(workspace.getState().snapshot).toBeNull();
  expect(await readSnapshot(namespace)).toBeUndefined();
  const next = serverSnapshot(2);
  await workspace.getState().receive(next);
  expect(workspace.getState().snapshot).toEqual(next);
  expect(await readSnapshot(namespace)).toEqual(next);
  vi.unstubAllGlobals();
});

// The legal editor's draft is an administrator's unpublished wording, so
// it must not open for whoever signs in next. Other drafts are keyed by
// user and hold flights in progress, so the session's end keeps them.
it("clears the legal text drafts, and only them, when the session ends", async () => {
  const namespace = "legal-draft-session-end-test";
  const storage: Record<string, string> = {
    [`mr-legal:${namespace}:admin-a:privacyNotice`]: "{}",
    [`mr-legal:${namespace}:privacyNotice`]: "{}",
    [`mr-flight-sessions:${namespace}:pilot:program`]: "[]",
    [`mr-legal:other:admin-a:privacyNotice`]: "{}",
  };
  Object.defineProperty(storage, "removeItem", {
    value: (key: string) => delete storage[key],
  });
  vi.stubGlobal("localStorage", storage);
  const workspace = await openWorkspace(namespace);
  await workspace.getState().receive(serverSnapshot());
  await workspace.getState().receive(null);
  expect(Object.keys(storage).sort()).toEqual([
    `mr-flight-sessions:${namespace}:pilot:program`,
    "mr-legal:other:admin-a:privacyNotice",
  ]);
  vi.unstubAllGlobals();
});

it("clears the cached copy before saying a legal draft could not be removed at the session's end", async () => {
  const namespace = "legal-draft-refused-session-end-test";
  const refused = `mr-legal:${namespace}:admin-a:privacyNotice`;
  const storage: Record<string, string> = { [refused]: "{}" };
  Object.defineProperty(storage, "removeItem", {
    value: (key: string) => {
      if (key === refused)
        throw new DOMException("The operation is insecure.", "SecurityError");
      delete storage[key];
    },
  });
  vi.stubGlobal("localStorage", storage);
  const workspace = await openWorkspace(namespace);
  await workspace.getState().receive(serverSnapshot());
  expect(await readSnapshot(namespace)).toBeDefined();

  await expect(workspace.getState().receive(null)).rejects.toThrow(
    "Browser storage refused to remove 1 form draft(s) from this device.",
  );

  expect(await readSnapshot(namespace)).toBeUndefined();
  expect(workspace.getState()).toMatchObject({ snapshot: null, blocked: true });
  vi.unstubAllGlobals();
});

it.each([
  ["the session's end", (workspace: Workspace) => workspace.receive(null)],
  ["a sign-out", (workspace: Workspace) => workspace.signOutLocal()],
])(
  "keeps the device clear when a profile arrives while %s is clearing it",
  async (ending, end) => {
    const namespace = `profile-while-clearing-test:${ending}`;
    const workspace = await openWorkspace(namespace);
    await workspace.getState().receive(serverSnapshot());
    const clearing = end(workspace.getState());
    const late = workspace.getState().receiveProfile(profileAt(1));
    await Promise.all([clearing, late]);
    expect(workspace.getState()).toMatchObject({
      snapshot: null,
      blocked: true,
    });
    expect(await readSnapshot(namespace)).toBeUndefined();
    vi.unstubAllGlobals();
  },
);

it("writes nothing back that the server sends once a sign-out has begun", async () => {
  const namespace = "sign-out-latch-test";
  const workspace = await openWorkspace(namespace);
  await workspace.getState().receive(serverSnapshot());
  const leaving = workspace.getState().signOutLocal();
  const during = workspace.getState().receive(serverSnapshot(2));
  await Promise.all([leaving, during]);
  await workspace.getState().receive(serverSnapshot(3));
  await workspace.getState().receiveProfile(profileAt(1));
  expect(workspace.getState()).toMatchObject({ snapshot: null, blocked: true });
  expect(await readSnapshot(namespace)).toBeUndefined();
  // The profile was not kept for whoever signs in after the reload.
  await workspace.getState().initialize(namespace, false);
  const next = serverSnapshot(4);
  await workspace.getState().receive(next);
  expect(workspace.getState().snapshot).toEqual(next);
  vi.unstubAllGlobals();
});

it("takes a profile that arrives while the device copy is still being read over the copy's own", async () => {
  const namespace = "profile-during-open-test";
  await saveSnapshot(namespace, {
    ...serverSnapshot(),
    installProfile: profileAt(1),
  });
  vi.stubGlobal("navigator", { onLine: true });
  const { useWorkspace } = await import("./store");
  const opening = useWorkspace.getState().initialize(namespace, false);
  await useWorkspace.getState().receiveProfile(profileAt(2));
  await opening;
  const snapshot = serverSnapshot(2);
  await useWorkspace.getState().receive(snapshot);
  const kept = { ...snapshot, installProfile: profileAt(2) };
  expect(useWorkspace.getState().snapshot).toEqual(kept);
  expect(await readSnapshot(namespace)).toEqual(kept);
  vi.unstubAllGlobals();
});

it("keeps a profile with the newer snapshot when an older one finishes first", async () => {
  const namespace = "profile-after-replaced-test";
  const workspace = await openWorkspace(namespace);
  await workspace.getState().receive(serverSnapshot());
  const releases = await holdSnapshotWrites();
  const [a, b] = [serverSnapshot(2), serverSnapshot(3)];
  const first = workspace.getState().receive(a);
  await vi.waitFor(() => expect(releases).toHaveLength(1));
  const second = workspace.getState().receive(b);
  await vi.waitFor(() => expect(releases).toHaveLength(2));
  releases[0]();
  await first;
  const patched = workspace.getState().receiveProfile(profileAt(1));
  await vi.waitFor(() => expect(releases).toHaveLength(3));
  releases[1]();
  releases[2]();
  await Promise.all([second, patched]);
  const kept = { ...b, installProfile: profileAt(1) };
  expect(workspace.getState().snapshot).toEqual(kept);
  expect(await readSnapshot(namespace)).toEqual(kept);
  vi.unstubAllGlobals();
});

it("patches the snapshot shown after a newer one could not be cached", async () => {
  const namespace = "profile-after-failed-write-test";
  const workspace = await openWorkspace(namespace);
  const shown = serverSnapshot();
  await workspace.getState().receive(shown);
  const device = await import("./local");
  const failing = vi
    .spyOn(device, "saveSnapshot")
    .mockRejectedValueOnce(new Error("Quota exceeded"));
  onTestFinished(() => failing.mockRestore());
  await expect(workspace.getState().receive(serverSnapshot(2))).rejects.toThrow(
    "Quota exceeded",
  );
  await workspace.getState().receiveProfile(profileAt(1));
  const kept = { ...shown, installProfile: profileAt(1) };
  expect(workspace.getState().snapshot).toEqual(kept);
  expect(await readSnapshot(namespace)).toEqual(kept);
  vi.unstubAllGlobals();
});

it("still takes a profile after the session's end could not clear the device", async () => {
  const namespace = "profile-after-failed-clear-test";
  const workspace = await openWorkspace(namespace);
  const shown = serverSnapshot();
  await workspace.getState().receive(shown);
  const device = await import("./local");
  const failing = vi
    .spyOn(device, "clearSnapshot")
    .mockRejectedValueOnce(new Error("Storage failed"));
  onTestFinished(() => failing.mockRestore());
  await expect(workspace.getState().receive(null)).rejects.toThrow(
    "Storage failed",
  );
  await workspace.getState().receiveProfile(profileAt(1));
  expect(workspace.getState().snapshot).toEqual({
    ...shown,
    installProfile: profileAt(1),
  });
  vi.unstubAllGlobals();
});

it("forgets the profile when another namespace opens", async () => {
  const workspace = await openWorkspace("profile-install-a");
  await workspace.getState().receiveProfile(profileAt(1));
  await workspace.getState().initialize("profile-install-b", false);
  const snapshot = serverSnapshot();
  await workspace.getState().receive(snapshot);
  expect(workspace.getState().snapshot).toEqual(snapshot);
  vi.unstubAllGlobals();
});

it("shows nothing that was still arriving once another namespace opens", async () => {
  const workspace = await openWorkspace("arriving-install-a");
  const release = await holdFavoritesRead();
  const arriving = workspace.getState().receive(serverSnapshot());
  await workspace.getState().initialize("arriving-install-b", false);
  release();
  await arriving;
  expect(workspace.getState().snapshot).toBeNull();
  vi.unstubAllGlobals();
});

it.each([
  [
    "a snapshot",
    (workspace: Workspace) => workspace.receive(serverSnapshot(2)),
  ],
  [
    "a profile",
    (workspace: Workspace) => workspace.receiveProfile(profileAt(1)),
  ],
])(
  "writes nothing back that %s was still bringing when the user signed out",
  async (what, bring) => {
    const namespace = `sign-out-arriving-test:${what}`;
    const workspace = await openWorkspace(namespace);
    await workspace.getState().receive(serverSnapshot());
    const release = await holdFavoritesRead();
    const arriving = bring(workspace.getState());
    await workspace.getState().signOutLocal();
    release();
    await arriving;
    // Nor does a profile that arrives once the device is clear.
    await workspace.getState().receiveProfile(profileAt(2));
    expect(workspace.getState()).toMatchObject({
      snapshot: null,
      blocked: true,
    });
    expect(await readSnapshot(namespace)).toBeUndefined();
    vi.unstubAllGlobals();
  },
);

it.each([
  ["no profile", {}],
  ["a profile that lacks its fields", { installProfile: {} }],
  ["a damaged profile", { installProfile: JSON.parse('{"flightTypes":"x"}') }],
])(
  "opens a cached snapshot with %s offline and queues a flight",
  async (kind, cached) => {
    const namespace = `older-release-test:${kind}`;
    await saveSnapshot(namespace, {
      ...serverSnapshot(),
      programScopeVersion: 1,
      ...cached,
    });
    const workspace = await openWorkspace(namespace, false);
    const snapshot = workspace.getState().snapshot!;
    expect(flightTypesOf(snapshot)).toEqual(DEFAULT_FLIGHT_TYPES);
    const a = snapshot.aircraft[0];
    const flight = demoFlight(a.uuid, 1, a.currentHobbs + 3600, a.version);
    await workspace.getState().enqueue(flight);
    expect((await readQueue(namespace)).map((q) => q.operation.uuid)).toEqual([
      flight.uuid,
    ]);
    vi.unstubAllGlobals();
  },
);

it("syncs the outbox oldest first when a profile arrives, and leaves what may not sync", async () => {
  const namespace = "profile-outbox-test";
  const [refused, elsewhere, older, newer] = [
    discrepancy("demo-program"),
    discrepancy("another-program"),
    discrepancy("demo-program"),
    discrepancy("demo-program"),
  ];
  const queued = [
    { operation: newer, queuedAt: 4 },
    { operation: refused, queuedAt: 1, error: "Rejected" },
    { operation: older, queuedAt: 3 },
    { operation: elsewhere, queuedAt: 2 },
  ];
  for (const entry of queued) await persistOperation(namespace, entry);
  await savePendingPhoto(namespace, waitingPhoto("own", refused.authorId));
  const submit = vi.fn().mockResolvedValue({ status: "accepted" });
  const workspace = await openWorkspace(namespace);
  await workspace.getState().receive(serverSnapshot());
  workspace.setState({
    connected: true,
    backend: { submit } as unknown as Backend,
  });
  await workspace.getState().receiveProfile(profileAt(1));
  await vi.waitFor(() => expect(workspace.getState().queue).toHaveLength(2));
  expect(submit.mock.calls).toEqual([[older], [newer]]);
  const left = [
    { operation: refused, queuedAt: 1, error: "Rejected", namespace },
    { operation: elsewhere, queuedAt: 2, namespace },
  ];
  expect(workspace.getState().queue).toEqual(left);
  expect(await readQueue(namespace)).toEqual(left);
  expect((await readPendingPhotos(namespace)).map((p) => p.key)).toEqual([
    "f1:own",
  ]);
  vi.unstubAllGlobals();
});

// Keep last: replaces the device cache module for a fresh store.
it("reports device storage that cannot be read", async () => {
  vi.resetModules();
  const unavailable = () => Promise.reject(new Error("blocked"));
  vi.doMock("./local", () => ({
    readSnapshot: unavailable,
    readQueue: unavailable,
    readPendingPhotos: unavailable,
  }));
  vi.stubGlobal("navigator", { onLine: true });
  const { useWorkspace } = await import("./store");
  await useWorkspace.getState().initialize("no-storage-test", false);
  expect(useWorkspace.getState()).toMatchObject({
    ready: true,
    error:
      "Persistent storage is unavailable. Enable browser storage before adding offline entries.",
  });
  vi.doUnmock("./local");
  vi.unstubAllGlobals();
});
