/**
 * Responsibility: The demo adapter of Backend: every command runs the shared
 *   domain rules on the full fictional snapshot kept on the device.
 * Layer: Data. Browser only; no Convex server, no React.
 * Dependencies: ./backend, ./store (types), ./local, ./demoAircraftFiles,
 *   ./demoBrandingImages, ./demoFileLinks, ./demoHistory, ./demoSettings,
 *   ./demoTracking,
 *   ./errors, convex/values (ConvexError), and the src/domain modules it
 *   runs.
 */
import type { EmailSettingsStatus } from "../domain/emailSettings";
import {
  groupDeletionPlan,
  deletePermissionGroup,
} from "../domain/groupDeletion";
import { capMonth } from "../domain/assistantCap";
import {
  ASSISTANT_UNAVAILABLE_MESSAGE,
  DEFAULT_ASSISTANT_SETTINGS,
} from "../domain/assistantSettings";
import { MCP_NEEDS_LIVE_ACCOUNT } from "../domain/mcpTokens";
import { PRIVACY_TEMPLATE, TERMS_TEMPLATE } from "../domain/legalTemplates";
import { LEGAL_PUBLISH_NEEDS_SERVER } from "../domain/legalTexts";
import {
  ADD_EXISTING_RESULT,
  DEMO_HAS_NO_PASSWORDS,
  EMAIL_UNAVAILABLE,
  assertAccountAdministrator,
  assertAdministratorRemains,
  assertGroupNameFree,
  assertKeepsOwnAdministration,
  assertKeepsOwnSystemAdministration,
  assertKnownGroups,
  assertAccessGroups,
  assertGrantsRead,
  assertProgramGroups,
  normalizeAccount,
  normalizeGroup,
  normalizeMemberName,
  programGroupIds,
} from "../domain/accountRules";
import {
  AIRCRAFT_PHOTO_TYPES,
  validateAircraftPhoto,
} from "../domain/aircraftPhotos";
import { assertAttachmentRoom, withNewEvidence } from "../domain/attachments";
import { demoAircraftFiles, readDataUrl } from "./demoAircraftFiles";
import { demoBrandingCalls } from "./demoBrandingImages";
import { missingDefaultGroups } from "../domain/defaultPermissionGroups";
import {
  certificationSchema,
  certificationsSchema,
  memberLicense,
  validateCertificationFile,
  LICENSE_COPY_TYPES,
  type Certification,
} from "../domain/certifications";
import {
  approveCertification,
  CERTIFICATE_APPROVERS_ONLY,
  certificatesAwaitingApproval,
  certificationChanges,
  fileCertifications,
  mayApproveCertificates,
} from "../domain/certificateApproval";
import {
  parseAddressSave,
  saveAddress,
  savedAddressNameKey,
  type SavedAddress,
  type StoredAddresses,
} from "../domain/savedAddresses";
import {
  applyRequestCommand,
  generateRecurringRequests,
} from "../domain/partsRequests";
import {
  saveComponentTemplate,
  applyComponentTemplate,
} from "../domain/componentTemplates";
import {
  applyPOCommand,
  poAttachmentRemovable,
} from "../domain/purchaseOrders";
import { applyCostCommand } from "../domain/costs";
import { faaCommandSchema, runFaaCommand } from "../domain/faa";
import { selectProgram } from "../domain/programSelection";
import { applyADCommand } from "../domain/airworthiness";
import { deleteInspectionTemplates } from "../domain/deleteInspectionTemplates";
import { submitOperation } from "../domain/flightSubmission";
import { auditEntry } from "../domain/changeLog";
import { reviewFlight } from "../domain/flightReview";
import {
  applyFlightTypeCommand,
  changesList,
  flightTypeCommandSchema,
  flightTypeListFrom,
  flightTypeListSchema,
  type FlightTypeCommand,
} from "../domain/flightTypes";
import {
  newestVersion,
  nextVersion,
  readPayload,
  settingReason,
} from "../domain/settingVersions";
import {
  gettingStartedPayloadSchema,
  type ServerGettingStartedFacts,
} from "../domain/gettingStarted";
import {
  brandingChangeFor,
  brandingCommandSchema,
  brandingStateSchema,
  changesBranding,
  type BrandingCommand,
} from "../domain/branding";
import { appendDemoSetting, demoInstallProfile } from "./demoSettings";
import {
  organizationChange,
  organizationDone,
  organizationRecordOf,
  organizationInputSchema,
  organizationSchema,
  type Organization,
} from "../domain/organization";
import { saveChecklist } from "../domain/checklists";
import {
  FILE_SIGNATURE_LENGTH,
  inventoryAttachmentAccess,
  matchesFileType,
  validateInventoryFile,
  assertFileContents,
  ATTACHMENT_FILE_TYPES,
  poAttachmentChanges,
  receiptItemUuids,
} from "../domain/inventoryAttachments";
import { releaseStatementsSchema } from "../domain/releaseStatements";
import { logbookPhrasesSchema } from "../domain/logbookWording";
import { saveDiscrepancyParts } from "../domain/requiredParts";
import { importTaskCsv } from "../domain/taskCsv";
import {
  planTimeZoneChange,
  recordsTodayOf,
  type TimeZoneChangeInput,
} from "../domain/recordsSettings";
import { recordsTimeZonePayloadSchema } from "../domain/recordsTimeZone";
import { activateTemplate } from "../domain/activateTemplate";
import { saveInspectionTemplates } from "../domain/inspectionTemplates";
import {
  assertManualMaintainer,
  editManual,
  manualInputSchema,
  renameManual,
  setManualApplicability,
  validateManualFile,
  type Manual,
  type ManualChange,
} from "../domain/manuals";
import {
  applyTaskCardCommand,
  taskWritable,
  evidenceRemovalRefusal,
} from "../domain/taskCards";
import {
  saveWorkOrder,
  validateWorkOrderFile,
  WORK_ORDER_FILE_TYPES,
  isOpenWorkOrder,
} from "../domain/workOrders";
import { saveFlightPlan } from "../domain/flightPlans";
import { transferProgram } from "../domain/programTransfers";
import {
  activeProgram,
  auditVisible,
  managesReceiptCopies,
  programPermission,
  readsAccountWideAudit,
} from "../domain/programs";
import { applyFleet } from "../domain/fleet";
import {
  canPageAuditFilter,
  HISTORY_NOT_FOUND,
  pageAuditEntries,
} from "../domain/auditHistory";
import { assertSummaryPeriod, summarizeAudit } from "../domain/auditSummary";
import {
  applyEngineTrendCommand,
  defaultEngineLimits,
} from "../domain/engineTrends";
import { applyManagement } from "../domain/management";
import { applyExpiringCommand } from "../domain/expiringItems";
import { ConvexError } from "convex/values";
import { Rejection, StaleRecordRejection } from "../domain/rejection";
import type { AuditEntry, Discrepancy, Snapshot } from "../domain/model";
import { can, localDate, readsProgram } from "../domain/model";
import { deferDiscrepancy, resolveDiscrepancy } from "../domain/deferrals";
import * as local from "./local";
import { groupAccessReports } from "../domain/groupAccessReview";
import type { Backend } from "./backend";
import { demoFileLinks } from "./demoFileLinks";
import { demoHistoryCalls, demoWorkspaceView } from "./demoHistory";
import { demoTrackingCalls } from "./demoTracking";
import { errorText } from "./errors";
import type { Workspace } from "./store";
type DemoWorkspace = { getState(): Workspace };
/**
 * The local demo's Backend: every command runs the shared domain rules on the
 * full demo snapshot in IndexedDB, saves it, and hands the workspace its
 * scoped view, as the server's snapshot query would.
 *
 * @param workspace - The demo workspace, read for its namespace and state.
 * @returns The adapter. Its writes run one at a time, need `online`, and
 *   throw the domain's refusals unchanged; outbox entries it refuses throw a
 *   ConvexError, so the Sync center holds them.
 */
export function demoBackend(workspace: DemoWorkspace): Backend {
  // Serialize read-modify-write so concurrent demo commands cannot overwrite
  // each other's changes.
  let tail: Promise<unknown> = Promise.resolve();
  async function readFull() {
    const current = workspace.getState();
    return (
      (await local.readSnapshot(current.namespace + ":all")) ??
      current.snapshot!
    );
  }
  function modify(fn: (s: Snapshot) => void) {
    const run = tail.then(async () => {
      const current = workspace.getState();
      if (!current.online) throw new Error("Reconnect to make this change.");
      const stored = await local.readSnapshot(current.namespace + ":all");
      const s = structuredClone(stored ?? current.snapshot!);
      try {
        fn(s);
      } catch (error) {
        // Another tab saved since this one loaded: show the stored records,
        // as the server's live snapshot would, so the stale-save review
        // compares the draft with what is saved now.
        if (stored && error instanceof StaleRecordRejection)
          await current.receive(demoWorkspaceView(stored));
        throw error;
      }
      s.syncedAt = Date.now();
      await local.saveSnapshot(current.namespace + ":all", s);
      await current.receive(demoWorkspaceView(s));
    });
    tail = run.catch(() => undefined);
    return run;
  }
  // Demo validation failures behave like server rejections: resending the
  // same entry cannot succeed, so the Sync center marks it for attention,
  // with a malformed field's own sentence as the server gives it.
  const rejectPermanently = (fn: (s: Snapshot) => void) => (s: Snapshot) => {
    try {
      fn(s);
    } catch (error) {
      throw new ConvexError(errorText(error, "Entry rejected."));
    }
  };
  function audit(
    s: Snapshot,
    action: string,
    entityUuid: string,
    aircraftUuid?: string,
    reason?: string,
    before?: unknown,
    after?: unknown,
  ) {
    const entry: AuditEntry = {
      uuid: crypto.randomUUID(),
      at: Date.now(),
      actorId: s.user.id,
      action,
      entityUuid,
      aircraftUuid,
      reason,
      before: before === undefined ? undefined : JSON.stringify(before),
      after: after === undefined ? undefined : JSON.stringify(after),
    };
    s.audit.unshift(entry);
  }
  // Files certifications as the server's recordCertifications does: a new
  // or changed one waits for approval; each change is logged.
  function recordCertifications(
    s: Snapshot,
    userId: string,
    submitted: Certification[],
  ) {
    const before = s.members.find((m) => m.id === userId)?.certifications;
    const certifications = fileCertifications(before, submitted);
    storeCertifications(s, userId, certifications);
    for (const change of certificationChanges(before, certifications))
      audit(
        s,
        change.action,
        userId,
        undefined,
        undefined,
        change.before,
        change.after,
      );
  }
  function storeCertifications(
    s: Snapshot,
    userId: string,
    certifications: Certification[],
  ) {
    const fields = { certifications, ...memberLicense({ certifications }) };
    s.members = s.members.map((m) =>
      m.id === userId ? { ...m, ...fields } : m,
    );
    if (s.user.id === userId) s.user = { ...s.user, ...fields };
  }
  // The server's approve mutation, on the demo's records.
  function approveDemoCertificate(
    s: Snapshot,
    userId: string,
    reviewed: Certification,
  ) {
    const holder = s.members.find((m) => m.id === userId);
    if (!holder) throw new Error("User not found.");
    if (!mayApproveCertificates(s, holder))
      throw new Rejection(CERTIFICATE_APPROVERS_ONLY);
    const before = holder.certifications ?? [];
    const certifications = approveCertification(before, reviewed);
    storeCertifications(s, userId, certifications);
    const ofKind = (list: Certification[]) =>
      list.find((c) => c.kind === reviewed.kind);
    audit(
      s,
      "user.certification_approved",
      userId,
      undefined,
      undefined,
      ofKind(before),
      ofKind(certifications),
    );
  }
  // Rows about a program's groups, memberships and addresses name the
  // program, as the server's do: the history filter reads that tag.
  function auditProgramRow(
    s: Snapshot,
    action: string,
    entityUuid: string,
    programUuid: string | undefined,
    values: { before?: unknown; after?: unknown } = {},
  ) {
    s.audit.unshift(
      auditEntry(s, { action, entityUuid, programUuid, ...values }),
    );
  }
  // Writes a checked manual change and its change-log row, as the server does.
  function saveManualChange<T>(
    s: Snapshot,
    action: string,
    manual: Manual,
    change: ManualChange<T>,
  ) {
    audit(
      s,
      action,
      manual.uuid,
      manual.aircraftUuid,
      undefined,
      change.before,
      change.after,
    );
    Object.assign(manual, change.patch);
  }
  return {
    importTaskCsv: (input) =>
      modify((s) => {
        importTaskCsv(s, input, demoToday(s));
      }),
    deleteInspectionTemplates: (input) =>
      modify((s) => {
        deleteInspectionTemplates(s, input);
      }),
    activateTemplate: (input) =>
      modify((s) => {
        activateTemplate(s, input, demoToday(s));
      }),
    saveInspectionTemplates: (records) =>
      modify((s) => {
        saveInspectionTemplates(s, records);
      }),
    editManual: (uuid, raw) =>
      modify((s) => {
        const m = maintainedManual(s, uuid);
        saveManualChange(s, "manual.edit", m, editManual(s, m, raw));
      }),
    saveComponentTemplate: (input) =>
      modify((s) => {
        saveComponentTemplate(s, input);
      }),
    applyComponentTemplate: (input) =>
      modify((s) => {
        applyComponentTemplate(s, input);
      }),
    renameManual: (uuid, raw) =>
      modify((s) => {
        const m = maintainedManual(s, uuid);
        saveManualChange(s, "manual.rename", m, renameManual(s, m, raw));
      }),
    setManualApplicability: (uuid, raw) =>
      modify((s) => {
        const m = maintainedManual(s, uuid);
        const change = setManualApplicability(s, m, raw);
        saveManualChange(s, "manual.applicability", m, change);
      }),
    uploadManual: async (raw, file) => {
      const input = manualInputSchema.parse(raw);
      validateManualFile(file);
      if (file.size !== input.size) throw new Error("File size changed.");
      const head = await file.slice(0, FILE_SIGNATURE_LENGTH).arrayBuffer();
      if (!matchesFileType("application/pdf", head))
        throw new Error("Uploaded file is not a PDF.");
      const uuid = crypto.randomUUID();
      const current = workspace.getState();
      if (
        !current.snapshot ||
        !can(current.snapshot, input.aircraftUuid, "maintenance")
      )
        throw new Error("Maintenance access is required.");
      await local.saveManualBlob(current.namespace, uuid, file);
      await modify((s) => {
        if (!can(s, input.aircraftUuid, "maintenance"))
          throw new Error("Maintenance access is required.");
        s.manuals = [
          ...(s.manuals ?? []),
          { ...input, uuid, uploadedAt: Date.now(), uploadedBy: s.user.id },
        ];
        audit(
          s,
          "manual.upload",
          uuid,
          input.aircraftUuid,
          undefined,
          undefined,
          input,
        );
      });
    },
    openManual: async (uuid) => {
      const current = workspace.getState();
      const m = current.snapshot?.manuals?.find((m) => m.uuid === uuid);
      if (
        !m ||
        !current.snapshot ||
        !can(current.snapshot, m.aircraftUuid, "read")
      )
        throw new Error("Manual is not available.");
      const file = await local.readManualBlob(current.namespace, uuid);
      if (!file) throw new Error("Manual file is unavailable in this browser.");
      return URL.createObjectURL(file);
    },
    taskCard: (command) =>
      modify((s) => {
        const now = Date.now();
        applyTaskCardCommand(s, command, now, { today: demoToday(s, now) });
      }),
    attachTaskEvidence: async (taskCardUuid, category, file) => {
      validateWorkOrderFile(file.name, file.type, file.size);
      assertFileContents(
        file.type,
        await file.arrayBuffer(),
        WORK_ORDER_FILE_TYPES,
      );
      const url = await readDataUrl(file);
      await modify((s) => {
        const t = s.taskCards?.find((t) => t.uuid === taskCardUuid);
        if (!t || !taskWritable(s, t))
          throw new Error(
            "Maintenance access to this aircraft and an unarchived job card are required.",
          );
        assertRoomAmong(s.taskEvidence, (f) => f.taskCardUuid === t.uuid);
        const now = Date.now();
        s.taskEvidence = [
          ...(s.taskEvidence ?? []),
          {
            uuid: crypto.randomUUID(),
            taskCardUuid,
            category,
            name: file.name,
            size: file.size,
            uploadedAt: now,
            url,
          },
        ];
        const next = withNewEvidence(t, now);
        s.taskCards = s.taskCards!.map((card) => (card === t ? next : card));
        audit(s, "taskCard.evidence", t.uuid, t.aircraftUuid, undefined, t, {
          ...next,
          evidenceName: file.name,
          category,
        });
      });
    },
    removeTaskEvidence: (id) =>
      modify((s) => {
        const file = s.taskEvidence?.find((f) => f.uuid === id);
        const t = s.taskCards?.find((t) => t.uuid === file?.taskCardUuid);
        if (!file || !t) throw new Error("Evidence not found.");
        const refusal = evidenceRemovalRefusal(s, t);
        if (refusal) throw new Error(refusal);
        s.taskEvidence = s.taskEvidence!.filter((f) => f.uuid !== id);
        audit(
          s,
          "taskCard.evidence_removed",
          t.uuid,
          t.aircraftUuid,
          undefined,
          { name: file.name, category: file.category },
        );
      }),
    removeInventoryFile: (id) =>
      modify((s) => {
        const file = s.inventoryAttachments?.find((f) => f.uuid === id);
        if (!file) throw new Error("Attachment not found.");
        inventoryAttachmentAccess(s, file.stockUuid);
        // A receipt's document copied onto a lot is the order's file.
        if (file.receiptCopy && !managesReceiptCopies(s))
          throw new Error("Attachment not found.");
        s.inventoryAttachments = s.inventoryAttachments!.filter(
          (f) => f.uuid !== id,
        );
        audit(
          s,
          "inventory.attachment_removed",
          file.stockUuid,
          undefined,
          "Inventory attachment removed",
          { name: file.name, size: file.size },
        );
      }),
    removeWorkOrderFile: (id) =>
      modify((s) => {
        const file = s.workOrderAttachments?.find((f) => f.uuid === id);
        const w = s.workOrders?.find((w) => w.uuid === file?.workOrderUuid);
        if (!file || !w) throw new Error("Attachment not found.");
        if (!can(s, w.aircraftUuid, "maintenance") || !isOpenWorkOrder(w))
          throw new Error(
            "An open work order and maintenance access are required.",
          );
        s.workOrderAttachments = s.workOrderAttachments!.filter(
          (f) => f.uuid !== id,
        );
        audit(
          s,
          "workOrder.attachment_removed",
          w.uuid,
          w.aircraftUuid,
          undefined,
          { name: file.name },
        );
      }),
    removePOFile: (id) =>
      modify((s) => {
        const file = s.purchaseOrderFiles?.find((f) => f.uuid === id);
        const po = s.purchaseOrders?.find((p) => p.uuid === file?.poUuid);
        if (
          !file ||
          !po ||
          !programPermission(s, "admin") ||
          po.programUuid !== activeProgram(s)
        )
          throw Error("PO access denied.");
        if (!poAttachmentRemovable(po))
          throw Error(
            "Attachments can be deleted only while the PO is a draft.",
          );
        s.purchaseOrderFiles = s.purchaseOrderFiles!.filter(
          (f) => f.uuid !== id,
        );
        audit(
          s,
          "purchaseOrder.attachment_removed",
          po.uuid,
          undefined,
          undefined,
          { name: file.name, size: file.size },
        );
      }),
    resumeWorkOrderTemplates: async () => {},
    workOrder: (command) =>
      modify((s) => {
        const before = s.workOrders?.find((w) => w.uuid === command.uuid);
        const now = Date.now();
        const after = saveWorkOrder(s, command, now, {
          today: demoToday(s, now),
        });
        generateRecurringRequests(s, after);
        s.audit.unshift(
          auditEntry(s, {
            action: "workOrder." + command.action,
            entityUuid: after.uuid,
            aircraftUuid: after.aircraftUuid,
            reason:
              command.action === "revise" ||
              command.action === "correctComponent"
                ? command.reason
                : undefined,
            before,
            after,
          }),
        );
      }),
    attachInventoryFile: async (stockUuid, file) => {
      validateInventoryFile(file.name, file.type, file.size);
      assertFileContents(
        file.type,
        await file.arrayBuffer(),
        ATTACHMENT_FILE_TYPES,
      );
      const url = await readDataUrl(file);
      await modify((s) => {
        inventoryAttachmentAccess(s, stockUuid);
        assertRoomAmong(
          s.inventoryAttachments,
          (f) => f.stockUuid === stockUuid,
        );
        s.inventoryAttachments = [
          ...(s.inventoryAttachments ?? []),
          {
            uuid: crypto.randomUUID(),
            stockUuid,
            name: file.name,
            type: file.type,
            size: file.size,
            uploadedAt: Date.now(),
            url,
          },
        ];
        audit(
          s,
          "inventory.attachment",
          stockUuid,
          undefined,
          "Inventory attachment uploaded",
          undefined,
          { name: file.name, size: file.size },
        );
      });
    },
    attachWorkOrderFile: async (workOrderUuid, file) => {
      validateWorkOrderFile(file.name, file.type, file.size);
      assertFileContents(
        file.type,
        await file.arrayBuffer(),
        WORK_ORDER_FILE_TYPES,
      );
      const url = await readDataUrl(file);
      await modify((s) => {
        const w = s.workOrders?.find((w) => w.uuid === workOrderUuid);
        if (!w || !can(s, w.aircraftUuid, "maintenance") || !isOpenWorkOrder(w))
          throw new Error(
            "An open work order and maintenance access are required.",
          );
        assertRoomAmong(
          s.workOrderAttachments,
          (f) => f.workOrderUuid === w.uuid,
        );
        s.workOrderAttachments = [
          ...(s.workOrderAttachments ?? []),
          {
            uuid: crypto.randomUUID(),
            workOrderUuid,
            name: file.name,
            size: file.size,
            uploadedAt: Date.now(),
            url,
          },
        ];
        audit(
          s,
          "workOrder.attachment",
          w.uuid,
          w.aircraftUuid,
          undefined,
          undefined,
          { name: file.name },
        );
      });
    },
    searchFAA: async () => {
      throw Error(
        "Live FAA searches require the connected app. Demo mode cannot search FAA.",
      );
    },
    updateFaaKey: async () => {
      throw Error(
        "Key updates require the connected backend. Demo mode never stores API keys.",
      );
    },
    faaCommand: (command) =>
      modify((s) => {
        const cmd = faaCommandSchema.parse(command);
        const { monitor, entry } = runFaaCommand(s, cmd, Date.now());
        if (cmd.kind === "check")
          throw Error(
            "Live FAA checks require a connected backend; demo mode cannot check the FAA.",
          );
        s.faaMonitors = [
          ...(s.faaMonitors ?? []).filter(
            (x) => x.aircraftUuid !== monitor.aircraftUuid,
          ),
          monitor,
        ];
        s.audit.unshift(entry);
      }),
    saveAD: (command) =>
      modify((s) => {
        applyADCommand(s, command);
      }),
    partsRequest: (command) =>
      modify((s) => {
        applyRequestCommand(s, command);
      }),
    engineTrends: async (aircraftUuid) => {
      const s = workspace.getState().snapshot!;
      if (!can(s, aircraftUuid, "read"))
        throw Error("Aircraft read permission required.");
      return engineTrendData(s, aircraftUuid);
    },
    engineTrend: (aircraftUuid, command) =>
      modify((s) => {
        if (!can(s, aircraftUuid, "maintenance"))
          throw Error("Aircraft maintenance permission required.");
        const data = engineTrendData(s, aircraftUuid);
        const result = applyEngineTrendCommand(data, command, {
          aircraftUuid,
          actorId: s.user.id,
          now: Date.now(),
        });
        s.engineTrends = [
          ...(s.engineTrends ?? []).filter(
            (t) => t.aircraftUuid !== aircraftUuid,
          ),
          ...result.trends,
        ];
        if (command.action === "limits")
          s.engineTrendLimits = [
            ...(s.engineTrendLimits ?? []).filter(
              (l) => l.aircraftUuid !== aircraftUuid,
            ),
            { ...result.limits, aircraftUuid },
          ];
        audit(
          s,
          ENGINE_TREND_ACTIONS[command.action],
          command.action === "limits" ? aircraftUuid : command.uuid,
          aircraftUuid,
        );
      }),
    addressChoices: async (programUuid) => {
      const s = workspace.getState().snapshot!;
      if (s.activeProgramUuid !== programUuid)
        throw Error("Flight Program changed.");
      return {
        entries: (s.savedAddresses ?? []).filter(
          (a) => a.programUuid === programUuid,
        ),
        locations: (s.management ?? [])
          .filter((r) => r.kind === "location" && r.programUuid === programUuid)
          .map((r) => {
            if (r.kind !== "location") throw Error("Invalid location");
            return {
              uuid: r.uuid,
              name: r.name,
              address: r.addressDetails,
              legacy: r.address,
            };
          }),
      };
    },
    saveAddress: async (programUuid, input) => {
      let saved!: SavedAddress;
      await modify((s) => {
        if (
          s.user.activeProgramUuid !== programUuid &&
          s.activeProgramUuid !== programUuid
        )
          throw Error("Flight Program changed.");
        const parsed = parseAddressSave(s, programUuid, input);
        const stored = storedAddresses(s, programUuid, parsed);
        saved = saveAddress(programUuid, parsed, stored);
        s.savedAddresses = [
          ...(s.savedAddresses ?? []).filter((a) => a.uuid !== saved.uuid),
          saved,
        ];
        auditProgramRow(s, "address.saved", saved.uuid, programUuid, {
          before: stored.previous ?? undefined,
          after: saved,
        });
      });
      return saved;
    },
    spruceStatus: async () => ({ configured: false, version: 0 }),
    spruceLink: async () => {
      throw Error("Connect to the live app to link Aircraft Spruce.");
    },
    spruceDisconnect: async () => {
      throw Error("Connect to the live app.");
    },
    spruceRefresh: async () => {
      throw Error("Connect to the live app.");
    },
    spruceSearch: async () => {
      throw Error("Connect to the live app.");
    },
    spruceOrders: async () => null,
    spruceSync: async () => {
      throw Error("Connect to the live app.");
    },
    addressSettings: async () => ({ configured: false, version: 0 }),
    // Off-site backups run only on the production deployment.
    latestOffsiteCopy: async () => null,
    setAddressKey: async () => {
      throw Error("Connect to the live app to configure address verification.");
    },
    lookupAddress: async () => {
      throw Error(
        "External address lookups are available in the connected app, not demo mode.",
      );
    },
    poFiles: async (poUuid) =>
      (workspace.getState().snapshot?.purchaseOrderFiles ?? []).filter(
        (f) => f.poUuid === poUuid,
      ),
    attachPOFile: async (poUuid, receiptUuid, file) => {
      validateInventoryFile(file.name, file.type, file.size);
      assertFileContents(
        file.type,
        await file.arrayBuffer(),
        ATTACHMENT_FILE_TYPES,
      );
      const url = await readDataUrl(file);
      await modify((s) => {
        if (!programPermission(s, "admin"))
          throw Error("Inventory administrator access required.");
        const po = s.purchaseOrders?.find((p) => p.uuid === poUuid);
        if (!po || po.programUuid !== activeProgram(s))
          throw Error("PO not found.");
        const receipt = po.receipts.find((r) => r.uuid === receiptUuid);
        if (receiptUuid && !receipt) throw Error("Receipt not found.");
        assertRoomAmong(s.purchaseOrderFiles, (f) => f.poUuid === po.uuid);
        const f = {
          uuid: crypto.randomUUID(),
          poUuid,
          receiptUuid,
          name: file.name,
          type: file.type,
          size: file.size,
          url,
          uploadedAt: Date.now(),
        };
        s.purchaseOrderFiles = [...(s.purchaseOrderFiles ?? []), f];
        for (const stockUuid of receiptItemUuids(receipt))
          s.inventoryAttachments = [
            ...(s.inventoryAttachments ?? []),
            { ...f, uuid: crypto.randomUUID(), stockUuid, receiptCopy: true },
          ];
        for (const change of poAttachmentChanges(po, receipt, file))
          s.audit.unshift(auditEntry(s, change));
      });
    },
    purchaseOrder: (command) =>
      modify((s) => {
        applyPOCommand(s, command);
      }),
    costs: (command) =>
      modify((s) => {
        applyCostCommand(s, command);
      }),
    saveChecklist: (command) =>
      modify((s) => {
        saveChecklist(s, command);
      }),
    savePlan: (command) =>
      modify((s) => {
        saveFlightPlan(s, command);
      }),
    transferProgram: (input) => modify((s) => transferProgram(s, input)),
    selectProgram: (programUuid) =>
      modify((s) => {
        s.audit.unshift(selectProgram(s, programUuid));
      }),
    fleet: (command) =>
      modify((s) => {
        if (s.audit.some((a) => a.uuid === command.requestUuid)) return;
        const creating =
          command.action === "program.save" &&
          !s.programs?.some((p) => p.uuid === command.program.uuid);
        const result = applyFleet(s, command);
        if (creating && result.program) {
          for (const group of missingDefaultGroups(
            s.groups.filter((g) => g.programUuid === result.program!.uuid),
          )) {
            const next = {
              ...structuredClone(group),
              id: crypto.randomUUID(),
              programUuid: result.program.uuid,
            };
            s.groups.push(next);
            audit(
              s,
              "group.saved",
              next.id,
              undefined,
              undefined,
              undefined,
              next,
            );
          }
        }
      }),
    manage: (command) =>
      modify((s) => {
        if (s.audit.some((a) => a.uuid === command.requestUuid)) return;
        applyManagement(s, command);
      }),
    async submit(op) {
      let status = "accepted";
      await modify(
        rejectPermanently((s) => {
          const aircraftUuid =
            op.kind === "flight" ? op.input.aircraftUuid : op.aircraftUuid;
          if (
            op.programUuid !== activeProgram(s) ||
            !can(
              s,
              aircraftUuid,
              op.kind === "flight" ? "flight" : "discrepancy",
            )
          )
            throw new Error("Flight Program access denied.");
          const result = submitOperation(withDemoFlightTypes(s), op, {
            now: Date.now(),
            today: localDate(),
          });
          status = result.status;
          if (!result.changes) return;
          const { stock, flight, aircraft, discrepancy } = result.changes;
          for (const change of stock)
            s.management = s.management?.map((r) =>
              r.uuid === change.before.uuid ? change.after : r,
            );
          if (flight) s.flights.push(flight);
          if (aircraft)
            s.aircraft = s.aircraft.map((a) =>
              a.uuid === aircraft.uuid ? aircraft : a,
            );
          if (discrepancy) s.discrepancies.push(discrepancy);
          for (const e of result.changes.audit) s.audit.unshift(e);
        }),
      );
      return { status };
    },
    saveDiscrepancyParts: (uuid, version, parts) =>
      modify((s) => {
        saveDiscrepancyParts(s, uuid, version, parts);
      }),
    deferDiscrepancy: (command) =>
      modify((s) => replaceReport(s, deferDiscrepancy(s, command))),
    resolve: (uuid, resolution) =>
      modify((s) => replaceReport(s, resolveDiscrepancy(s, uuid, resolution))),
    review: (uuid, decision, reason, input) =>
      modify((s) => {
        const changes = reviewFlight(withDemoFlightTypes(s), {
          uuid,
          decision,
          reason,
          input,
        });
        s.aircraft = s.aircraft.map((a) =>
          a.uuid === changes.aircraft.uuid ? changes.aircraft : a,
        );
        s.flights = s.flights.map((f) =>
          f.uuid === uuid
            ? { ...f, ...changes.reviewed }
            : (changes.flights.find((r) => r.uuid === f.uuid) ?? f),
        );
        for (const e of changes.audit) s.audit.unshift(e);
      }),
    updateProgramAccess: (userId, programUuid, groupIds, remove) =>
      modify((s) => {
        if (
          activeProgram(s) !== programUuid ||
          !programPermission(s, "admin", programUuid)
        )
          throw Error("Flight Program administrator required.");
        assertProgramGroups(s.groups, programUuid, groupIds);
        const user = s.members.find((m) => m.id === userId);
        const local = (id: string) =>
          s.groups.some((g) => g.id === id && g.programUuid === programUuid);
        if (!user || !user.groupIds.some(local))
          throw Error("User is not a member of this Flight Program.");
        const chosen = remove ? [] : [...new Set(groupIds)];
        if (!remove) assertAccessGroups(s.groups, chosen);
        const next = [...user.groupIds.filter((id) => !local(id)), ...chosen];
        if (user.id === s.user.id) {
          const after = { ...s.user, groupIds: next };
          assertKeepsOwnAdministration(programUuid, s, { ...s, user: after });
          s.user = after;
        }
        user.groupIds = next;
        auditProgramRow(s, "user.program_access_changed", user.id, programUuid);
      }),
    addExistingProgramUser: async (email, programUuid, groupIds) => {
      await modify((s) => {
        if (
          activeProgram(s) !== programUuid ||
          !programPermission(s, "admin", programUuid)
        )
          throw Error("Flight Program administrator required.");
        assertProgramGroups(s.groups, programUuid, groupIds);
        assertGrantsRead(s.groups, groupIds);
        const user = s.members.find(
          (m) =>
            m.active && m.email.toLowerCase() === email.trim().toLowerCase(),
        );
        // Same answer whether or not the account exists, as on the server.
        if (!user) return;
        user.groupIds = [...new Set([...user.groupIds, ...groupIds])];
        if (user.id === s.user.id)
          s.user = { ...s.user, groupIds: user.groupIds };
        auditProgramRow(s, "user.program_access_added", user.id, programUuid);
      });
      return ADD_EXISTING_RESULT;
    },
    createProgramUser: async (
      email,
      name,
      password,
      programUuid,
      requestedGroups,
    ) => {
      const id = crypto.randomUUID();
      const { passwordProblem } = await import("../domain/passwordRules");
      await modify((s) => {
        if (
          activeProgram(s) !== programUuid ||
          !programPermission(s, "admin", programUuid)
        )
          throw Error("Flight Program administrator permission required.");
        assertProgramGroups(s.groups, programUuid, requestedGroups);
        const account = normalizeAccount(email, name);
        const problem = passwordProblem(password, account.email);
        if (problem) throw Error(problem);
        if (s.members.some((m) => m.email.toLowerCase() === account.email))
          throw Error(EMAIL_UNAVAILABLE);
        const groupIds = programGroupIds(
          s.groups,
          programUuid,
          requestedGroups,
        );
        s.members.push({
          id,
          ...account,
          active: true,
          isAdmin: false,
          activeProgramUuid: programUuid,
          groupIds,
        });
        auditProgramRow(s, "user.created", id, programUuid);
      });
      return id;
    },
    uploadAircraftPhoto: async (aircraftUuid, file) => {
      validateAircraftPhoto(file.type, file.size);
      assertFileContents(
        file.type,
        await file.arrayBuffer(),
        AIRCRAFT_PHOTO_TYPES,
      );
      const photoUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(Error("Unable to read photo."));
        reader.readAsDataURL(file);
      });
      await modify((s) => {
        if (!can(s, aircraftUuid, "maintenance"))
          throw Error("Aircraft maintenance permission required.");
        s.aircraft = s.aircraft.map((a) =>
          a.uuid === aircraftUuid ? { ...a, photoUrl, hasPhoto: true } : a,
        );
      });
    },
    removeAircraftPhoto: (aircraftUuid) =>
      modify((s) => {
        if (!can(s, aircraftUuid, "maintenance"))
          throw Error("Aircraft maintenance permission required.");
        s.aircraft = s.aircraft.map((a) =>
          a.uuid === aircraftUuid
            ? { ...a, photoUrl: undefined, hasPhoto: undefined }
            : a,
        );
      }),
    uploadAircraftFile: (aircraftUuid, category, file, link) =>
      demoAircraftFiles.upload(
        modify,
        audit,
        { aircraftUuid, category, ...link },
        file,
      ),
    archiveAircraftFile: (id, reason) =>
      demoAircraftFiles.archive(modify, audit, id, reason),
    fileLinks: async (files) =>
      demoFileLinks(workspace.getState().snapshot!, files, Date.now()),
    createUser: async (rawEmail, rawName, password) => {
      const id = crypto.randomUUID();
      const { passwordProblem } = await import("../domain/passwordRules");
      await modify((s) => {
        assertAccountAdministrator(s.user);
        const { email, name } = normalizeAccount(rawEmail, rawName);
        const problem = passwordProblem(password, email);
        if (problem) throw new Error(problem);
        if (s.members.some((m) => m.email.toLowerCase() === email))
          throw new Error(EMAIL_UNAVAILABLE);
        const user = {
          id,
          name,
          email,
          active: true,
          isAdmin: false,
          groupIds: [],
        };
        s.members.push(user);
        audit(s, "user.created", user.id);
      });
      return id;
    },
    saveReleaseStatements: (statements) =>
      modify((s) => {
        const releaseStatements = releaseStatementsSchema.parse(statements);
        s.user = { ...s.user, releaseStatements };
        s.members = s.members.map((m) =>
          m.id === s.user.id ? { ...m, releaseStatements } : m,
        );
        audit(s, "user.release_statements_updated", s.user.id);
      }),
    saveLogbookPhrases: (phrases) =>
      modify((s) => {
        const logbookPhrases = logbookPhrasesSchema.parse(phrases);
        s.user = { ...s.user, logbookPhrases };
        s.members = s.members.map((m) =>
          m.id === s.user.id ? { ...m, logbookPhrases } : m,
        );
        audit(s, "user.logbook_phrases_updated", s.user.id);
      }),
    saveCertifications: (userId, rows) =>
      modify((s) => {
        if (userId !== s.user.id && !s.user.isAdmin)
          throw Error("Permission denied.");
        recordCertifications(s, userId, certificationsSchema.parse(rows));
      }),
    certificatesAwaitingApproval: async () => {
      const current = workspace.getState();
      const s =
        (await local.readSnapshot(current.namespace + ":all")) ??
        current.snapshot!;
      return certificatesAwaitingApproval(s, s.members);
    },
    approveCertificate: (userId, certificate) =>
      modify((s) =>
        approveDemoCertificate(
          s,
          userId,
          certificationSchema.parse(certificate),
        ),
      ),
    certificationFiles: async (userId) =>
      (workspace.getState().snapshot?.certificationFiles ?? []).filter(
        (f) => f.userId === userId,
      ),
    certificationFileUrl: async (id) =>
      workspace
        .getState()
        .snapshot?.certificationFiles?.find((f) => f.id === id)?.url ?? null,
    uploadCertification: async (userId, kind, file) => {
      validateCertificationFile(file.name, file.type, file.size);
      assertFileContents(
        file.type,
        await file.arrayBuffer(),
        LICENSE_COPY_TYPES,
      );
      const url = await readDataUrl(file);
      await modify((s) => {
        if (userId !== s.user.id && !s.user.isAdmin)
          throw Error("Permission denied.");
        if (
          !s.members
            .find((m) => m.id === userId)
            ?.certifications?.some((c) => c.kind === kind)
        )
          throw Error("Save the certification first.");
        (s.certificationFiles ??= []).push({
          id: crypto.randomUUID(),
          userId,
          kind,
          name: file.name,
          type: file.type,
          size: file.size,
          uploadedAt: Date.now(),
          url,
        });
      });
    },
    deleteCertificationFile: (id) =>
      modify((s) => {
        const file = s.certificationFiles?.find((f) => f.id === id);
        if (!file || (file.userId !== s.user.id && !s.user.isAdmin))
          throw Error("Permission denied.");
        s.certificationFiles = s.certificationFiles?.filter((f) => f.id !== id);
      }),
    flightTypes: ({ command, version }) =>
      modify((s) => {
        if (!s.user.isAdmin) throw Error("Administrator permission required.");
        changeDemoFlightTypes(
          s,
          flightTypeCommandSchema.parse(command),
          version,
        );
      }),
    saveOrganization: async (input) => {
      let saved = { version: input.version };
      await modify((s) => {
        if (!s.user.isAdmin) throw Error("Administrator permission required.");
        saved = saveDemoOrganization(s, input);
      });
      return saved;
    },
    branding: async (input) => {
      let saved = { version: input.version };
      await modify((s) => {
        if (!s.user.isAdmin) throw Error("Administrator permission required.");
        saved = changeDemoBranding(s, input);
      });
      return saved;
    },
    setRecordsTimeZone: async (input) => {
      await modify((s) => {
        if (!s.user.isAdmin) throw Error("Administrator permission required.");
        changeDemoZone(s, input);
      });
      return null;
    },
    organizationRecord: async () => {
      const current = workspace.getState();
      const s =
        (await local.readSnapshot(current.namespace + ":all")) ??
        current.snapshot!;
      if (!s.user.isAdmin) throw Error("Administrator permission required.");
      const row = newestVersion(s.settingVersions ?? {}, "organization");
      const names = Object.fromEntries(s.members.map((m) => [m.id, m.name]));
      return organizationRecordOf(row, names);
    },
    legalText: async (kind) => ({
      version: 0,
      text: kind === "privacyNotice" ? PRIVACY_TEMPLATE : TERMS_TEMPLATE,
      savedAt: 0,
    }),
    legalVersions: async () => [],
    publishLegalText: () =>
      Promise.reject(new Error(LEGAL_PUBLISH_NEEDS_SERVER)),
    emailSettings: async () => DEMO_EMAIL_SETTINGS,
    saveEmailSettings: refuseEmailSettings,
    sendTestEmail: refuseEmailSettings,
    removeEmailSettings: refuseEmailSettings,
    gettingStartedFacts: async () => {
      const current = workspace.getState();
      const s =
        (await local.readSnapshot(current.namespace + ":all")) ??
        current.snapshot!;
      if (!s.user.isAdmin) throw Error("Administrator permission required.");
      return demoGettingStartedFacts(s);
    },
    setGettingStartedHidden: (input) =>
      modify((s) => {
        if (!s.user.isAdmin) throw Error("Administrator permission required.");
        setDemoGettingStartedHidden(s, input);
      }),
    updateUser: (input) =>
      modify((s) => {
        if (!s.user.isAdmin) throw Error("Administrator permission required.");
        const previous = s.members.find((m) => m.id === input.id);
        const user = structuredClone({
          ...previous,
          ...input,
          certifications: previous?.certifications,
          licenseNumber: previous?.licenseNumber,
          certificateType: previous?.certificateType,
        });
        // In the server's order: the last administrator, then their own.
        if (previous) assertAdministratorRemains(previous, user, s.members);
        assertKeepsOwnSystemAdministration(s.user.id, user.id, user);
        assertKnownGroups(s.groups, user.groupIds);
        user.name = normalizeMemberName(input.name);
        s.members = s.members.map((m) => (m.id === user.id ? user : m));
        if (user.id === s.user.id) s.user = user;
        audit(s, "user.permissions_changed", user.id);
        if (input.certifications !== undefined)
          recordCertifications(
            s,
            user.id,
            certificationsSchema.parse(input.certifications),
          );
      }),
    auditPage: async (request) => {
      const current = workspace.getState();
      const s =
        (await local.readSnapshot(current.namespace + ":all")) ??
        current.snapshot!;
      const canSee = auditVisible(s);
      const newest = request.entityUuid
        ? s.audit
            .filter((a) => a.entityUuid === request.entityUuid)
            .reduce<AuditEntry | null>(
              (n, a) => (n && n.at >= a.at ? n : a),
              null,
            )
        : null;
      if (!canPageAuditFilter(canSee, request, newest))
        throw new Error(HISTORY_NOT_FOUND);
      return pageAuditEntries(s.audit.filter(canSee), request);
    },
    ...demoHistoryCalls(readFull),
    ...demoTrackingCalls(modify, readFull),
    // Ask AI sends the question to an outside provider, which the demo never
    // reaches, so a question is never typed into a demo and nothing is kept.
    assistantStatus: async () => ({
      settings: DEFAULT_ASSISTANT_SETTINGS,
      configured: false,
      spentUsd: 0,
      nearCap: false,
      month: capMonth(Date.now()),
    }),
    assistantAvailability: async () => ({ on: false }),
    askAssistant: async () => {
      throw Error(ASSISTANT_UNAVAILABLE_MESSAGE);
    },
    saveAssistantSettings: async () => {
      throw Error("Connect to the live app to set up Ask AI.");
    },
    updateAssistantKey: async () => {
      throw Error("Connect to the live app to set up Ask AI.");
    },
    ...demoMcpCalls(),
    changeMyPassword: () => Promise.reject(new Error(DEMO_HAS_NO_PASSWORDS)),
    ...demoBrandingCalls(modify, readFull),
    // The demo log is small, so the whole period is always covered.
    auditSummary: async (period) => {
      const current = workspace.getState();
      const s =
        (await local.readSnapshot(current.namespace + ":all")) ??
        current.snapshot!;
      if (!programPermission(s, "admin"))
        throw new Error("Flight Program administrator required.");
      assertSummaryPeriod(period);
      const canSee = auditVisible(s);
      return {
        summary: summarizeAudit(s.audit.filter(canSee), period),
        truncated: false,
        accountWide: readsAccountWideAudit(s),
      };
    },
    groupAccessReview: async () => {
      const current = workspace.getState();
      if (!current.snapshot?.user.isAdmin)
        throw new Error("Administrator permission required.");
      return groupAccessReports(
        (await local.readSnapshot(current.namespace + ":all")) ??
          current.snapshot,
      );
    },
    previewGroupDeletion: async (id) => {
      const current = workspace.getState();
      const s =
        (await local.readSnapshot(current.namespace + ":all")) ??
        current.snapshot!;
      return groupDeletionPlan(s, id);
    },
    deleteGroup: (id, expected) =>
      modify((s) => {
        const before = s.groups.find((g) => g.id === id);
        deletePermissionGroup(s, id, expected);
        auditProgramRow(s, "group.deleted", id, before?.programUuid, {
          before,
        });
      }),
    saveGroup: ({ allAircraft, ...group }) =>
      modify((s) => {
        if (
          !s.user.isAdmin &&
          (activeProgram(s) !== group.programUuid ||
            !programPermission(s, "admin"))
        )
          throw Error("Flight Program administrator required.");
        const before = s.groups.find((g) => g.id === group.id);
        const fields = normalizeGroup({ ...group, allAircraft }, before);
        const next = { ...fields, id: group.id ?? crypto.randomUUID() };
        const groups = s.groups.some((g) => g.id === next.id)
          ? s.groups.map((g) => (g.id === next.id ? next : g))
          : [...s.groups, next];
        // In convex/admin.ts's order, so an input that breaks several rules
        // gets the server's message: self-lockout, aircraft, then name.
        assertKeepsOwnAdministration(next.programUuid, s, { ...s, groups });
        if (
          fields.aircraftIds.some(
            (id) =>
              !s.aircraft.some(
                (a) => a.uuid === id && a.programUuid === fields.programUuid,
              ),
          )
        )
          throw Error("Group aircraft must belong to its Flight Program.");
        assertGroupNameFree(s.groups, fields, before);
        s.groups = groups;
        // As convex/admin.ts records it, with the aircraft-access choice.
        auditProgramRow(s, "group.saved", next.id, next.programUuid, {
          before,
          after: allAircraft === undefined ? next : { ...next, allAircraft },
        });
      }),
    resetPassword: async () => {
      throw new Error(DEMO_HAS_NO_PASSWORDS);
    },
    alertReads: async (programUuid) =>
      (await local.readFavorites(demoAlertReadsKey(workspace, programUuid))) ??
      [],
    markAlertsRead: async (programUuid, keys, all) => {
      const key = demoAlertReadsKey(workspace, programUuid);
      const before = all ? [] : ((await local.readFavorites(key)) ?? []);
      await local.saveFavorites(key, [...new Set([...before, ...keys])]);
    },
    forgetAlertReads: async (programUuid, keys) => {
      const key = demoAlertReadsKey(workspace, programUuid);
      const before = (await local.readFavorites(key)) ?? [];
      await local.saveFavorites(
        key,
        before.filter((k) => !keys.includes(k)),
      );
    },
    setUrgentAlertEmails: (urgentAlertEmails) =>
      modify((s) => {
        s.user = { ...s.user, urgentAlertEmails };
        s.members = s.members.map((m) =>
          m.id === s.user.id ? { ...m, urgentAlertEmails } : m,
        );
      }),
    expiringDate: (command) =>
      modify((s) => {
        if (
          command.requestUuid &&
          s.audit.some((a) => a.uuid === command.requestUuid)
        )
          return;
        applyExpiringCommand(s, command);
      }),
    // The demo runs in the browser alone, so no push service can reach it.
    pushPublicKey: async () => "",
    subscribePush: async () => undefined,
    unsubscribePush: async () => undefined,
    pushDeviceHeld: async () => false,
    // The demo shows the alert email switches a deployment with email shows;
    // like everything else in the demo, it sends nothing.
    alertEmailEnabled: async () => true,
    setAlertEmails: (emailAlerts) =>
      modify((s) => {
        s.user = { ...s.user, emailAlerts };
        s.members = s.members.map((m) =>
          m.id === s.user.id ? { ...m, emailAlerts } : m,
        );
      }),
  };
}
// The demo holds no keys, so email sending stays off and cannot be set up.
const DEMO_EMAIL_SETTINGS: EmailSettingsStatus = {
  source: "none",
  fromAddress: null,
  sender: null,
  version: 0,
  lastTest: null,
};

function refuseEmailSettings(): Promise<never> {
  return Promise.reject(
    new Error(
      "Email settings need the connected app. Demo mode never stores API keys.",
    ),
  );
}

function refuseMcp(): Promise<never> {
  return Promise.reject(new Error(MCP_NEEDS_LIVE_ACCOUNT));
}

// AI tool connections need an endpoint and a real account, so the demo says
// they are off and makes no token: its records cannot leave the browser this
// way, and nothing is queued for later.
function demoMcpCalls() {
  return {
    mcpConnections: async () => ({
      enabled: false,
      endpoint: null,
      tokens: [],
    }),
    createMcpToken: refuseMcp,
    revokeMcpToken: refuseMcp,
    mcpSettings: async () => ({ enabled: false, version: 0 }),
    saveMcpSettings: refuseMcp,
  } satisfies Partial<Backend>;
}

// Stands in for the server's per-user, per-program alertReads table.
const ENGINE_TREND_ACTIONS = {
  import: "engineTrend.imported",
  remove: "engineTrend.removed",
  limits: "engineTrend.limits",
} as const;

// An aircraft's engine trends and limits, as the server's query returns them.
function engineTrendData(s: Snapshot, aircraftUuid: string) {
  const limits = s.engineTrendLimits?.find(
    (l) => l.aircraftUuid === aircraftUuid,
  );
  return {
    trends: (s.engineTrends ?? []).filter(
      (t) => t.aircraftUuid === aircraftUuid,
    ),
    limits: limits
      ? {
          chtMaxF: limits.chtMaxF,
          oilPressureMinPsi: limits.oilPressureMinPsi,
        }
      : defaultEngineLimits,
  };
}

function demoAlertReadsKey(
  workspace: DemoWorkspace,
  programUuid: string | undefined,
) {
  const { namespace, snapshot } = workspace.getState();
  return `${namespace}:demo-alert-reads:${snapshot?.user.id}:${programUuid ?? ""}`;
}

// The server's attachment cap, over the demo's copy of one record's files.
function assertRoomAmong<T>(
  files: readonly T[] | undefined,
  onRecord: (file: T) => boolean,
) {
  assertAttachmentRoom((files ?? []).filter(onRecord).length);
}

// The manual the user may maintain, as the server loads it before a change.
function maintainedManual(s: Snapshot, uuid: string) {
  const manual = s.manuals?.find((m) => m.uuid === uuid);
  assertManualMaintainer(s, manual);
  return manual;
}

// What a saved-address save is checked against, from the demo's snapshot of
// every program, as the server reads it by index.
function storedAddresses(
  s: Snapshot,
  programUuid: string,
  input: { uuid: string; name: string },
): StoredAddresses {
  const kept = (s.savedAddresses ?? []).filter(
    (a) => a.programUuid === programUuid,
  );
  const nameKey = savedAddressNameKey(input.name);
  return {
    previous: s.savedAddresses?.find((a) => a.uuid === input.uuid) ?? null,
    sameName: kept.find((a) => savedAddressNameKey(a.name) === nameKey) ?? null,
    count: kept.length,
  };
}

// The deferral appliers return a changed copy and leave the snapshot's report
// as it was, as the server's persist step expects.
function replaceReport(s: Snapshot, next: Discrepancy) {
  s.discrepancies = s.discrepancies.map((d) =>
    d.uuid === next.uuid ? next : d,
  );
}

// Submission and review read the list from the profile, as the server's
// loaders set it. The full demo snapshot holds the versions instead, and its
// list is read like the server's: a damaged one throws, never the defaults.
function withDemoFlightTypes(s: Snapshot): Snapshot {
  const row = newestVersion(s.settingVersions ?? {}, "flightType");
  return { ...s, installProfile: { flightTypes: flightTypeListFrom(row) } };
}

// The server's flightTypes.change on the demo's versions: the version first,
// so a stale form is refused even for a command that changes nothing, and
// no version or change-log row for such a command.
function changeDemoFlightTypes(
  s: Snapshot,
  command: FlightTypeCommand,
  version: number,
) {
  const row = newestVersion(s.settingVersions ?? {}, "flightType");
  const current = flightTypeListFrom(row);
  nextVersion("flightType", row?.version ?? 0, version);
  const change = applyFlightTypeCommand(current, command);
  if (!changesList(current, change)) return;
  appendDemoSetting(s, "flightType", {
    expectedVersion: version,
    savedBy: s.user.id,
    reason: change.reason,
    schema: flightTypeListSchema,
    payload: change.list,
    action: change.action,
    before: change.before,
    after: change.after,
  });
}

// The server's organization.save on the demo's versions: a save equal to the
// stored value is still checked for a stale version and writes nothing.
function saveDemoOrganization(
  s: Snapshot,
  input: { organization: Organization; version: number; reason?: string },
) {
  const after = organizationInputSchema.parse(input.organization);
  const reason = settingReason(input.reason);
  const row = newestVersion(s.settingVersions ?? {}, "organization");
  const change = organizationChange(
    organizationRecordOf(row, {}).organization,
    after,
  );
  if (!change) {
    nextVersion("organization", row?.version ?? 0, input.version);
    return { version: input.version };
  }
  const version = appendDemoSetting(s, "organization", {
    expectedVersion: input.version,
    savedBy: s.user.id,
    reason,
    schema: organizationSchema,
    payload: after,
    action: "organization.updated",
    ...change,
  });
  return { version };
}

// The server's branding.command on the demo's versions: the version first,
// so a stale form is refused even for a command that changes nothing, and a
// damaged stored value throws for any command but a reset.
function changeDemoBranding(
  s: Snapshot,
  input: { command: BrandingCommand; version: number; reason?: string },
) {
  const command = brandingCommandSchema.parse(input.command);
  const reason = settingReason(input.reason);
  const row = newestVersion(s.settingVersions ?? {}, "branding");
  nextVersion("branding", row?.version ?? 0, input.version);
  const applied = brandingChangeFor(row, command);
  if (!changesBranding(applied)) return { version: input.version };
  const version = appendDemoSetting(s, "branding", {
    expectedVersion: input.version,
    savedBy: s.user.id,
    reason,
    schema: brandingStateSchema,
    payload: applied.next,
    action: applied.action,
    before: applied.before,
    after: applied.after,
  });
  return { version };
}

// New numbers take the records date's year, as the server's saves do.
function demoToday(s: Snapshot, now = Date.now()): string {
  return recordsTodayOf({ installProfile: demoInstallProfile(s) }, now);
}

// The server's recordsTimeZone.set on the demo's versions: planned against
// the zone the profile reports, and a damaged version never echoed into the
// change log.
function changeDemoZone(s: Snapshot, input: TimeZoneChangeInput) {
  const state = demoInstallProfile(s).records.timeZone;
  const plan = planTimeZoneChange(state, input);
  appendDemoSetting(s, "recordsTimeZone", {
    expectedVersion: input.version,
    savedBy: s.user.id,
    reason: plan.reason,
    schema: recordsTimeZonePayloadSchema,
    payload: plan.payload,
    action: plan.action,
    before: state.damaged
      ? undefined
      : { timeZone: state.zone, source: state.source },
    after: { timeZone: plan.payload.timeZone },
  });
}

// The server's gettingStarted.facts on the demo's state. The demo sends no
// email, publishes no legal text and makes no off-site copy, so those facts
// are "unavailable" rather than a task it could never finish.
function demoGettingStartedFacts(s: Snapshot): ServerGettingStartedFacts {
  const profile = demoInstallProfile(s);
  const row = newestVersion(s.settingVersions ?? {}, "organization");
  const organization = organizationRecordOf(row, {}).organization;
  const programGroups = new Set(
    s.groups.filter((g) => g.programUuid && readsProgram(g)).map((g) => g.id),
  );
  return {
    organization: {
      done: organizationDone(organization),
      name: organization?.name ?? null,
    },
    recordsDefaults: {
      timeZone: profile.records.timeZone.zone,
      timeZoneConfirmed: profile.records.timeZone.confirmed,
    },
    email: "unavailable",
    legal: "unavailable",
    programCount: s.programs?.length ?? 0,
    peopleAssigned: s.members.some(
      (m) => m.active && m.groupIds.some((id) => programGroups.has(id)),
    ),
    latestOffsiteCopy: "unavailable",
    hidden: profile.gettingStarted.hidden,
    version: profile.versions.gettingStarted,
  };
}

// The server's gettingStarted.setHidden on the demo's versions; a damaged
// row has no value to record, and the save replaces it.
function setDemoGettingStartedHidden(
  s: Snapshot,
  input: { hidden: boolean; version: number },
) {
  const before = readPayload(
    "gettingStarted",
    newestVersion(s.settingVersions ?? {}, "gettingStarted"),
    gettingStartedPayloadSchema,
  );
  appendDemoSetting(s, "gettingStarted", {
    expectedVersion: input.version,
    savedBy: s.user.id,
    schema: gettingStartedPayloadSchema,
    payload: { hidden: input.hidden },
    action: input.hidden ? "gettingStarted.hidden" : "gettingStarted.shown",
    before:
      before.state === "damaged"
        ? undefined
        : { hidden: before.state === "read" && before.value.hidden },
    after: { hidden: input.hidden },
  });
}
