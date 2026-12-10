/**
 * Responsibility: What each public Convex function answers a signed-in member
 *   who holds no permission group, recorded from the code before board groups
 *   were retired (ADR-0026).
 * Layer: Test. Fixture for convex-test suites; never shipped in the build.
 * Dependencies: none.
 *
 * A retired board group grants nothing, so its only member must get these
 * same answers. The table is data, not a rule: it is the answer a member in
 * Flight Program B gets for each call convex/tenantIsolation.test.ts aims at
 * Flight Program A.
 */

/** The refusal of every call that needs a Flight Program the caller lacks. */
export const PROGRAM_DENIED = "Flight Program permission denied.";
const PROGRAM_CHANGED =
  "Flight Program changed. Reopen the form in the correct program.";
const PROGRAM_ACCESS_DENIED = "Flight Program access denied.";
const PROGRAM_ADMIN_REQUIRED =
  "Administrator permission required for this Flight Program.";
const ADMIN_REQUIRED = "Administrator permission required.";
const LICENSE_OWNER_ONLY =
  "Only the account owner or an administrator may access license records.";
const LICENSE_COPY_MISSING = "License copy not found.";

/**
 * The refusal each call meets, as its message and the functions that meet it
 * (`module:name`). A function appears once: every case that calls it is
 * refused with the same message.
 */
export const NO_GROUP_REFUSALS: Readonly<Record<string, readonly string[]>> = {
  [PROGRAM_DENIED]: [
    "addressVerification:lookup",
    "aircraftFiles:archive",
    "aircraftFiles:upload",
    "aircraftPhotos:remove",
    "aircraftPhotos:upload",
    "aircraftSpruce:disconnect",
    "aircraftSpruce:orders",
    "aircraftSpruce:status",
    "aircraftSpruceActions:link",
    "aircraftSpruceActions:refresh",
    "aircraftSpruceActions:search",
    "aircraftSpruceActions:sync",
    "airworthiness:save",
    "alerts:forgetRead",
    "alerts:markRead",
    "alerts:readKeys",
    "assistant:ask",
    "auditHistory:page",
    "auditHistory:summary",
    "certifications:approve",
    "certifications:awaitingApproval",
    "checklists:save",
    "componentTemplates:apply",
    "componentTemplates:save",
    "costs:execute",
    "engineTrends:execute",
    "engineTrends:list",
    "expiringItems:save",
    "faa:command",
    "faaSearch:search",
    "fleet:save",
    "flightPlans:save",
    "groupDeletion:preview",
    "groupDeletion:remove",
    "history:costReport",
    "history:discrepancies",
    "history:flightPlans",
    "history:flights",
    "history:flightsInRange",
    "history:partsRequests",
    "history:purchaseOrders",
    "history:records",
    "history:workOrder",
    "history:workOrders",
    "inspectionTemplates:activate",
    "inspectionTemplates:remove",
    "inspectionTemplates:save",
    "inventoryFiles:remove",
    "inventoryFiles:upload",
    "management:execute",
    "manuals:beginUpload",
    "manuals:edit",
    "manuals:finishUpload",
    "manuals:rename",
    "manuals:setApplicability",
    "operations:deferDiscrepancy",
    "operations:resolveDiscrepancy",
    "operations:reviewFlight",
    "operations:saveDiscrepancyParts",
    "operations:submit",
    "partsRequests:execute",
    "poFiles:remove",
    "poFiles:upload",
    "programUsers:addExisting",
    "programUsers:create",
    "programUsers:updateAccess",
    "programs:transfer",
    "purchaseOrders:execute",
    "purchaseOrders:files",
    "pushSubscriptions:subscribe",
    "pushSubscriptions:unsubscribe",
    "savedAddresses:list",
    "savedAddresses:save",
    "taskCards:removeEvidence",
    "taskCards:save",
    "taskCards:upload",
    "taskImports:save",
    "workOrderCopies:resume",
    "workOrders:removeFile",
    "workOrders:save",
    "workOrders:upload",
  ],
  [PROGRAM_CHANGED]: [
    "fileLinks:links",
    "tracking:locate",
    "tracking:route",
    "trackingFleet:refresh",
  ],
  [PROGRAM_ACCESS_DENIED]: ["programs:select"],
  [PROGRAM_ADMIN_REQUIRED]: ["admin:saveGroup"],
  [LICENSE_OWNER_ONLY]: [
    "certifications:list",
    "certifications:save",
    "certifications:upload",
  ],
  [LICENSE_COPY_MISSING]: ["certifications:remove"],
  [ADMIN_REQUIRED]: [
    "addressVerification:setKey",
    "addressVerification:status",
    "admin:createUser",
    "admin:resetPassword",
    "admin:updateUser",
    "assistantSettings:replaceKey",
    "assistantSettings:saveSettings",
    "assistantSettings:status",
    "backups:latestOffsiteCopy",
    "branding:command",
    "branding:images",
    "branding:removeImage",
    "branding:upload",
    "defaultGroups:initialize",
    "emailSettings:remove",
    "emailSettings:save",
    "emailSettings:sendTest",
    "emailSettings:status",
    "faaCredentials:replace",
    "flightTypes:change",
    "gettingStarted:facts",
    "gettingStarted:setHidden",
    "groupAudit:groupsToReview",
    "mcpSettings:save",
    "mcpSettings:status",
    "organization:get",
    "organization:save",
    "recordsTimeZone:set",
    "trackingSettings:replaceKey",
    "trackingSettings:saveSettings",
  ],
};

/**
 * The calls that answer a member with no group instead of refusing them, as
 * `module:name`: the member's own empty snapshot and the fleet positions of
 * a program they cannot read (an empty list).
 */
export const NO_GROUP_ANSWERS = [
  "operations:snapshot",
  "trackingFleet:positions",
] as const;
