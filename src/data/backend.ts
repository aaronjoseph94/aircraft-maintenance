/**
 * Responsibility: The Backend contract between the workspace and its two
 *   adapters, and the Convex adapter that sends each call to one server
 *   function.
 * Layer: Data. A thin client over convex/_generated/api; no rules, no UI.
 * Dependencies: convex/react, convex/server (makeFunctionReference),
 *   convex/_generated (api, dataModel), src/data/store, src/domain (command,
 *   input and record types), zod (types).
 *
 * The server re-checks every argument. Ids arrive from the server snapshot as
 * strings; the `Id` casts are safe because Convex checks each id's table.
 */
import type { ConvexReactClient } from "convex/react";
import { makeFunctionReference } from "convex/server";
import type { z } from "zod";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { useWorkspace } from "./store";
import type { ActivateTemplateInput } from "../domain/activateTemplate";
import type {
  AddressLookupInput,
  AddressSuggestion,
} from "../domain/addressLookup";
import type {
  AircraftFileCategory,
  AircraftFileLink,
} from "../domain/aircraftFiles";
import type {
  SpruceOrderSnapshot,
  SpruceProduct,
  SpruceStatus,
} from "../domain/aircraftSpruce";
import type { ADCommand } from "../domain/airworthiness";
import type { AuditPage, AuditPageRequest } from "../domain/auditHistory";
import type { AuditSummaryResult, SummaryPeriod } from "../domain/auditSummary";
import type { CertificateApproval } from "../domain/certificateApproval";
import type {
  Certification,
  CertificationFile,
  CertificationKind,
} from "../domain/certifications";
import type { ChecklistCommand } from "../domain/checklists";
import type { ComponentTemplate } from "../domain/componentTemplates";
import type { CostCommand } from "../domain/costs";
import type { DeferCommand } from "../domain/deferrals";
import type { DeleteTemplatesInput } from "../domain/deleteInspectionTemplates";
import type {
  EngineTrendCommand,
  EngineTrendData,
} from "../domain/engineTrends";
import type { FaaCommand } from "../domain/faa";
import type { faaCredentialInput } from "../domain/faaCredential";
import type { FaaSearchInput, FaaSearchResult } from "../domain/faaSearch";
import type { FileLink, FileRef } from "../domain/fileLinks";
import type { FleetCommand } from "../domain/fleet";
import type { PlanCommand } from "../domain/flightPlans";
import type { FlightTypeCommand } from "../domain/flightTypes";
import type {
  BrandingCommand,
  BrandingRecord,
  IconSource,
} from "../domain/branding";
import type { BrandImageKind } from "../domain/brandingImages";
import type { BrandingImages } from "../domain/brandingRemoval";
import type { Organization, OrganizationRecord } from "../domain/organization";
import type { TimeZoneChangeInput } from "../domain/recordsSettings";
import type {
  EmailSettingsInput,
  EmailSettingsStatus,
  EmailTest,
} from "../domain/emailSettings";
import type { ServerGettingStartedFacts } from "../domain/gettingStarted";
import type { GroupAccessReport } from "../domain/groupAccessReview";
import type {
  LegalKind,
  LegalVersionSummary,
  PublishLegalInput,
  PublishedLegalText,
} from "../domain/legalTexts";
import type {
  FlightRange,
  FlightRangeRequest,
  FoundRecords,
  RecordLookup,
  WorkOrderHistory,
} from "../domain/historyReads";
import type { GroupDeletionPlan } from "../domain/groupDeletion";
import type { InspectionTemplate } from "../domain/inspectionTemplates";
import type { ManagementCommand } from "../domain/management";
import type {
  ManualApplicability,
  ManualEdit,
  ManualInput,
} from "../domain/manuals";
import type { FlightInput, Group, Member, Operation } from "../domain/model";
import type { OffsiteCopy } from "../domain/offsiteBackups";
import type { RequestCommand } from "../domain/partsRequests";
import type { ProgramTransfer } from "../domain/programTransfers";
import type { POCommand } from "../domain/purchaseOrders";
import type { ReleaseStatement } from "../domain/releaseStatements";
import type { RequiredPart } from "../domain/requiredParts";
import type { HistoryPage, HistoryPageRequest } from "../domain/retention";
import type { CostReport, CostReportRequest } from "../domain/costs/costReport";
import type {
  AddressChoices,
  SavedAddress,
  SavedAddressInput,
} from "../domain/savedAddresses";
import type { TaskCardCommand, TaskEvidence } from "../domain/taskCards";
import type { TaskCsvImport } from "../domain/taskCsv";
import type { WorkOrderCommand } from "../domain/workOrders";
import type { ExpiringCommand } from "../domain/expiringItems";
import type { PushSubscriptionInput } from "../domain/pushSubscription";
import type {
  FleetPosition,
  FlightTrack,
  RefreshResult,
  TrackingPosition,
  TrackingProvider,
  TrackingSettings,
} from "../domain/trackingTypes";
import type { AssistantExchange } from "../domain/assistantChat";
import type {
  AssistantAnswer,
  AssistantAvailability,
  AssistantSettings,
  AssistantStatus,
} from "../domain/assistantSettings";
import type {
  CreatedMcpToken,
  McpConnections,
  McpSettings,
} from "../domain/mcpTokens";

/**
 * Every server read and write the screens make beyond the snapshot. Two
 * adapters implement it: {@link convexBackend}, and `demoBackend`, which runs
 * the same domain rules on the demo's fictional snapshot in the browser.
 *
 * - Only {@link Backend.submit} serves the offline outbox. Every other member
 *   needs a connection; the demo refuses writes offline with "Reconnect to
 *   make this change.".
 * - A mutation is one transaction: when it throws, nothing is written.
 *   Uploads and calls to outside services are actions that run in steps.
 * - Each write adds its change-log rows unless its doc says it writes none.
 * - A `Promise<unknown>` resolves once the write commits; ignore its value.
 * - Members without a `programUuid` parameter act in the workspace's active
 *   Flight Program, or on account-wide records.
 * - Parameters a member does not describe are what their names say:
 *   `command`, `input` and `records` are domain types the server parses
 *   again; `uuid`, `id` and `…Uuid` name a record; `file` is the user's file,
 *   whose type and size the server checks.
 *
 * @throws {ConvexError} From every member: the server's refusal, with the
 *   message the user sees. A refusal still thrown as a plain Error reads
 *   "Server Error" in production.
 */
export interface Backend {
  /**
   * Lists the program's saved ship-to addresses, sorted by name, and its
   * inventory locations, whose contacts only program administrators see.
   */
  addressChoices(programUuid: string): Promise<AddressChoices>;
  /**
   * Adds or edits a saved address as its next version, stored confirmed.
   * Program administrators only.
   *
   * @param input - The address and the version it was edited from; a stale
   *   version is refused.
   * @returns The address as saved.
   */
  saveAddress(
    programUuid: string,
    input: SavedAddressInput,
  ): Promise<SavedAddress>;
  /**
   * Suggests postal addresses for an address; only its postal fields go to
   * the lookup service.
   */
  lookupAddress(input: AddressLookupInput): Promise<AddressSuggestion[]>;
  /**
   * Tells a system administrator whether address lookup has a key, without
   * the key.
   *
   * @returns `configured`, and the settings `version` that
   *   {@link Backend.setAddressKey} expects.
   */
  addressSettings(): Promise<{ configured: boolean; version: number }>;
  /**
   * Replaces the address-lookup key once a test lookup with it succeeds, so a
   * refused key is never saved. System administrators only.
   *
   * @param input - The key in plain text (stored sealed) and the settings
   *   version.
   */
  setAddressKey(input: { key: string; version: number }): Promise<unknown>;

  /** Shows the program's Aircraft Spruce account, without its credentials. */
  spruceStatus(programUuid: string): Promise<SpruceStatus>;
  /**
   * Links the program to an Aircraft Spruce login once a small export proves
   * it works, replacing any earlier login and its catalog.
   *
   * @param input - The program, the account version the form loaded (a stale
   *   one is refused), and the login.
   */
  spruceLink(input: {
    programUuid: string;
    version: number;
    userid: string;
    password: string;
    apikey: string;
    currency: string;
  }): Promise<unknown>;
  /**
   * Unlinks the program's Aircraft Spruce login and drops its catalog.
   *
   * @param version - The account version settings showed; a stale one is
   *   refused.
   */
  spruceDisconnect(programUuid: string, version: number): Promise<unknown>;
  /**
   * Downloads the linked account's catalog as the program's searchable
   * catalog; writes no change-log row.
   *
   * @returns How many products the catalog holds.
   */
  spruceRefresh(programUuid: string): Promise<number>;
  /**
   * Searches the program's stored catalog; it never contacts Aircraft Spruce.
   *
   * @param search - The text to match.
   */
  spruceSearch(programUuid: string, search: string): Promise<SpruceProduct[]>;
  /**
   * Shows a purchase order's last synced supplier order lines.
   *
   * @returns Null when none were synced under the linked account.
   */
  spruceOrders(
    programUuid: string,
    poUuid: string,
  ): Promise<SpruceOrderSnapshot | null>;
  /**
   * Saves a purchase order's supplier order lines as its latest sync, leaving
   * inventory and the order unchanged; writes no change-log row.
   *
   * @param order - A supplier order number, or "" to match the PO number.
   * @returns How many lines were saved.
   */
  spruceSync(
    programUuid: string,
    poUuid: string,
    order: string,
  ): Promise<number>;

  /**
   * Applies a parts-request command with the stock it moves. Saving an active
   * recurring list also creates the requests it owes open work orders.
   */
  partsRequest(command: RequestCommand): Promise<unknown>;
  /**
   * Applies a purchase-order command (draft, issue, shipment, receipt) with
   * the stock, components and parts requests it changes.
   */
  purchaseOrder(command: POCommand): Promise<unknown>;
  /**
   * Applies a cost command; an unchanged record is not saved or logged, and
   * a replayed request id changes nothing.
   */
  costs(command: CostCommand): Promise<unknown>;
  /**
   * Applies an inventory or inspection command; a replayed request id
   * changes nothing.
   */
  manage(command: ManagementCommand): Promise<unknown>;
  /**
   * Lists a purchase order's attachments, each opened through
   * {@link Backend.fileLinks} as a "poFile". Inventory administrators only.
   * The demo's entries also carry its stored copy as `url`.
   */
  poFiles(
    uuid: string,
  ): Promise<
    { uuid: string; name: string; receiptUuid?: string; url?: string }[]
  >;
  /**
   * Attaches a file to a purchase order, or to one of its receipts and the
   * items it received. Writes no change-log row.
   *
   * @param receiptUuid - The receipt the file belongs to, if any.
   */
  attachPOFile(
    uuid: string,
    receiptUuid: string | undefined,
    file: File,
  ): Promise<unknown>;
  /**
   * Removes a draft purchase order's attachment, and its stored file once no
   * other record uses it.
   */
  removePOFile(id: string): Promise<unknown>;
  /** Attaches a file to a stock item or component. */
  attachInventoryFile(stockUuid: string, file: File): Promise<unknown>;
  /**
   * Removes an item's attachment, and its stored file once no other record
   * uses it (a receipt's file is shared with the items received).
   */
  removeInventoryFile(id: string): Promise<unknown>;

  /**
   * Searches FAA DRS for ADs matching an aircraft and its selected
   * components.
   */
  searchFAA(input: FaaSearchInput): Promise<FaaSearchResult[]>;
  /**
   * Replaces the FAA key once a test search proves the FAA accepts it, so a
   * working key is never discarded for a bad one.
   *
   * @param input - The key, its renewal date and the settings version.
   */
  updateFaaKey(input: z.infer<typeof faaCredentialInput>): Promise<unknown>;
  /**
   * Configures an aircraft's FAA AD monitor, reviews a candidate it found, or
   * starts a check, at most once a minute.
   */
  faaCommand(command: FaaCommand): Promise<unknown>;

  /**
   * Where an aircraft is now, from the flight-tracking provider: the shared
   * copy while under 5 minutes old, else one paid lookup (at most one a
   * minute per person) against the monthly budget. No change-log row. The
   * demo answers from a fake provider.
   *
   * @returns The last report, or null when the provider has none (a parked
   *   aircraft); the snapshot keeps the last position found.
   */
  trackingLocate(aircraftUuid: string): Promise<TrackingPosition | null>;
  /**
   * A logged flight's route: the stored one, at no cost, else looked up once
   * (one paid call for the flights and one per leg, at most 6) and stored.
   * Only accepted flights from their start to 7 days after it; a "not found"
   * result is retried only after 24 hours. No change-log row; the logged
   * flight never changes.
   */
  trackingRoute(flightUuid: string): Promise<FlightTrack>;
  /**
   * Refresh positions: each aircraft's shared copy while under 5 minutes
   * old, at no cost, else one paid lookup each, all counted as one lookup of
   * the person (ADR-0021). At most 10 aircraft; no change-log row. The demo
   * has no per-person limits.
   *
   * @param aircraftUuids - Aircraft of the active program the user may track.
   * @returns One result per aircraft, in the order given; a refused one
   *   carries the message a single lookup would give.
   */
  trackingRefresh(aircraftUuids: string[]): Promise<RefreshResult[]>;
  /**
   * The aircraft of every Flight Program the user may read, at their last
   * stored positions (All aircraft). Never a lookup; none while tracking is
   * off.
   */
  trackingFleet(): Promise<FleetPosition[]>;
  /**
   * System administrators: saves a provider's API key, sealed. Writes a
   * `tracking.key.updated` row without the key. The demo stores no key.
   *
   * @param input - The provider, the key and the settings version.
   */
  updateTrackingKey(input: {
    provider: TrackingProvider;
    key: string;
    version: number;
  }): Promise<unknown>;
  /**
   * System administrators: switches tracking on or off and sets the
   * provider, monthly budget, its dollar cap (the budget is worth at most
   * the cap) and prices. Writes a `tracking.settings.updated` row.
   *
   * @param settings - With the version the form was loaded with.
   */
  saveTrackingSettings(settings: TrackingSettings): Promise<unknown>;
  /**
   * Asks Ask AI a question about the active Flight Program's records. The
   * question and what the read-only record tools return go to the provider
   * a system administrator chose, with the chat's earlier turns when there
   * are any; nothing is kept on the device or the server. The demo cannot
   * ask.
   *
   * @param question - Plain text, 1 to 2,000 characters.
   * @param history - The chat's earlier turns, from `recentHistory`; [] for
   *   a first question.
   * @returns The answer as text, or the reason there is none.
   * @throws Error "Ask AI is not set up. A system administrator can switch it
   *   on in Settings → System." while it is off or has no key; "Ask AI takes
   *   up to 3 earlier questions and answers." for a history that is too long
   *   or has a blank turn; in the demo, "Ask AI needs a connection and a
   *   provider key from a system administrator. Search still works."
   */
  askAssistant(
    question: string,
    history: readonly AssistantExchange[],
  ): Promise<AssistantAnswer>;
  /**
   * What a system administrator sees in Settings → System → Ask AI: the
   * settings, whether a key is saved, and this month's spend against the cap.
   * The key itself is never returned.
   */
  assistantStatus(): Promise<AssistantStatus>;
  /**
   * Whether Ask AI can answer a question now and, only then, which provider
   * receives it. Any signed-in member may ask: the answer is "off" (always,
   * for an owner account), or "on" with the provider's id, and holds
   * no address, model, price, cap, spend or key state. The demo is always
   * off.
   *
   * @returns The answer. Needs a connection: offline it rejects, and a caller
   *   that has no answer offers no Ask AI.
   */
  assistantAvailability(): Promise<AssistantAvailability>;
  /**
   * System administrators: switches Ask AI on or off and sets the provider,
   * model, monthly cap and prices. Writes an `assistant.settings.updated`
   * row. The demo refuses.
   *
   * @param settings - With the version the form was loaded with.
   */
  saveAssistantSettings(settings: AssistantSettings): Promise<unknown>;
  /**
   * System administrators: saves the provider's API key, sealed. Writes an
   * `assistant.key.updated` row without the key. The demo refuses.
   *
   * @param input - The key and the settings version.
   */
  updateAssistantKey(input: { key: string; version: number }): Promise<unknown>;
  /**
   * The signed-in person's AI tool connections (MCP): whether a system
   * administrator allows them, the endpoint URL and the person's unrevoked
   * tokens, never a token itself. The demo has none and says they are off.
   */
  mcpConnections(): Promise<McpConnections>;
  /**
   * Creates an AI tool token for the signed-in person and writes a
   * `user.mcp_token_created` row without the token. Online only and called
   * directly, never queued, so a token is never kept on the device; refused
   * in the demo.
   *
   * @param name - What the person calls the tool it connects, 1 to 60
   *   characters.
   * @returns The token, the only time it is ever returned.
   * @throws ConvexError "AI tool connections (MCP) are turned off for this
   *   deployment."; "Name the connection in 1–60 characters."; "Too many
   *   tokens created. Try again in an hour."; "You can have 5 active tokens.
   *   Revoke one first."; in the demo, "AI tool connections need a real
   *   account on a live deployment; the demo has none."
   */
  createMcpToken(name: string): Promise<CreatedMcpToken>;
  /**
   * Revokes one of the signed-in person's AI tool tokens and writes a
   * `user.mcp_token_revoked` row. Online only; refused in the demo.
   *
   * @param id - The token's id, as {@link Backend.mcpConnections} gives it.
   * @throws ConvexError "Token not found." for an id that is not the
   *   person's, not a token or already revoked.
   */
  revokeMcpToken(id: string): Promise<null>;
  /**
   * What a system administrator sees as the AI tool connections switch.
   * Off, at version 0, until it is first saved; the demo always answers so.
   */
  mcpSettings(): Promise<McpSettings>;
  /**
   * System administrators: turns AI tool connections on or off and writes an
   * `mcp.settings.updated` row. Online only; refused in the demo.
   *
   * @param input - The switch, with the version it was loaded with.
   * @throws ConvexError "Administrator permission required."; the stale
   *   record message for an old version.
   */
  saveMcpSettings(input: McpSettings): Promise<null>;
  /**
   * Changes the signed-in user's own password. Keeps this session, ends the
   * user's other sessions and forgets every device alerted for them. Online
   * only and called directly, never queued, so a password is never kept on the
   * device; refused in the demo.
   *
   * @param currentPassword - Checked like a sign-in: a wrong one counts
   *   toward the failed-sign-in limit.
   * @param newPassword - 15 or more characters, not a common one, and not the
   *   current password.
   * @throws {ConvexError} "Current password is incorrect."; "Too many tries
   *   pauses sign-in for a while."; "Choose a new password that differs from
   *   the current one."; the password rules' refusals.
   * @throws {Error} In the demo, "The local demo has no real accounts or
   *   passwords. Configure Convex to manage credentials."
   */
  changeMyPassword(currentPassword: string, newPassword: string): Promise<void>;
  /**
   * Applies an airworthiness directive command to the AD register; a
   * replayed request id changes nothing.
   */
  saveAD(command: ADCommand): Promise<unknown>;

  /**
   * Saves a checklist set as its next version; a replayed request id changes
   * nothing.
   *
   * @param command - The set and the version it was edited from; a set
   *   changed since is refused.
   */
  saveChecklist(command: ChecklistCommand): Promise<unknown>;
  /**
   * Imports reviewed task CSV rows, all or none: into a template as its next
   * version, or onto an inspection as draft job cards; a replayed request id
   * changes nothing.
   */
  importTaskCsv(input: TaskCsvImport): Promise<unknown>;
  /**
   * Saves templates into the program's library, all or none; a replayed
   * request id changes nothing.
   */
  saveInspectionTemplates(records: InspectionTemplate[]): Promise<unknown>;
  /**
   * Activates a template on an aircraft or a component, with a draft job card
   * for each template task; a replayed request id changes nothing.
   */
  activateTemplate(input: ActivateTemplateInput): Promise<unknown>;
  /**
   * Deletes templates with the reusable job cards made from them and those
   * cards' evidence, all or none; activated inspections stay, and a replayed
   * request id changes nothing.
   *
   * @param input - The templates and cards the preview showed, at the
   *   versions it showed.
   */
  deleteInspectionTemplates(input: DeleteTemplatesInput): Promise<unknown>;
  /**
   * Saves a component template as its next version; a replayed request id
   * changes nothing.
   */
  saveComponentTemplate(input: ComponentTemplate): Promise<unknown>;
  /**
   * Adds a component template's chosen rows to an aircraft's component setup
   * list. Rows already added are skipped; no component is installed; a
   * replayed request id changes nothing.
   *
   * @param input - The template and the version previewed, the aircraft, and
   *   the rows to add.
   */
  applyComponentTemplate(input: {
    templateUuid: string;
    version: number;
    aircraftUuid: string;
    rowIds: string[];
  }): Promise<unknown>;

  /**
   * Uploads a manual's PDF and saves the manual in the program active when
   * called. The server accepts only an upload matching the PDF's SHA-256.
   *
   * @throws {Error} "Manual upload failed. Please try again." when the upload
   *   URL refuses the PDF.
   */
  uploadManual(input: ManualInput, file: File): Promise<unknown>;
  /**
   * Opens a manual the caller can read: a link to its PDF that works for five
   * minutes (the demo's: an object URL of the copy in the browser).
   *
   * @throws {Error} "Manual is not available in this workspace." when the
   *   caller may not read it or its file is gone.
   */
  openManual(uuid: string): Promise<string>;
  /** Renames a manual, keeping its PDF and references. */
  renameManual(uuid: string, title: string): Promise<unknown>;
  /**
   * Edits a manual's details, keeping its PDF; it may move to another
   * aircraft of the same program.
   *
   * @param input - The details; leaving out applicability clears it.
   */
  editManual(uuid: string, input: ManualEdit): Promise<unknown>;
  /** Sets the aircraft or component model a manual applies to. */
  setManualApplicability(
    uuid: string,
    applicability: ManualApplicability,
  ): Promise<unknown>;

  /**
   * Applies a work-order command; a replayed request id changes nothing.
   * Copying an inspection's templates runs as scheduled batches; see
   * {@link Backend.resumeWorkOrderTemplates}.
   */
  workOrder(command: WorkOrderCommand): Promise<unknown>;
  /**
   * Restarts a work order's unfinished template copy from the batch it
   * stopped at; does nothing without one, or while its worker is queued or
   * running.
   */
  resumeWorkOrderTemplates(workOrderUuid: string): Promise<unknown>;
  /** Attaches a file to an open work order. */
  attachWorkOrderFile(workOrderUuid: string, file: File): Promise<unknown>;
  /** Removes an open work order's attachment. */
  removeWorkOrderFile(id: string): Promise<unknown>;
  /**
   * Applies a job-card command; archived job cards are read-only, and a
   * replayed request id changes nothing.
   */
  taskCard(command: TaskCardCommand): Promise<unknown>;
  /**
   * Attaches evidence to a job card that is not archived, which clears its
   * technician, inspection and step sign-offs and sets a completed card back
   * to Ready.
   *
   * @param category - The kind of evidence.
   */
  attachTaskEvidence(
    taskCardUuid: string,
    category: TaskEvidence["category"],
    file: File,
  ): Promise<unknown>;
  /**
   * Removes evidence from an unsigned job card of an open work order or of
   * none.
   */
  removeTaskEvidence(id: string): Promise<unknown>;

  /**
   * Sends one outbox entry, a flight or a problem report. Idempotent on the
   * entry's uuid; a flight that conflicts with the aircraft is held for review
   * with the totals unchanged.
   *
   * @param operation - The entry, stamped with its Flight Program.
   * @returns The entry's status: "review" for a held flight, else
   *   "accepted"; a resent entry gets the status stored for it.
   */
  submit(operation: Operation): Promise<{ status: string }>;
  /**
   * Resolves an open problem report, describing the repair done; a replayed
   * request id changes nothing.
   */
  resolve(uuid: string, resolution: string): Promise<unknown>;
  /**
   * Records a deferral on a problem report, as the deferral rules allow; a
   * replayed request id changes nothing.
   */
  deferDiscrepancy(command: DeferCommand): Promise<unknown>;
  /**
   * Saves the parts a problem report needs; a replayed request id changes
   * nothing.
   *
   * @param version - The parts version edited; a stale one is refused.
   * @param parts - The required parts.
   */
  saveDiscrepancyParts(
    uuid: string,
    version: number,
    parts: RequiredPart[],
  ): Promise<unknown>;
  /**
   * Accepts or rejects a held or rejected flight with corrections, then
   * rebuilds the aircraft's totals from its flights; a replayed request id
   * changes nothing. Program administrators only.
   *
   * @param decision - Whether the flight counts.
   * @param reason - Why, for the change log.
   * @param input - The corrected flight.
   */
  review(
    uuid: string,
    decision: "accept" | "reject",
    reason: string,
    input: FlightInput,
  ): Promise<unknown>;
  /** Saves or cancels a flight plan; a replayed request id changes nothing. */
  savePlan(command: PlanCommand): Promise<unknown>;
  /** Lists an aircraft's engine-trend imports and limits (or the defaults). */
  engineTrends(aircraftUuid: string): Promise<EngineTrendData>;
  /**
   * Imports an engine-data summary, removes an import, or sets the limits; a
   * replayed request id changes nothing.
   */
  engineTrend(
    aircraftUuid: string,
    command: EngineTrendCommand,
  ): Promise<unknown>;

  /**
   * Saves an aircraft or a Flight Program; a replayed request id changes
   * nothing.
   */
  fleet(command: FleetCommand): Promise<unknown>;
  /** Sets an aircraft's photo, replacing any earlier one. */
  uploadAircraftPhoto(aircraftUuid: string, file: File): Promise<unknown>;
  /** Removes an aircraft's photo; logged even when it had none. */
  removeAircraftPhoto(aircraftUuid: string): Promise<unknown>;
  /**
   * Files a document on the aircraft's record: a Form 337 copy, or a logbook
   * page photo of the flight or work order `link` names.
   *
   * @param category - The kind of document.
   * @param link - Required for a "logbook-page" photo; absent for a Form 337.
   */
  uploadAircraftFile(
    aircraftUuid: string,
    category: AircraftFileCategory,
    file: File,
    link?: AircraftFileLink,
  ): Promise<unknown>;
  /**
   * Archives a current document copy, keeping its row and stored file.
   *
   * @param reason - Why it is archived.
   */
  archiveAircraftFile(id: string, reason: string): Promise<unknown>;
  /**
   * Links to stored files the signed-in member's view lists, each working for
   * five minutes and never stored (docs/file-links.md). The demo answers with
   * the copies it keeps in the browser.
   *
   * @param files - At most 50 files.
   * @returns One entry per file, in order: its link, or null when the member
   *   may not open it or it is gone.
   * @throws {ConvexError} "Flight Program changed. Reopen the form in the
   *   correct program." for a member with no group in the program, as for one
   *   whose only group is a retired board group.
   */
  fileLinks(files: FileRef[]): Promise<(FileLink | null)[]>;

  /**
   * Makes a Flight Program the caller's active one.
   *
   * @param programUuid - The program, or "" for a system administrator to
   *   see unassigned records.
   */
  selectProgram(programUuid: string): Promise<unknown>;
  /**
   * Moves an aircraft, component or location, with the records that depend
   * on it, from the active program to another. System administrators only;
   * existing change-log rows are never edited (ADR-0005), and a replayed
   * request id changes nothing.
   *
   * @param input - The record, the destination and the reason.
   */
  transferProgram(input: ProgramTransfer): Promise<unknown>;
  /**
   * Replaces a member's groups in one program, or removes their access to
   * it; groups in other programs stay.
   *
   * @param groupIds - The new groups; ignored when `remove`.
   * @param remove - Whether to remove the member's access instead.
   */
  updateProgramAccess(
    userId: string,
    programUuid: string,
    groupIds: string[],
    remove: boolean,
  ): Promise<unknown>;
  /**
   * Gives an active account with this email the selected groups.
   *
   * @param groupIds - Groups of that program, one with read access.
   * @returns The same message whether or not an active account uses the
   *   email, so the reply never reveals one.
   */
  addExistingProgramUser(
    email: string,
    programUuid: string,
    groupIds: string[],
  ): Promise<string>;
  /**
   * Creates a password account and grants it the program's groups.
   *
   * @param groupIds - Groups of that program; none means Observers.
   * @returns The new user's id.
   */
  createProgramUser(
    email: string,
    name: string,
    password: string,
    programUuid: string,
    groupIds: string[],
  ): Promise<string>;

  /**
   * Creates a password account with no groups. System administrators only.
   *
   * @returns The new user's id.
   */
  createUser(email: string, name: string, password: string): Promise<string>;
  /**
   * Saves an account's name, status, administrator flag, groups and, when
   * given, certifications. Disabling ends its sessions; the last active
   * administrator cannot be disabled or demoted. System administrators only.
   */
  updateUser(user: Member): Promise<unknown>;
  /**
   * Sets a new password, ends the account's sessions and clears its sign-in
   * lockout. System administrators only.
   */
  resetPassword(id: string, password: string): Promise<unknown>;

  /** Saves the signed-in user's logbook phrases, in the order offered. */
  saveLogbookPhrases(phrases: string[]): Promise<unknown>;
  /**
   * Saves the signed-in user's named return-to-service wordings for
   * work-order close-out.
   */
  saveReleaseStatements(statements: ReleaseStatement[]): Promise<unknown>;
  /**
   * Replaces a member's certifications and the license fields derived from
   * them. The account owner or an administrator. A new or changed
   * certificate waits for approval; each change is logged with before and
   * after.
   */
  saveCertifications(
    userId: string,
    certifications: Certification[],
  ): Promise<unknown>;
  /**
   * The certificates waiting for the signed-in user to approve them: any
   * member's for a system administrator, the active program's members' for
   * its Flight Program administrators, never their own.
   */
  certificatesAwaitingApproval(): Promise<CertificateApproval[]>;
  /**
   * Approves one of a member's pending certificates exactly as reviewed, so
   * it prints on entries and counts for the inspection signoff; logs the
   * approval with before and after.
   *
   * @param certificate - The certificate as the approver saw it.
   */
  approveCertificate(
    userId: string,
    certificate: Certification,
  ): Promise<unknown>;
  /** Lists the license copies filed for a member, without their files. */
  certificationFiles(userId: string): Promise<CertificationFile[]>;
  /**
   * Files a license copy for one of the member's saved certifications.
   *
   * @param kind - The certification the copy is for.
   */
  uploadCertification(
    userId: string,
    kind: CertificationKind,
    file: File,
  ): Promise<unknown>;
  /**
   * A link to a license copy, working for five minutes; null when the caller
   * may not open it or its stored file is gone.
   */
  certificationFileUrl(id: string): Promise<string | null>;
  /** Deletes a license copy and its stored file. */
  deleteCertificationFile(id: string): Promise<unknown>;

  /**
   * System administrators: groups covering every program aircraft whose
   * change log does not show that choice (follow-up to #34).
   */
  groupAccessReview(): Promise<GroupAccessReport[]>;
  /**
   * Shows what deleting a group would do, for the administrator to confirm.
   *
   * @returns The group's members, whether each loses program access, and the
   *   `expected` value {@link Backend.deleteGroup} needs.
   */
  previewGroupDeletion(id: string): Promise<GroupDeletionPlan>;
  /**
   * Deletes a group as previewed, taking it out of its members' accounts and
   * memberships.
   *
   * @param expected - The preview's `expected`; refused when the group or its
   *   members changed since.
   */
  deleteGroup(id: string, expected: string): Promise<unknown>;
  /**
   * Creates a permission group, or edits one.
   *
   * @param group - The group, without an `id` to create one. `allAircraft`
   *   states that an empty aircraft list means every aircraft in the program
   *   (assertGroupAircraftChoice).
   */
  saveGroup(
    group: Omit<Group, "id"> & { id?: string; allAircraft?: boolean },
  ): Promise<unknown>;

  /**
   * Pages the change log newest first: one record's entries, one aircraft's,
   * or the program's.
   *
   * @param request - The filter, the previous page's cursor and the size.
   */
  auditPage(request: AuditPageRequest): Promise<AuditPage>;
  /**
   * Flight Program administrators: the weekly summary of the active program's
   * change log over a period (src/domain/auditSummary), with `truncated` set
   * when the server's scan budget cut the period short.
   *
   * @param period - The first and last day, inclusive, as ISO dates, with
   *   the records zone's midnights when set (`withZoneBounds`).
   */
  auditSummary(period: SummaryPeriod): Promise<AuditSummaryResult>;
  /**
   * Pages the older history the workspace's window leaves out: flights,
   * problem reports, work orders with their job cards, archived job cards
   * and costs, parts requests with their purchase allocations, purchase
   * orders, or flight plans with their flights, newest first (historyPage in
   * src/domain/retention.ts). Needs a connection.
   *
   * @param request - The list, its filters, the previous page's cursor and
   *   the size.
   * @returns The page and the members its rows name. The server returns a
   *   page short and not done when its read budget runs out first.
   * @throws "History not found." for an aircraft the user may not read, as
   *   for one that does not exist.
   */
  historyPage(request: HistoryPageRequest): Promise<HistoryPage>;
  /**
   * One work order with everything filed on it, inside the window or not
   * (workOrderHistory in src/domain/historyReads.ts).
   *
   * @throws "History not found." for an order the user may not read, as for
   *   one that does not exist.
   */
  workOrderHistory(uuid: string): Promise<WorkOrderHistory>;
  /**
   * One aircraft's flights that started within a span, inside the window or
   * not, newest first, with the pilots they name (flightRange in
   * src/domain/historyReads.ts).
   *
   * @param request - The aircraft, and the span's first moment and the
   *   moment after its last, in milliseconds.
   * @throws "History not found."; "Choose a start time before the end
   *   time."; "Choose a shorter span: it holds more than 1,000 flights."
   */
  flightsInRange(request: FlightRangeRequest): Promise<FlightRange>;
  /**
   * Records a screen names by uuid, inside the window or not: problem
   * reports, job cards (live or archived), the flights logged against flight
   * plans, and parts requests (with their purchase allocations) and purchase
   * orders (lookupRecords in src/domain/historyReads.ts). A record the user
   * may not read is left out, as one that does not exist.
   *
   * @throws "Ask for at most 100 records at a time."
   */
  historyRecords(request: RecordLookup): Promise<FoundRecords>;
  /**
   * Flight Program administrators: an aircraft's work-order costs over a
   * period, summed from the cost ledger, with its budgets for the period's
   * years (history.costReport; snapshotCostReport in the demo).
   *
   * @param request - The aircraft and the inclusive ISO dates.
   * @throws "Flight Program administrator required."; "History not found."
   *   for an aircraft the user may not read; "Choose a start date on or
   *   before the end date."
   */
  costReport(request: CostReportRequest): Promise<CostReport>;
  /**
   * Lists the keys of the alerts the signed-in user has marked read.
   *
   * @param programUuid - The Flight Program, or undefined outside one.
   */
  alertReads(programUuid: string | undefined): Promise<string[]>;
  /**
   * Marks alerts read for the signed-in user; writes no change-log row.
   *
   * @param programUuid - The Flight Program, or undefined outside one.
   * @param all - Also forget read keys not in `keys`, so only live alerts are
   *   kept.
   */
  markAlertsRead(
    programUuid: string | undefined,
    keys: string[],
    all: boolean,
  ): Promise<unknown>;
  /**
   * Forgets the signed-in user's read marks for alerts that have cleared, so
   * an alert that returns is unread again; writes no change-log row.
   *
   * @param programUuid - The Flight Program, or undefined outside one.
   * @param keys - The cleared alerts' keys; ones never marked are ignored.
   */
  forgetAlertReads(
    programUuid: string | undefined,
    keys: string[],
  ): Promise<unknown>;
  /** Turns the signed-in user's alert emails on or off; no change-log row. */
  setAlertEmails(enabled: boolean): Promise<unknown>;
  /**
   * Whether the deployment can send alert email (Resend is set up). The demo
   * answers true: it stands in for a deployment with email, and sends none.
   */
  alertEmailEnabled(): Promise<boolean>;
  /**
   * Turns the signed-in user's immediate emails for urgent alerts (GLOSSARY
   * "Urgent alert") on or off; no change-log row.
   */
  setUrgentAlertEmails(enabled: boolean): Promise<unknown>;
  /**
   * Saves or archives an expiring date (GLOSSARY "Expiring date"): the active
   * Flight Program's for its administrators, the deployment's own for system
   * administrators. Writes an `expiring-date.saved` or
   * `expiring-date.archived` change-log row.
   */
  expiringDate(command: ExpiringCommand): Promise<unknown>;
  /**
   * The public key this device subscribes to urgent alerts with.
   *
   * @returns "" when the deployment cannot send push messages, as the demo
   *   never can.
   */
  pushPublicKey(): Promise<string>;
  /**
   * Asks for urgent alerts on this device; the subscription belongs to the
   * signed-in account. No change-log row. The demo records nothing.
   */
  subscribePush(input: PushSubscriptionInput): Promise<unknown>;
  /**
   * Stops urgent alerts on this device. No change-log row.
   *
   * @param endpoint - The subscription's endpoint, from the browser.
   */
  unsubscribePush(endpoint: string): Promise<unknown>;
  /**
   * Whether the signed-in account receives urgent alerts on this device.
   *
   * @param endpoint - The subscription's endpoint, from the browser.
   * @returns False for another account's subscription; always in the demo.
   */
  pushDeviceHeld(endpoint: string): Promise<boolean>;
  /**
   * System administrators: the newest off-site backup copy (ADR-0008);
   * null before the first one, and always in the demo.
   */
  latestOffsiteCopy(): Promise<OffsiteCopy | null>;
  /**
   * Changes the install's flight types; system administrators only. A
   * command that leaves the list as it is writes nothing, and a retired type
   * stays on the list, so flights keep the type they were logged with.
   *
   * @param input - The command and the `flightType` version the form was
   *   opened on; a stale version is refused.
   */
  flightTypes(input: {
    command: FlightTypeCommand;
    version: number;
  }): Promise<unknown>;
  /**
   * Saves the whole organization; system administrators only. Appends a
   * version and one `organization.updated` change-log row, or nothing when
   * it equals the stored value. Needs a connection; nothing is queued.
   *
   * @param input - The organization, the `organization` version the form
   *   was opened on, and an optional reason.
   * @returns The current version: the new one, or the stored one when
   *   nothing changed.
   * @throws "Administrator permission required."; STALE_RECORD_MESSAGE for
   *   a stale version; a field rule's message.
   */
  saveOrganization(input: {
    organization: Organization;
    version: number;
    reason?: string;
  }): Promise<{ version: number }>;
  /**
   * The full organization, contact person included, for the administrators'
   * form, with the version its save must name and who saved it last.
   *
   * @throws "Administrator permission required."
   */
  organizationRecord(): Promise<OrganizationRecord>;
  /**
   * Changes the install's branding, which every view shows; system
   * administrators only. Appends a version and one `branding.*` change-log
   * row, or nothing for a command that changes nothing. A reset writes the
   * defaults and is the only command that replaces a stored value that
   * cannot be read. Needs a connection; nothing is queued.
   *
   * @param input - The command, the `branding` version the form was opened
   *   on, and an optional reason.
   * @returns The current version: the new one, or the stored one when
   *   nothing changed.
   * @throws Live, a `ConvexError` with "Administrator permission
   *   required.", "Choose one of the accent colors.", zod's message for an
   *   unknown command kind, "Keep the reason to 500 characters." or
   *   STALE_RECORD_MESSAGE ("This record was changed by someone else.
   *   Review the differences.") for a stale version, even when nothing would
   *   change; an accent change on a stored value that cannot be read shows
   *   as "Server Error" (a reset repairs it).
   * @throws In the demo, an `Error` with "Reconnect to make this change."
   *   offline or "Administrator permission required."; a `z.ZodError` with
   *   "Choose one of the accent colors."; a `Rejection` with "Keep the
   *   reason to 500 characters."; a `StaleRecordRejection` with
   *   STALE_RECORD_MESSAGE; a `SettingPayloadError` ("The stored branding
   *   setting, version <n>, cannot be read.") for an accent change on a
   *   damaged value.
   */
  branding(input: {
    command: BrandingCommand;
    version: number;
    reason?: string;
  }): Promise<{ version: number }>;
  /**
   * The install's branding for the administrators' Look block, with the
   * version a change must name and whether the stored value can be read;
   * system administrators only.
   *
   * @returns The value (the defaults when never saved or damaged), the
   *   version, and `damaged`.
   * @throws "Administrator permission required."
   */
  brandingRecord(): Promise<BrandingRecord>;
  /**
   * Puts a new logo, icon set or default aircraft photo in place for the
   * whole install; system administrators only. The server checks the files
   * by their bytes before storing anything, then appends a version and one
   * `branding.logo_updated`, `.icons_updated` or `.aircraft_photo_updated`
   * change-log row; an image already in place writes nothing. Needs a
   * connection; nothing is queued. The demo keeps the images as data URLs
   * and never serves them as the page's icons.
   *
   * @param input - "logo" with one PNG, "icons" with four PNGs in
   *   `ICON_SET` order and how their background was made, or
   *   "aircraftPhoto" with one WebP or PNG of 1280 × 500; the `branding`
   *   version the form was opened on.
   * @returns The current version: the new one, or the stored one when the
   *   image is already in place.
   * @throws "Administrator permission required."; the image rules'
   *   refusals ("Choose a logo of 1 MiB or less.", "The photo must be
   *   1280 × 500 pixels." and the others);
   *   "Choose a background for the icons."; "Branding uploads are limited
   *   to 20 an hour. Try again later." (live only); STALE_RECORD_MESSAGE.
   */
  uploadBrandingImages(input: {
    kind: BrandImageKind;
    files: File[];
    version: number;
    source?: IconSource;
  }): Promise<{ version: number }>;
  /**
   * The install's branding images for the administrators' Look block: the
   * current branding and the version it was read at, replaced images among
   * the newest 400 image rows that may be removed, and removals among the
   * newest 100 branding versions; system administrators only.
   *
   * @returns As `BrandingImages`: people by name; a version that cannot be
   *   read listed as damaged, never failing the list; `truncated` when
   *   older rows were held back.
   * @throws "Administrator permission required."
   */
  brandingImages(): Promise<BrandingImages>;
  /**
   * Removes a replaced image for good: its file (all four of an icon set)
   * goes, and one `branding` version keeps a marker naming it, with its
   * `branding.image_removed` change-log row; system administrators only.
   * Needs a connection; nothing is queued. Copies already on devices or in
   * saved PDFs stay where they are.
   *
   * @param input - The image's `assetId` from {@link brandingImages}, why,
   *   and the `branding` version the list was read at.
   * @returns The new branding version.
   * @throws "Administrator permission required."; "Enter a reason."; "This
   *   image was already removed."; "This image is in use. Replace it or
   *   return to the standard one first."; STALE_RECORD_MESSAGE.
   */
  removeBrandingImage(input: {
    assetId: string;
    reason: string;
    version: number;
  }): Promise<{ version: number }>;
  /**
   * Changes or confirms the records time zone, the calendar the server's
   * dates and exports count in, from now on: a system administrator's save,
   * appended as a new version with its change-log row. The live server then
   * runs the urgent alert check; the demo has no alerts.
   *
   * @param input - The zone, why, and the `recordsTimeZone` version the form
   *   was opened on.
   * @returns null once saved; the profile then carries the new zone.
   * @throws Live, a `ConvexError` and in the demo the domain's error, with
   *   "Administrator permission required.", "Choose a time zone from the
   *   list.", "Enter the reason for the change.", "Reason for the change can
   *   be at most 500 characters.", "The records time zone is already
   *   <zone>." or STALE_RECORD_MESSAGE; offline, the demo's "Reconnect to
   *   make this change." A refusal saves nothing.
   */
  setRecordsTimeZone(input: TimeZoneChangeInput): Promise<null>;
  /**
   * The current privacy notice or terms of use, as anyone may read it; never
   * who published it. Needs a connection: a copy is never kept, so nobody
   * reads an outdated version. The demo answers the shipped draft as
   * version 0.
   *
   * @param kind - Which text.
   * @returns The text, its version and date; null when none is published or
   *   the current one cannot be read.
   */
  legalText(kind: LegalKind): Promise<PublishedLegalText | null>;
  /**
   * A legal text's published versions, for the system administrators who
   * publish it. The demo publishes nothing, so it answers [].
   *
   * @param kind - Which text.
   * @returns At most 100 versions, newest first, each with its publisher's
   *   name and reason; one whose stored text cannot be read has `damaged`.
   * @throws "Administrator permission required."
   */
  legalVersions(kind: LegalKind): Promise<LegalVersionSummary[]>;
  /**
   * Publishes a new version of the privacy notice or terms of use; system
   * administrators only. Appends the version and one `<kind>.published`
   * change-log row; earlier versions stay as they were. Needs a connection;
   * nothing is queued.
   *
   * @param input - The kind, the whole text, what changed, and the version
   *   the editor was opened on (0 before the first).
   * @returns The new version.
   * @throws "Administrator permission required."; STALE_RECORD_MESSAGE for a
   *   stale version; a LEGAL_REFUSALS message. The demo always refuses with
   *   "Publishing needs the connected app. In the demo, an install's
   *   administrator publishes its own."
   */
  publishLegalText(input: PublishLegalInput): Promise<{ version: number }>;
  /**
   * Where alert email comes from, its sender and the latest test, for system
   * administrators; never the key. The demo always answers "none".
   *
   * @throws "Administrator permission required."
   */
  emailSettings(): Promise<EmailSettingsStatus>;
  /**
   * Saves the install's Resend key and sender once a test email sent with
   * them reaches Resend for the calling administrator. Online only.
   *
   * @throws STALE_RECORD_MESSAGE for a stale version; an input rule's
   *   message; a test allowance's refusal; Resend's refusal ending
   *   " Nothing was saved."; in the demo, that it never stores API keys.
   */
  saveEmailSettings(input: EmailSettingsInput): Promise<unknown>;
  /**
   * Sends a test email with the saved key to the calling administrator.
   *
   * @returns The outcome, recorded and audited also when it was refused.
   * @throws A test allowance's refusal; "Enter a key under Email sending
   *   first."; in the demo, that it never stores API keys.
   */
  sendTestEmail(): Promise<EmailTest>;
  /**
   * Turns alert email off for everyone: clears the saved key, and the
   * deployment's variables are no longer used either.
   *
   * @param version - The settings version the panel loaded.
   * @throws STALE_RECORD_MESSAGE; in the demo, that it never stores API
   *   keys.
   */
  removeEmailSettings(version: number): Promise<unknown>;
  /**
   * The install's setup facts the Getting started list is judged from, for
   * system administrators; never a key or a contact person. Read fresh each
   * time: nothing here is kept on the device. The demo builds them from its
   * own state, with email, legal texts and backups "unavailable".
   *
   * @throws "Administrator permission required."
   */
  gettingStartedFacts(): Promise<ServerGettingStartedFacts>;
  /**
   * Hides the Getting started list from the overview, or shows it again,
   * for the whole install; one `gettingStarted.hidden` or
   * `gettingStarted.shown` change-log row. Needs a connection; nothing is
   * queued.
   *
   * @param input - The choice and the version the facts were loaded at.
   * @throws "Administrator permission required."; STALE_RECORD_MESSAGE for
   *   a stale version; offline in the demo, "Reconnect to make this
   *   change."
   */
  setGettingStartedHidden(input: {
    hidden: boolean;
    version: number;
  }): Promise<unknown>;
}

/**
 * The live Backend: each member calls one Convex function. Commands go as a
 * JSON `payload`, with the active Flight Program as the store holds it when
 * the member is called.
 *
 * @param client - The signed-in Convex client.
 * @returns A Backend over the deployment.
 */
export function convexBackend(client: ConvexReactClient): Backend {
  return {
    ...bindAddressCalls(client),
    ...bindSpruceCalls(client),
    ...bindInventoryCalls(client),
    ...bindAirworthinessCalls(client),
    ...bindTemplateCalls(client),
    ...bindManualCalls(client),
    ...bindWorkCalls(client),
    ...bindFlightCalls(client),
    ...bindAircraftCalls(client),
    ...bindProgramCalls(client),
    ...bindTrackingCalls(client),
    ...bindAssistantCalls(client),
    ...bindMcpCalls(client),
    ...bindPasswordCalls(client),
    ...bindAccountCalls(client),
    ...bindCredentialCalls(client),
    ...bindGroupCalls(client),
    ...bindHistoryCalls(client),
    ...bindSettingCalls(client),
  };
}

function bindAddressCalls(client: ConvexReactClient) {
  return {
    addressChoices: (programUuid) =>
      client.query(api.savedAddresses.list, { programUuid }),
    saveAddress: (programUuid, input) =>
      client.mutation(api.savedAddresses.save, {
        programUuid,
        payload: JSON.stringify(input),
      }),
    lookupAddress: (input) =>
      client.action(api.addressVerification.lookup, programCommand(input)),
    addressSettings: () => client.query(api.addressVerification.status, {}),
    setAddressKey: (input) =>
      client.action(api.addressVerification.setKey, input),
  } satisfies Partial<Backend>;
}

function bindSpruceCalls(client: ConvexReactClient) {
  return {
    spruceStatus: (programUuid) =>
      client.query(api.aircraftSpruce.status, { programUuid }),
    spruceLink: (input) => client.action(api.aircraftSpruceActions.link, input),
    spruceDisconnect: (programUuid, version) =>
      client.mutation(api.aircraftSpruce.disconnect, { programUuid, version }),
    spruceRefresh: (programUuid) =>
      client.action(api.aircraftSpruceActions.refresh, { programUuid }),
    spruceSearch: (programUuid, search) =>
      client.action(api.aircraftSpruceActions.search, { programUuid, search }),
    spruceOrders: (programUuid, poUuid) =>
      client.query(api.aircraftSpruce.orders, { programUuid, poUuid }),
    spruceSync: (programUuid, poUuid, order) =>
      client.action(api.aircraftSpruceActions.sync, {
        programUuid,
        poUuid,
        order,
      }),
  } satisfies Partial<Backend>;
}

function bindInventoryCalls(client: ConvexReactClient) {
  return {
    partsRequest: (command) =>
      client.mutation(api.partsRequests.execute, programCommand(command)),
    purchaseOrder: (command) =>
      client.mutation(api.purchaseOrders.execute, programCommand(command)),
    costs: (command) =>
      client.mutation(api.costs.execute, requestedCommand(command)),
    manage: (command) =>
      client.mutation(api.management.execute, programCommand(command)),
    poFiles: (poUuid) =>
      client.query(api.purchaseOrders.files, inProgram({ poUuid })),
    attachPOFile: async (poUuid, receiptUuid, file) =>
      client.action(api.poFiles.upload, {
        ...inProgram({ poUuid, receiptUuid }),
        ...(await readFileFields(file)),
      }),
    removePOFile: (id) =>
      client.mutation(
        api.poFiles.remove,
        inProgram({ id: id as Id<"poFiles"> }),
      ),
    attachInventoryFile: async (stockUuid, file) =>
      client.action(
        api.inventoryFiles.upload,
        inProgram({ stockUuid, ...(await readFileFields(file)) }),
      ),
    removeInventoryFile: (id) =>
      client.mutation(
        api.inventoryFiles.remove,
        inProgram({ id: id as Id<"inventoryFiles"> }),
      ),
  } satisfies Partial<Backend>;
}

function bindAirworthinessCalls(client: ConvexReactClient) {
  return {
    searchFAA: (input) =>
      client.action(api.faaSearch.search, programCommand(input)),
    updateFaaKey: (input) => client.action(api.faaCredentials.replace, input),
    faaCommand: (command) =>
      client.mutation(api.faa.command, programCommand(command)),
    saveAD: (command) =>
      client.mutation(api.airworthiness.save, requestedCommand(command)),
  } satisfies Partial<Backend>;
}

function bindTemplateCalls(client: ConvexReactClient) {
  return {
    saveChecklist: (command) =>
      client.mutation(api.checklists.save, requestedCommand(command)),
    importTaskCsv: (input) =>
      client.mutation(api.taskImports.save, requested(programCommand(input))),
    saveInspectionTemplates: (records) =>
      client.mutation(
        api.inspectionTemplates.save,
        requested(programCommand(records)),
      ),
    activateTemplate: (input) =>
      client.mutation(
        api.inspectionTemplates.activate,
        requested(programCommand(input)),
      ),
    deleteInspectionTemplates: (input) =>
      client.mutation(
        api.inspectionTemplates.remove,
        requested(programCommand(input)),
      ),
    saveComponentTemplate: (input) =>
      client.mutation(api.componentTemplates.save, requestedCommand(input)),
    applyComponentTemplate: (input) =>
      client.mutation(api.componentTemplates.apply, requestedCommand(input)),
  } satisfies Partial<Backend>;
}

function bindManualCalls(client: ConvexReactClient) {
  return {
    uploadManual: (input, file) => uploadManual(client, input, file),
    openManual: async (uuid) => {
      const [link] = await openFiles(client, [{ kind: "manual", id: uuid }]);
      if (!link) throw new Error("Manual is not available in this workspace.");
      return link.url;
    },
    renameManual: (uuid, title) =>
      client.mutation(api.manuals.rename, inProgram({ uuid, title })),
    editManual: (uuid, input) =>
      client.mutation(api.manuals.edit, { uuid, ...programCommand(input) }),
    setManualApplicability: (uuid, applicability) =>
      client.mutation(api.manuals.setApplicability, {
        uuid,
        ...programCommand(applicability),
      }),
  } satisfies Partial<Backend>;
}

function bindWorkCalls(client: ConvexReactClient) {
  return {
    workOrder: (command) =>
      client.mutation(api.workOrders.save, requestedCommand(command)),
    resumeWorkOrderTemplates: (workOrderUuid) =>
      client.mutation(api.workOrderCopies.resume, inProgram({ workOrderUuid })),
    attachWorkOrderFile: async (workOrderUuid, file) =>
      client.action(
        api.workOrders.upload,
        inProgram({ workOrderUuid, ...(await readFileFields(file)) }),
      ),
    removeWorkOrderFile: (id) =>
      client.mutation(
        api.workOrders.removeFile,
        inProgram({ id: id as Id<"workOrderFiles"> }),
      ),
    taskCard: (command) =>
      client.mutation(api.taskCards.save, requestedCommand(command)),
    attachTaskEvidence: async (taskCardUuid, category, file) =>
      client.action(
        api.taskCards.upload,
        inProgram({ taskCardUuid, category, ...(await readFileFields(file)) }),
      ),
    removeTaskEvidence: (id) =>
      client.mutation(
        api.taskCards.removeEvidence,
        inProgram({ id: id as Id<"taskEvidence"> }),
      ),
  } satisfies Partial<Backend>;
}

function bindFlightCalls(client: ConvexReactClient) {
  return {
    submit: (operation) =>
      client.mutation(api.operations.submit, { operation }),
    flightTypes: ({ command, version }) =>
      client.mutation(api.flightTypes.change, {
        command: JSON.stringify(command),
        version,
      }),
    resolve: (uuid, resolution) =>
      client.mutation(
        api.operations.resolveDiscrepancy,
        inProgram(requested({ uuid, resolution })),
      ),
    deferDiscrepancy: (command) =>
      client.mutation(
        api.operations.deferDiscrepancy,
        requestedCommand(command),
      ),
    saveDiscrepancyParts: (uuid, version, parts) =>
      client.mutation(api.operations.saveDiscrepancyParts, {
        uuid,
        version,
        ...programCommand(parts),
        requestUuid: crypto.randomUUID(),
      }),
    review: (uuid, decision, reason, input) =>
      client.mutation(
        api.operations.reviewFlight,
        inProgram(requested({ uuid, decision, reason, input })),
      ),
    savePlan: (command) =>
      client.mutation(api.flightPlans.save, requestedCommand(command)),
    engineTrends: (aircraftUuid) =>
      client.query(api.engineTrends.list, inProgram({ aircraftUuid })),
    engineTrend: (aircraftUuid, command) =>
      client.mutation(api.engineTrends.execute, {
        aircraftUuid,
        ...requestedCommand(command),
      }),
  } satisfies Partial<Backend>;
}

function bindAircraftCalls(client: ConvexReactClient) {
  return {
    fleet: (command) =>
      client.mutation(api.fleet.save, programCommand(command)),
    uploadAircraftPhoto: async (aircraftUuid, file) =>
      client.action(api.aircraftPhotos.upload, {
        ...inProgram({ aircraftUuid }),
        type: file.type,
        bytes: await file.arrayBuffer(),
      }),
    removeAircraftPhoto: (aircraftUuid) =>
      client.mutation(api.aircraftPhotos.remove, inProgram({ aircraftUuid })),
    uploadAircraftFile: async (aircraftUuid, category, file, link) =>
      client.action(
        api.aircraftFiles.upload,
        inProgram({
          aircraftUuid,
          category,
          ...link,
          ...(await readFileFields(file)),
        }),
      ),
    archiveAircraftFile: (id, reason) =>
      client.mutation(
        api.aircraftFiles.archive,
        inProgram({ id: id as Id<"aircraftFiles">, reason }),
      ),
    fileLinks: (files) => openFiles(client, files),
  } satisfies Partial<Backend>;
}

function bindTrackingCalls(client: ConvexReactClient) {
  return {
    trackingLocate: (aircraftUuid) =>
      client.action(api.tracking.locate, inProgram({ aircraftUuid })),
    trackingRoute: (flightUuid) =>
      client.action(api.tracking.route, inProgram({ flightUuid })),
    trackingRefresh: (aircraftUuids) =>
      client.action(api.trackingFleet.refresh, inProgram({ aircraftUuids })),
    trackingFleet: () => client.query(api.trackingFleet.positions, {}),
    updateTrackingKey: (input) =>
      client.action(api.trackingSettings.replaceKey, input),
    saveTrackingSettings: (settings) =>
      client.mutation(api.trackingSettings.saveSettings, { settings }),
  } satisfies Partial<Backend>;
}

function bindAssistantCalls(client: ConvexReactClient) {
  return {
    askAssistant: (question, history) =>
      client.action(
        api.assistant.ask,
        inProgram({ question, history: [...history] }),
      ),
    assistantStatus: () => client.query(api.assistantSettings.status, {}),
    assistantAvailability: () =>
      client.query(api.assistantSettings.availability, {}),
    saveAssistantSettings: (settings) =>
      client.mutation(api.assistantSettings.saveSettings, { settings }),
    updateAssistantKey: (input) =>
      client.action(api.assistantSettings.replaceKey, input),
  } satisfies Partial<Backend>;
}

function bindMcpCalls(client: ConvexReactClient) {
  return {
    mcpConnections: () => client.query(api.mcpTokens.list, {}),
    createMcpToken: (name) => client.action(api.mcpTokens.create, { name }),
    revokeMcpToken: (id) => client.mutation(api.mcpTokens.revoke, { id }),
    mcpSettings: () => client.query(api.mcpSettings.status, {}),
    saveMcpSettings: (input) => client.mutation(api.mcpSettings.save, input),
  } satisfies Partial<Backend>;
}

function bindPasswordCalls(client: ConvexReactClient) {
  return {
    // Convex answers a void action with null.
    changeMyPassword: async (currentPassword, newPassword) => {
      await client.action(api.passwordChange.changeMyPassword, {
        currentPassword,
        newPassword,
      });
    },
  } satisfies Partial<Backend>;
}

function bindProgramCalls(client: ConvexReactClient) {
  return {
    selectProgram: (programUuid) =>
      client.mutation(api.programs.select, { programUuid }),
    transferProgram: (input) =>
      client.mutation(api.programs.transfer, inProgram(requested(input))),
    updateProgramAccess: (userId, programUuid, groupIds, remove) =>
      client.mutation(api.programUsers.updateAccess, {
        userId: userId as Id<"users">,
        programUuid,
        groupIds: groupIds as Id<"groups">[],
        remove,
      }),
    addExistingProgramUser: (email, programUuid, groupIds) =>
      client.mutation(api.programUsers.addExisting, {
        email,
        programUuid,
        groupIds: groupIds as Id<"groups">[],
      }),
    createProgramUser: (email, name, password, programUuid, groupIds) =>
      client.action(api.programUsers.create, {
        email,
        name,
        password,
        programUuid,
        groupIds: groupIds as Id<"groups">[],
      }),
  } satisfies Partial<Backend>;
}

function bindAccountCalls(client: ConvexReactClient) {
  return {
    createUser: (email, name, password) =>
      client.action(api.admin.createUser, { email, name, password }),
    updateUser: (user) =>
      client.mutation(api.admin.updateUser, {
        id: user.id as Id<"users">,
        name: user.name,
        certificationsPayload:
          user.certifications === undefined
            ? undefined
            : JSON.stringify(user.certifications),
        active: user.active,
        isAdmin: user.isAdmin,
        groupIds: user.groupIds as Id<"groups">[],
      }),
    resetPassword: (id, password) =>
      client.action(api.admin.resetPassword, {
        id: id as Id<"users">,
        password,
      }),
  } satisfies Partial<Backend>;
}

function bindCredentialCalls(client: ConvexReactClient) {
  return {
    saveLogbookPhrases: (phrases) =>
      client.mutation(api.admin.saveLogbookPhrases, { phrases }),
    saveReleaseStatements: (statements) =>
      client.mutation(api.admin.saveReleaseStatements, { statements }),
    saveCertifications: (userId, certifications) =>
      client.mutation(api.certifications.save, {
        userId: userId as Id<"users">,
        payload: JSON.stringify(certifications),
      }),
    certificatesAwaitingApproval: () =>
      client.query(api.certifications.awaitingApproval, inProgram({})),
    approveCertificate: (userId, certificate) =>
      client.mutation(
        api.certifications.approve,
        inProgram({
          userId: userId as Id<"users">,
          certificate: JSON.stringify(certificate),
        }),
      ),
    certificationFiles: (userId) =>
      client.query(api.certifications.list, { userId: userId as Id<"users"> }),
    uploadCertification: async (userId, kind, file) =>
      client.action(api.certifications.upload, {
        userId: userId as Id<"users">,
        kind,
        ...(await readFileFields(file)),
      }),
    certificationFileUrl: async (id) => {
      const [link] = await openFiles(client, [
        { kind: "certificationFile", id },
      ]);
      return link?.url ?? null;
    },
    deleteCertificationFile: (id) =>
      client.mutation(api.certifications.remove, {
        id: id as Id<"certificationFiles">,
      }),
  } satisfies Partial<Backend>;
}

function bindSettingCalls(client: ConvexReactClient) {
  return {
    saveOrganization: ({ organization, version, reason }) =>
      client.mutation(api.organization.save, {
        organization: JSON.stringify(organization),
        version,
        reason,
      }),
    organizationRecord: () => client.query(api.organization.get, {}),
    branding: ({ command, version, reason }) =>
      client.mutation(api.branding.command, {
        command: JSON.stringify(command),
        version,
        reason,
      }),
    brandingRecord: () => client.query(api.branding.get, {}),
    brandingImages: () => client.query(api.branding.images, {}),
    removeBrandingImage: ({ assetId, reason, version }) =>
      client.mutation(api.branding.removeImage, {
        assetId: assetId as Id<"brandingAssets">,
        reason,
        version,
      }),
    uploadBrandingImages: async ({ kind, files, version, source }) =>
      client.action(api.branding.upload, {
        kind,
        files: await Promise.all(
          files.map(async (f) => ({
            type: f.type,
            bytes: await f.arrayBuffer(),
          })),
        ),
        version,
        source,
      }),
    setRecordsTimeZone: ({ timeZone, reason, version }) =>
      client.mutation(api.recordsTimeZone.set, { timeZone, reason, version }),
    legalText: (kind) => client.query(api.legalTexts.published, { kind }),
    legalVersions: (kind) => client.query(api.legalTexts.versions, { kind }),
    publishLegalText: (input) => client.mutation(api.legalTexts.publish, input),
    emailSettings: () => client.query(api.emailSettings.status, {}),
    saveEmailSettings: (input) => client.action(api.emailSettings.save, input),
    sendTestEmail: () => client.action(api.emailSettings.sendTest, {}),
    removeEmailSettings: (version) =>
      client.mutation(api.emailSettings.remove, { version }),
    gettingStartedFacts: () => client.query(api.gettingStarted.facts, {}),
    setGettingStartedHidden: (input) =>
      client.mutation(api.gettingStarted.setHidden, input),
  } satisfies Partial<Backend>;
}

function bindGroupCalls(client: ConvexReactClient) {
  return {
    groupAccessReview: () => client.query(api.groupAudit.groupsToReview, {}),
    previewGroupDeletion: (id) =>
      client.query(
        api.groupDeletion.preview,
        inProgram({ id: id as Id<"groups"> }),
      ),
    deleteGroup: (id, expected) =>
      client.mutation(
        api.groupDeletion.remove,
        inProgram({ id: id as Id<"groups">, expected }),
      ),
    saveGroup: (group) =>
      client.mutation(api.admin.saveGroup, {
        ...group,
        id: group.id as Id<"groups"> | undefined,
      }),
  } satisfies Partial<Backend>;
}

function bindHistoryCalls(client: ConvexReactClient) {
  return {
    auditPage: (request) =>
      client.query(api.auditHistory.page, inProgram(request)),
    auditSummary: (period) =>
      client.query(api.auditHistory.summary, inProgram(period)),
    historyPage: (request) => queryHistoryPage(client, request),
    workOrderHistory: (uuid) =>
      client.query(api.history.workOrder, inProgram({ uuid })),
    flightsInRange: (request) =>
      client.query(api.history.flightsInRange, inProgram(request)),
    historyRecords: (request) =>
      client.query(api.history.records, inProgram(request)),
    costReport: (request) =>
      client.query(api.history.costReport, inProgram(request)),
    alertReads: (programUuid) =>
      client.query(api.alerts.readKeys, { programUuid }),
    markAlertsRead: (programUuid, keys, all) =>
      client.mutation(api.alerts.markRead, { programUuid, keys, all }),
    forgetAlertReads: (programUuid, keys) =>
      client.mutation(api.alerts.forgetRead, { programUuid, keys }),
    setAlertEmails: (enabled) =>
      client.mutation(api.alerts.setEmailPreference, { enabled }),
    setUrgentAlertEmails: (enabled) =>
      client.mutation(api.urgentAlerts.setUrgentEmailPreference, { enabled }),
    alertEmailEnabled: () => client.query(api.alerts.emailEnabled, {}),
    expiringDate: (command) =>
      client.mutation(api.expiringItems.save, requestedCommand(command)),
    pushPublicKey: () => client.query(api.pushSubscriptions.publicKey, {}),
    subscribePush: (input) =>
      client.mutation(api.pushSubscriptions.subscribe, inProgram(input)),
    unsubscribePush: (endpoint) =>
      client.mutation(
        api.pushSubscriptions.unsubscribe,
        inProgram({ endpoint }),
      ),
    pushDeviceHeld: (endpoint) =>
      client.query(api.pushSubscriptions.held, { endpoint }),
    latestOffsiteCopy: () => client.query(api.backups.latestOffsiteCopy, {}),
  } satisfies Partial<Backend>;
}

// Each list is its own query; the request's kind picks it.
function queryHistoryPage(
  client: ConvexReactClient,
  request: HistoryPageRequest,
): Promise<HistoryPage> {
  if (request.kind === "flights") {
    const { kind: _flights, ...page } = request;
    return client.query(api.history.flights, inProgram(page));
  }
  if (request.kind === "partsRequests") {
    const { kind: _requests, ...page } = request;
    return client.query(api.history.partsRequests, inProgram(page));
  }
  if (request.kind === "purchaseOrders") {
    const { kind: _orders, ...page } = request;
    return client.query(api.history.purchaseOrders, inProgram(page));
  }
  const { kind, ...page } = request;
  return client.query(api.history[kind], inProgram(page));
}

// The program is read once, before any upload, so the ticket and the finish
// step name the same program.
async function uploadManual(
  client: ConvexReactClient,
  input: ManualInput,
  file: File,
): Promise<unknown> {
  const programUuid = readActiveProgram();
  const sha256 = await hashFileBase64(file);
  const { ticket, url } = await client.mutation(api.manuals.beginUpload, {
    payload: JSON.stringify(input),
    sha256,
    programUuid,
  });
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/pdf" },
    body: file,
  });
  if (!response.ok) throw new Error("Manual upload failed. Please try again.");
  const { storageId } = (await response.json()) as {
    storageId: Id<"_storage">;
  };
  return client.action(api.manuals.finishUpload, {
    ticket,
    storageId,
    programUuid,
  });
}

async function hashFileBase64(file: File): Promise<string> {
  const hash = new Uint8Array(
    await crypto.subtle.digest("SHA-256", await file.arrayBuffer()),
  );
  let binary = "";
  for (const byte of hash) binary += String.fromCharCode(byte);
  return btoa(binary);
}

// By name, as api.fileLinks.links will name it once convex/_generated is next
// regenerated against a deployment.
const FILE_LINKS = makeFunctionReference<
  "mutation",
  { programUuid?: string; files: FileRef[] },
  (FileLink | null)[]
>("fileLinks:links");

function openFiles(client: ConvexReactClient, files: FileRef[]) {
  return client.mutation(FILE_LINKS, inProgram({ files }));
}

function readActiveProgram(): string | undefined {
  return useWorkspace.getState().snapshot?.activeProgramUuid;
}

function inProgram<T extends object>(fields: T) {
  return { ...fields, programUuid: readActiveProgram() };
}

function programCommand(command: unknown) {
  return inProgram({ payload: JSON.stringify(command) });
}

// One request id per call, which the Convex client resends unchanged if it
// retries the mutation; an id the caller chose for its intent is kept.
function requested<T extends object>(fields: T & { requestUuid?: string }) {
  return { ...fields, requestUuid: fields.requestUuid ?? crypto.randomUUID() };
}

function requestedCommand<T extends object>(
  command: T & { requestUuid?: string },
) {
  return programCommand(requested(command));
}

async function readFileFields(file: File) {
  return { name: file.name, type: file.type, bytes: await file.arrayBuffer() };
}
