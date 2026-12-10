/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as access from "../access.js";
import type * as accountGuards from "../accountGuards.js";
import type * as addressVerification from "../addressVerification.js";
import type * as admin from "../admin.js";
import type * as aircraftFiles from "../aircraftFiles.js";
import type * as aircraftPhotos from "../aircraftPhotos.js";
import type * as aircraftSpruce from "../aircraftSpruce.js";
import type * as aircraftSpruceActions from "../aircraftSpruceActions.js";
import type * as airworthiness from "../airworthiness.js";
import type * as alerts from "../alerts.js";
import type * as assistant from "../assistant.js";
import type * as assistantAdapter from "../assistantAdapter.js";
import type * as assistantAnthropic from "../assistantAnthropic.js";
import type * as assistantFetch from "../assistantFetch.js";
import type * as assistantOpenAi from "../assistantOpenAi.js";
import type * as assistantRound from "../assistantRound.js";
import type * as assistantSettings from "../assistantSettings.js";
import type * as assistantStore from "../assistantStore.js";
import type * as assistantTools from "../assistantTools.js";
import type * as assistantUsage from "../assistantUsage.js";
import type * as attachments from "../attachments.js";
import type * as audit from "../audit.js";
import type * as auditHistory from "../auditHistory.js";
import type * as auditMerge from "../auditMerge.js";
import type * as auth from "../auth.js";
import type * as authCleanup from "../authCleanup.js";
import type * as backups from "../backups.js";
import type * as branding from "../branding.js";
import type * as breakGlass from "../breakGlass.js";
import type * as certifications from "../certifications.js";
import type * as checklists from "../checklists.js";
import type * as collections from "../collections.js";
import type * as componentTemplates from "../componentTemplates.js";
import type * as costLedger from "../costLedger.js";
import type * as costs from "../costs.js";
import type * as crons from "../crons.js";
import type * as defaultGroups from "../defaultGroups.js";
import type * as emailSettings from "../emailSettings.js";
import type * as engineTrends from "../engineTrends.js";
import type * as expiringItems from "../expiringItems.js";
import type * as faa from "../faa.js";
import type * as faaCredentials from "../faaCredentials.js";
import type * as faaDrs from "../faaDrs.js";
import type * as faaSearch from "../faaSearch.js";
import type * as fileColumns from "../fileColumns.js";
import type * as fileLinks from "../fileLinks.js";
import type * as fileSweep from "../fileSweep.js";
import type * as fileTokens from "../fileTokens.js";
import type * as fleet from "../fleet.js";
import type * as flightPlans from "../flightPlans.js";
import type * as flightTotals from "../flightTotals.js";
import type * as flightTypes from "../flightTypes.js";
import type * as gettingStarted from "../gettingStarted.js";
import type * as groupAudit from "../groupAudit.js";
import type * as groupDeletion from "../groupDeletion.js";
import type * as history from "../history.js";
import type * as historyScan from "../historyScan.js";
import type * as historyWindow from "../historyWindow.js";
import type * as http from "../http.js";
import type * as inspectionTemplates from "../inspectionTemplates.js";
import type * as installProfile from "../installProfile.js";
import type * as inventoryFiles from "../inventoryFiles.js";
import type * as legalTexts from "../legalTexts.js";
import type * as mailer from "../mailer.js";
import type * as management from "../management.js";
import type * as manuals from "../manuals.js";
import type * as mcp from "../mcp.js";
import type * as mcpProtocol from "../mcpProtocol.js";
import type * as mcpSettings from "../mcpSettings.js";
import type * as mcpTokens from "../mcpTokens.js";
import type * as memberships from "../memberships.js";
import type * as migrations from "../migrations.js";
import type * as operations from "../operations.js";
import type * as organization from "../organization.js";
import type * as partsRequests from "../partsRequests.js";
import type * as passwordChange from "../passwordChange.js";
import type * as poFiles from "../poFiles.js";
import type * as programContext from "../programContext.js";
import type * as programUsers from "../programUsers.js";
import type * as programs from "../programs.js";
import type * as publicHttp from "../publicHttp.js";
import type * as purchaseOrders from "../purchaseOrders.js";
import type * as purchasingKeys from "../purchasingKeys.js";
import type * as purchasingPages from "../purchasingPages.js";
import type * as push from "../push.js";
import type * as pushSubscriptions from "../pushSubscriptions.js";
import type * as rateLimits from "../rateLimits.js";
import type * as recordNumbers from "../recordNumbers.js";
import type * as recordsDay from "../recordsDay.js";
import type * as recordsTimeZone from "../recordsTimeZone.js";
import type * as recordsZone from "../recordsZone.js";
import type * as recurringParts from "../recurringParts.js";
import type * as runCommand from "../runCommand.js";
import type * as sampleDocuments from "../sampleDocuments.js";
import type * as sampleProgram from "../sampleProgram.js";
import type * as savedAddresses from "../savedAddresses.js";
import type * as secrets from "../secrets.js";
import type * as secretsMigration from "../secretsMigration.js";
import type * as settingVersions from "../settingVersions.js";
import type * as setupCode from "../setupCode.js";
import type * as spruceHttp from "../spruceHttp.js";
import type * as storageReferences from "../storageReferences.js";
import type * as taskCards from "../taskCards.js";
import type * as taskImports from "../taskImports.js";
import type * as tracking from "../tracking.js";
import type * as trackingBudget from "../trackingBudget.js";
import type * as trackingFetch from "../trackingFetch.js";
import type * as trackingFleet from "../trackingFleet.js";
import type * as trackingGuards from "../trackingGuards.js";
import type * as trackingRetention from "../trackingRetention.js";
import type * as trackingSettings from "../trackingSettings.js";
import type * as trackingSnapshot from "../trackingSnapshot.js";
import type * as urgentAlerts from "../urgentAlerts.js";
import type * as userErrors from "../userErrors.js";
import type * as validators from "../validators.js";
import type * as webPushProtocol from "../webPushProtocol.js";
import type * as windowedPurchasing from "../windowedPurchasing.js";
import type * as workOrderCopies from "../workOrderCopies.js";
import type * as workOrders from "../workOrders.js";
import type * as workingSet from "../workingSet.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  access: typeof access;
  accountGuards: typeof accountGuards;
  addressVerification: typeof addressVerification;
  admin: typeof admin;
  aircraftFiles: typeof aircraftFiles;
  aircraftPhotos: typeof aircraftPhotos;
  aircraftSpruce: typeof aircraftSpruce;
  aircraftSpruceActions: typeof aircraftSpruceActions;
  airworthiness: typeof airworthiness;
  alerts: typeof alerts;
  assistant: typeof assistant;
  assistantAdapter: typeof assistantAdapter;
  assistantAnthropic: typeof assistantAnthropic;
  assistantFetch: typeof assistantFetch;
  assistantOpenAi: typeof assistantOpenAi;
  assistantRound: typeof assistantRound;
  assistantSettings: typeof assistantSettings;
  assistantStore: typeof assistantStore;
  assistantTools: typeof assistantTools;
  assistantUsage: typeof assistantUsage;
  attachments: typeof attachments;
  audit: typeof audit;
  auditHistory: typeof auditHistory;
  auditMerge: typeof auditMerge;
  auth: typeof auth;
  authCleanup: typeof authCleanup;
  backups: typeof backups;
  branding: typeof branding;
  breakGlass: typeof breakGlass;
  certifications: typeof certifications;
  checklists: typeof checklists;
  collections: typeof collections;
  componentTemplates: typeof componentTemplates;
  costLedger: typeof costLedger;
  costs: typeof costs;
  crons: typeof crons;
  defaultGroups: typeof defaultGroups;
  emailSettings: typeof emailSettings;
  engineTrends: typeof engineTrends;
  expiringItems: typeof expiringItems;
  faa: typeof faa;
  faaCredentials: typeof faaCredentials;
  faaDrs: typeof faaDrs;
  faaSearch: typeof faaSearch;
  fileColumns: typeof fileColumns;
  fileLinks: typeof fileLinks;
  fileSweep: typeof fileSweep;
  fileTokens: typeof fileTokens;
  fleet: typeof fleet;
  flightPlans: typeof flightPlans;
  flightTotals: typeof flightTotals;
  flightTypes: typeof flightTypes;
  gettingStarted: typeof gettingStarted;
  groupAudit: typeof groupAudit;
  groupDeletion: typeof groupDeletion;
  history: typeof history;
  historyScan: typeof historyScan;
  historyWindow: typeof historyWindow;
  http: typeof http;
  inspectionTemplates: typeof inspectionTemplates;
  installProfile: typeof installProfile;
  inventoryFiles: typeof inventoryFiles;
  legalTexts: typeof legalTexts;
  mailer: typeof mailer;
  management: typeof management;
  manuals: typeof manuals;
  mcp: typeof mcp;
  mcpProtocol: typeof mcpProtocol;
  mcpSettings: typeof mcpSettings;
  mcpTokens: typeof mcpTokens;
  memberships: typeof memberships;
  migrations: typeof migrations;
  operations: typeof operations;
  organization: typeof organization;
  partsRequests: typeof partsRequests;
  passwordChange: typeof passwordChange;
  poFiles: typeof poFiles;
  programContext: typeof programContext;
  programUsers: typeof programUsers;
  programs: typeof programs;
  publicHttp: typeof publicHttp;
  purchaseOrders: typeof purchaseOrders;
  purchasingKeys: typeof purchasingKeys;
  purchasingPages: typeof purchasingPages;
  push: typeof push;
  pushSubscriptions: typeof pushSubscriptions;
  rateLimits: typeof rateLimits;
  recordNumbers: typeof recordNumbers;
  recordsDay: typeof recordsDay;
  recordsTimeZone: typeof recordsTimeZone;
  recordsZone: typeof recordsZone;
  recurringParts: typeof recurringParts;
  runCommand: typeof runCommand;
  sampleDocuments: typeof sampleDocuments;
  sampleProgram: typeof sampleProgram;
  savedAddresses: typeof savedAddresses;
  secrets: typeof secrets;
  secretsMigration: typeof secretsMigration;
  settingVersions: typeof settingVersions;
  setupCode: typeof setupCode;
  spruceHttp: typeof spruceHttp;
  storageReferences: typeof storageReferences;
  taskCards: typeof taskCards;
  taskImports: typeof taskImports;
  tracking: typeof tracking;
  trackingBudget: typeof trackingBudget;
  trackingFetch: typeof trackingFetch;
  trackingFleet: typeof trackingFleet;
  trackingGuards: typeof trackingGuards;
  trackingRetention: typeof trackingRetention;
  trackingSettings: typeof trackingSettings;
  trackingSnapshot: typeof trackingSnapshot;
  urgentAlerts: typeof urgentAlerts;
  userErrors: typeof userErrors;
  validators: typeof validators;
  webPushProtocol: typeof webPushProtocol;
  windowedPurchasing: typeof windowedPurchasing;
  workOrderCopies: typeof workOrderCopies;
  workOrders: typeof workOrders;
  workingSet: typeof workingSet;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {};
