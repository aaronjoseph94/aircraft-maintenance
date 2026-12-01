/**
 * Responsibility: Tells the user the install's settings changed: Reload now
 *   when it can apply, else why it waits, with a held device's way out.
 * Layer: UI. A workspace notice over module state; the adoption rules stay
 *   in src/data/installConfig.ts.
 * Dependencies: react, src/data (store, installConfig, local,
 *   pendingEntries), src/domain/installConfig.ts (types), ./design,
 *   ./installReload, ./StrandedWork, ./ui.
 *
 * A new backend is adopted only by a start after Reload now, online, with
 * nothing left waiting (ADR-0016), so the notice offers Reload now only when
 * that start can adopt; otherwise it says what holds the change, and Reload
 * now would only loop.
 */
import "../styles/installNotice.css";
import { useSyncExternalStore } from "react";
import { useWorkspace, type Workspace } from "../data/store";
import {
  classifyChange,
  defaultInstallConfigDeps,
  type WaitingChange,
} from "../data/installConfig";
import { UNKNOWN_NAMESPACE } from "../data/local";
import {
  allPendingEntriesFile,
  ownEntries,
  pendingEntriesFile,
} from "../data/pendingEntries";
import type { InstallConfig } from "../domain/installConfig";
import { NoticeBar, type Tone } from "./design";
import { reloadForInstallChange, takeUnfinishedReload } from "./installReload";
import {
  StrandedNotice,
  useStrandedReport,
  type StrandedReport,
} from "./StrandedWork";
import { download } from "./ui";

/** A changed install config that waits for a start (installConfig.ts). */
export interface InstallRestart {
  next: InstallConfig;
  /** It moves the device to another backend (outbox namespace). */
  namespaceChange: boolean;
  /** Why the start kept it waiting; absent when a refresh found it. */
  reason?: WaitingChange["reason"];
}

const READY_LINE = "This install's settings changed. Reload to apply.";
const WINDOWS_LINE =
  "Save any open form first. Other open windows of the app reload too, or pause until you reload them.";

type Offered = InstallRestart & { unfinished: boolean };
interface NoticeState {
  offered: Offered | null;
  reloading: boolean;
  /** The entries the administrator exported in this page load. */
  exported: ReadonlySet<string> | null;
}
type View =
  | { kind: "ready" | "offline" | "unknown" | "cannot-store" }
  | { kind: "held"; own: number; others: number; flights: number };
type Viewer = { ws: Workspace; canMove: boolean; reloading: boolean };

const TONES: Record<View["kind"], Tone> = {
  ready: "blue",
  offline: "neutral",
  held: "warn",
  unknown: "warn",
  "cannot-store": "warn",
};

let state: NoticeState = { offered: null, reloading: false, exported: null };
let unfinishedTaken = false;
const listeners = new Set<() => void>();

/**
 * Shows that the install's settings changed and wait for a start. A refresh
 * that finds the change a start already reported keeps what that start said.
 * The first change a start reports also reads, once per page load, whether
 * the last Reload now ended unfinished.
 *
 * @param change - The start's `waiting`, or a refresh's `restart` change.
 */
export function offerInstallRestart(change: InstallRestart): void {
  const shown = state.offered;
  const again =
    shown !== null &&
    change.reason === undefined &&
    classifyChange(shown.next, change.next) === "same";
  if (again) return;
  const { next, namespaceChange, reason } = change;
  const unfinished = reason !== undefined && takeUnfinishedOnce();
  update({ offered: { next, namespaceChange, reason, unfinished } });
}

/** Hides the notice: the server no longer serves the change. */
export function withdrawInstallRestart(): void {
  update({ offered: null });
}

/**
 * The install settings notice, then the notice about work an earlier server
 * left on this device. Reload now is disabled while it runs, which can take
 * several seconds.
 *
 * @returns The notices; nothing for a change while none is offered.
 */
export function InstallSettingsNotice() {
  return (
    <>
      <RestartNotice />
      <StrandedNotice />
    </>
  );
}

function RestartNotice() {
  const notice = useSyncExternalStore(subscribe, readState, readState);
  const ws = useWorkspace();
  const report = useStrandedReport();
  const change = notice.offered;
  if (change === null) return null;
  const view = viewOf(change, ws, report);
  const viewer = {
    ws,
    canMove: canMove(view, ws, notice.exported),
    reloading: notice.reloading,
  };
  return (
    <NoticeBar tone={TONES[view.kind]} role="status" className="install-notice">
      {linesOf(view, change, viewer).map((line) => (
        <p key={line}>{line}</p>
      ))}
      <NoticeActions view={view} change={change} viewer={viewer} />
    </NoticeBar>
  );
}

function NoticeActions(props: { view: View; change: Offered; viewer: Viewer }) {
  const { view, change, viewer } = props;
  const user = viewer.ws.snapshot!.user;
  const own = ownEntries(viewer.ws.queue, user.id).length > 0;
  const admin = user.isAdmin && holdsWork(view);
  if (!reloadable(view) && view.kind !== "held") return null;
  return (
    <div className="install-notice-actions">
      {reloadable(view) && (
        <ReloadButton change={change} reloading={viewer.reloading} />
      )}
      {view.kind === "held" && own && (
        <button
          type="button"
          className="button small"
          onClick={() => exportOwn(viewer.ws)}
        >
          Export my pending entries
        </button>
      )}
      {admin && (
        <button
          type="button"
          className="button small"
          onClick={() => exportAll(viewer.ws)}
        >
          Export all pending entries on this device
        </button>
      )}
      {viewer.canMove && (
        <MoveButton change={change} reloading={viewer.reloading} />
      )}
    </div>
  );
}

function ReloadButton(props: { change: Offered; reloading: boolean }) {
  const { change, reloading } = props;
  return (
    <button
      type="button"
      className="button primary small"
      disabled={reloading}
      onClick={() => reload(change, false)}
    >
      {reloading ? "Reloading…" : "Reload now"}
    </button>
  );
}

// An administrator's override, after exporting every author's entries: the
// start then adopts with work still waiting under the old server.
function MoveButton(props: { change: Offered; reloading: boolean }) {
  const { change, reloading } = props;
  return (
    <button
      type="button"
      className="button danger small"
      disabled={reloading}
      onClick={() => reload(change, true)}
    >
      Move to the new settings anyway
    </button>
  );
}

// Only a backend change waits for the outbox, the connection and the open
// flights; any other change applies at whatever start comes next.
function viewOf(
  change: Offered,
  ws: Workspace,
  report: StrandedReport | null,
): View {
  if (change.reason === "cannot-store") return { kind: "cannot-store" };
  if (!change.namespaceChange) return { kind: "ready" };
  if (!ws.online || !ws.connected) return { kind: "offline" };
  const { own, others } = countWaiting(ws, report);
  const flights = openFlightsIn(ws.namespace);
  if (own + others + (flights ?? 0) > 0)
    return { kind: "held", own, others, flights: flights ?? 0 };
  if (flights === undefined || change.reason === "count-timeout")
    return { kind: "unknown" };
  return { kind: "ready" };
}

// Every author's entries and photos in the active namespace hold the change,
// and so does work stored under no known one, which may be the active one's
// (installConfig.ts): it can never sync, so it counts as other people's.
function countWaiting(ws: Workspace, report: StrandedReport | null) {
  const userId = ws.snapshot!.user.id;
  const authors = [
    ...ws.queue.map((q) => q.operation.authorId),
    ...ws.pendingPhotos.map((p) => p.authorId),
  ];
  const own = authors.filter((author) => author === userId).length;
  const unplaced = report?.stranded.get(UNKNOWN_NAMESPACE) ?? 0;
  return { own, others: authors.length - own + unplaced };
}

// Counted now, not at the start, so ending the flight releases the change.
function openFlightsIn(namespace: string): number | undefined {
  try {
    return defaultInstallConfigDeps.openFlightSessions().get(namespace) ?? 0;
  } catch {
    // Storage whose keys cannot be listed: the start cannot count it either,
    // so the change cannot apply yet.
    return undefined;
  }
}

function linesOf(view: View, change: Offered, viewer: Viewer): string[] {
  const reloads = reloadable(view) || viewer.canMove;
  return [
    ...baseLines(view, change),
    ...(viewer.canMove
      ? ["Anything still waiting stays on this device, in the Sync center."]
      : []),
    ...(reloads ? [WINDOWS_LINE] : []),
  ];
}

function baseLines(view: View, change: Offered): string[] {
  if (view.kind === "held") return heldLines(view);
  if (view.kind === "offline")
    return [
      "This install's settings changed. Connect to the internet, then reload to apply.",
    ];
  if (view.kind === "unknown")
    return [
      "This install's settings changed, but this device couldn't check what's waiting to sync. Close the app's other windows, then reload to apply.",
    ];
  if (view.kind === "cannot-store")
    return [
      "This install's settings changed, but this device couldn't save them. Check that the browser lets this app save data, then reload to apply.",
    ];
  return change.unfinished
    ? [
        READY_LINE,
        "The newest version of the app was still installing, or couldn't be checked. Press Reload now again to apply the settings.",
      ]
    : [READY_LINE];
}

function heldLines(view: Extract<View, { kind: "held" }>): string[] {
  const waiting = view.own + view.others > 0;
  const lines = waiting
    ? [
        "This install's settings changed. They take effect once the entries and photos waiting on this device have synced; until then this device keeps syncing to the current server.",
        `Yours: ${view.own}. Other people's: ${view.others}.`,
      ]
    : [
        "This install's settings changed. They take effect once every flight started on this device has ended.",
      ];
  if (view.flights > 0)
    lines.push(
      `Open flights on this device: ${view.flights}. End each one with End flight. If you can't find one, ask an administrator.`,
    );
  return lines;
}

const reloadable = (view: View) =>
  view.kind === "ready" ||
  view.kind === "unknown" ||
  view.kind === "cannot-store";

const holdsWork = (view: View) =>
  view.kind === "held" || view.kind === "unknown";

// The export must cover every entry the move leaves behind: one saved after
// it needs a fresh export, or it would be left with no copy.
function canMove(
  view: View,
  ws: Workspace,
  exported: ReadonlySet<string> | null,
): boolean {
  if (!ws.snapshot!.user.isAdmin || !holdsWork(view) || exported === null)
    return false;
  return ws.queue.every((q) => exported.has(q.operation.uuid));
}

function exportOwn({ queue, snapshot }: Workspace) {
  const file = pendingEntriesFile(queue, snapshot!.user.id);
  download(file.name, file.text);
}

function exportAll({ queue }: Workspace) {
  const file = allPendingEntriesFile(queue);
  download(file.name, file.text);
  update({ exported: new Set(queue.map((q) => q.operation.uuid)) });
}

function reload(change: Offered, override: boolean) {
  update({ reloading: true });
  const { next, namespaceChange } = change;
  void reloadForInstallChange(next, { namespaceChange, override });
}

// The mark tells of the Reload now that led to this page load, so only the
// start's report may read it, and only once.
function takeUnfinishedOnce(): boolean {
  if (unfinishedTaken) return false;
  unfinishedTaken = true;
  return takeUnfinishedReload();
}

function readState(): NoticeState {
  return state;
}

function update(patch: Partial<NoticeState>) {
  state = { ...state, ...patch };
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
