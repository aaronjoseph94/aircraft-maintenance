/**
 * Responsibility: The demo's workspace view of its full fictional snapshot,
 *   through the retention window and with the install profile, and its
 *   history reads: older pages, one work order, records by uuid, flights
 *   over a span and the cost report.
 * Layer: Data. Browser only; no Convex server, no React.
 * Dependencies: ./backend (types), ./demoSettings, ./demoTracking,
 *   src/domain (retention, historyReads, costs/costReport, programs, model).
 *
 * Each read scopes the full snapshot as the server's workspace query does,
 * then runs the domain function the server's queries are tested against
 * (ADR-0013), so the demo pages what a live program would.
 */
import type { Backend } from "./backend";
import { demoInstallProfile } from "./demoSettings";
import { historyPage, workspaceWindow } from "../domain/retention";
import { withDemoTracking } from "./demoTracking";
import {
  flightRange,
  lookupRecords,
  workOrderHistory,
} from "../domain/historyReads";
import { snapshotCostReport } from "../domain/costs/costReport";
import { scopedSnapshot } from "../domain/programs";
import type { Snapshot } from "../domain/model";

/** The Backend members that read history beyond the workspace. */
export type HistoryCalls = Pick<
  Backend,
  | "historyPage"
  | "workOrderHistory"
  | "flightsInRange"
  | "historyRecords"
  | "costReport"
>;

/**
 * The workspace the demo shows from its full snapshot, as the server's
 * workspace query builds it: scoped, with history narrowed to the retention
 * window (workspaceWindow, ADR-0013). Older records load through
 * {@link demoHistoryCalls}. The demo has no profile query, so the view also
 * carries what the server's would answer.
 *
 * @param full - The full, unscoped demo snapshot.
 * @param now - The current time, in milliseconds.
 * @returns The view, for every role with `installProfile` built from the
 *   demo's setting versions, the demo's branding images, and without
 *   `settingVersions` or `brandingAssets`.
 */
export function demoWorkspaceView(full: Snapshot, now = Date.now()): Snapshot {
  // The server's snapshot holds no setting versions or image records, which
  // name who saved each setting or uploaded each image, but scoping passes a
  // field it does not know through, so they are dropped here. The profile
  // and the branding images are added after the window because the owner
  // and board whitelists drop them.
  const {
    settingVersions: _versions,
    brandingAssets: _assets,
    ...view
  } = workspaceWindow(withDemoTracking(full, now), now);
  return {
    ...view,
    installProfile: demoInstallProfile(full),
    brandingFiles: full.brandingFiles,
  };
}

/**
 * The demo's history reads over its full snapshot.
 *
 * @param readFull - Reads the full, unscoped demo snapshot.
 * @returns The members; each throws the domain's Rejection unchanged, as the
 *   server's refusal would read.
 */
export function demoHistoryCalls(
  readFull: () => Promise<Snapshot>,
): HistoryCalls {
  const readScoped = async () => scopedSnapshot(await readFull());
  return {
    historyPage: async (request) =>
      historyPage(await readScoped(), request, Date.now()),
    workOrderHistory: async (uuid) =>
      workOrderHistory(await readScoped(), uuid),
    flightsInRange: async (request) => flightRange(await readScoped(), request),
    historyRecords: async (request) =>
      lookupRecords(await readScoped(), request),
    costReport: async (request) =>
      snapshotCostReport(await readScoped(), request),
  };
}
