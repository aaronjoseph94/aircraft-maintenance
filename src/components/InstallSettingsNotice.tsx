/**
 * Responsibility: Tells the user the install's settings changed: Reload now
 *   when it can apply, else why it waits, with a held device's way out.
 * Layer: UI. A workspace notice over module state; the adoption rules stay
 *   in src/data/installConfig.ts.
 * Dependencies: react, src/data (store, installConfig, local,
 *   pendingEntries), ./design, ./installReload, ./StrandedWork, ./ui,
 *   src/styles/installNotice.css.
 *
 * Reload now shows only when the next start can adopt (ADR-0016); otherwise
 * the notice says what holds the change, since a press would only loop.
 */
import "../styles/installNotice.css";
import { useSyncExternalStore } from "react";
import { useWorkspace, type Workspace } from "../data/store";
import {
  classifyChange,
  defaultInstallConfigDeps,
  outboxNamespaceOf,
  type RefreshResult,
  type StartResult,
  type WaitingChange,
} from "../data/installConfig";
import { UNKNOWN_NAMESPACE } from "../data/local";
import {
  allPendingEntriesFile,
  ownEntries,
  pendingEntriesFile,
} from "../data/pendingEntries";
import { NoticeBar, type Tone } from "./design";
import {
  RELOAD_CANCELLED_AFTER_MS,
  reloadForInstallChange,
  takeUnfinishedReload,
} from "./installReload";
import {
  EXPORT_FAILED_TEXT,
  StrandedNotice,
  actsAsAdministrator,
  offerStrandedEntries,
  unmatchedLine,
  useStrandedReport,
  type StrandedReport,
} from "./StrandedWork";
import { download } from "./ui";

/**
 * A changed install config a refresh found waiting for a start: its
 * `restart` result as it is. The notice shows only on the namespace of the
 * config this page runs on (`held`).
 */
export type InstallRestart = Omit<
  Extract<RefreshResult, { status: "restart" }>,
  "status"
>;

const READY_LINE = "This install's settings changed. Reload to apply.";
const WINDOWS_LINE =
  "Save any open form first. Other open windows of the app reload too, or pause until you reload them.";
// Sign-in is kept per backend address (src/main.tsx), so a new address signs
// everyone out, and nobody can sign in again without a connection.
const SIGN_IN_LINE =
  "After the reload, everyone signs in again on this device.";

type Offered = Pick<InstallRestart, "next" | "namespaceChange"> & {
  /** The namespace this page runs on: `outboxNamespaceOf(held.config)`. */
  activeNamespace: string;
  /** Why the start kept it waiting; none when a refresh found it. */
  reason?: WaitingChange["reason"];
  unfinished: boolean;
};
interface NoticeState {
  offered: Offered | null;
  reloading: boolean;
  /** The entries the administrator exported in this page load. */
  exported: ReadonlySet<string> | null;
}
type Held = {
  kind: "held";
  own: number;
  others: number;
  unmatched: number;
  flights: number;
};
type View = { kind: "ready" | "offline" | "unknown" | "cannot-store" } | Held;
type Viewer = { ws: Workspace; canMove: boolean; reloading: boolean };

const TONES: Record<View["kind"], Tone> = {
  ready: "blue",
  offline: "neutral",
  held: "warn",
  unknown: "warn",
  "cannot-store": "warn",
};

let state: NoticeState = { offered: null, reloading: false, exported: null };
const listeners = new Set<() => void>();

/**
 * Shows what a ready start reported: the change it kept waiting, and the work
 * left under other namespaces. Call it at every ready start, even when
 * nothing waits: it also reads, and clears, whether the last Reload now in
 * this tab ended unfinished.
 *
 * @param result - The start's `ready` result.
 * @returns Once the work left under other namespaces is read.
 */
export function offerStartReport(
  result: Extract<StartResult, { status: "ready" }>,
): Promise<void> {
  const activeNamespace = outboxNamespaceOf(result.held.config);
  const unfinished = takeUnfinishedReload();
  const waiting = result.waiting;
  const offered =
    waiting === undefined
      ? null
      : { ...pickChange(waiting, activeNamespace), unfinished };
  update({ offered });
  const { stranded, strandedFlights } = result;
  return offerStrandedEntries({ stranded, strandedFlights, activeNamespace });
}

/**
 * Shows a change a refresh found. The change a start already reported is
 * kept as it was, with the start's reason for keeping it waiting.
 *
 * @param change - A refresh's `restart` result.
 */
export function offerInstallRestart(change: InstallRestart): void {
  const shown = state.offered;
  if (shown !== null && classifyChange(shown.next, change.next) === "same")
    return;
  const activeNamespace = outboxNamespaceOf(change.held.config);
  update({
    offered: { ...pickChange(change, activeNamespace), unfinished: false },
  });
}

/** Hides the notice: the server no longer serves the change. */
export function withdrawInstallRestart(): void {
  update({ offered: null });
}

/**
 * The install settings notice, then the notice about work an earlier server
 * left on this device, each only in the workspace the start ran on. Reload
 * now is disabled while it runs, which can take several seconds.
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

// Only the workspace the start judged: a demo opened beside a backend has
// another outbox, and its administrator is a persona.
function RestartNotice() {
  const notice = useSyncExternalStore(subscribe, readState, readState);
  const ws = useWorkspace();
  const report = useStrandedReport();
  const change = notice.offered;
  if (change === null || change.activeNamespace !== ws.namespace) return null;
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
  const own = ownEntries(viewer.ws.queue, viewer.ws.snapshot!.user.id);
  const admin = actsAsAdministrator(viewer.ws) && holdsWork(view);
  if (!reloadable(view) && view.kind !== "held") return null;
  return (
    <div className="install-notice-actions">
      {reloadable(view) && (
        <ReloadButton change={change} reloading={viewer.reloading} />
      )}
      {view.kind === "held" && own.length > 0 && (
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
  const waiting = countWaiting(ws, report);
  const flights = openFlightsIn(ws.namespace);
  const { own, others, unmatched } = waiting;
  if (own + others + unmatched + (flights ?? 0) > 0)
    return { kind: "held", ...waiting, flights: flights ?? 0 };
  if (flights === undefined || change.reason === "count-timeout")
    return { kind: "unknown" };
  return { kind: "ready" };
}

// Every author's entries and photos in the active namespace hold the change,
// and so does work stored under no known server, which may be this one's
// (installConfig.ts): it never syncs, so it is counted apart.
function countWaiting(ws: Workspace, report: StrandedReport | null) {
  const userId = ws.snapshot!.user.id;
  const authors = [
    ...ws.queue.map((q) => q.operation.authorId),
    ...ws.pendingPhotos.map((p) => p.authorId),
  ];
  const own = authors.filter((author) => author === userId).length;
  const unmatched = report?.stranded.get(UNKNOWN_NAMESPACE) ?? 0;
  return { own, others: authors.length - own, unmatched };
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
    ...(reloads && change.namespaceChange ? [SIGN_IN_LINE] : []),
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

function heldLines(view: Held): string[] {
  const lines = [leadOf(view)];
  if (view.own + view.others > 0)
    lines.push(`Yours: ${view.own}. Other people's: ${view.others}.`);
  if (view.unmatched > 0)
    lines.push(
      `${unmatchedLine(view.unmatched)} A system administrator can export ${view.unmatched === 1 ? "it" : "them"} in the Sync center.`,
    );
  if (view.flights > 0)
    lines.push(
      `Open flights on this device: ${view.flights}. End each one with End flight. If you can't find one, ask an administrator.`,
    );
  return lines;
}

// What releases the change: entries that sync, flights that end, or else
// only an administrator's move.
function leadOf(view: Held): string {
  if (view.own + view.others > 0)
    return "This install's settings changed. They take effect once the entries and photos waiting on this device have synced; until then this device keeps syncing to the current server.";
  if (view.flights > 0)
    return "This install's settings changed. They take effect once every flight started on this device has ended.";
  return "This install's settings changed. A system administrator must apply them on this device.";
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
  if (!actsAsAdministrator(ws) || !holdsWork(view) || exported === null)
    return false;
  return ws.queue.every((q) => exported.has(q.operation.uuid));
}

function exportOwn({ queue, snapshot }: Workspace) {
  saveFile(pendingEntriesFile(queue, snapshot!.user.id));
}

function exportAll({ queue }: Workspace) {
  if (!saveFile(allPendingEntriesFile(queue))) return;
  update({ exported: new Set(queue.map((q) => q.operation.uuid)) });
}

function saveFile(file: { name: string; text: string }): boolean {
  try {
    download(file.name, file.text);
    return true;
  } catch {
    // The browser refused the file: nothing was saved, so no move is offered
    // on it, and the person can try again.
    useWorkspace.setState({ error: EXPORT_FAILED_TEXT });
    return false;
  }
}

// A page still here once the reload's time has passed was not reloaded (an
// unsaved-changes prompt answered "Stay"); its request is taken back then, so
// the button works again.
function reload(change: Offered, override: boolean) {
  update({ reloading: true });
  const { next, namespaceChange } = change;
  void reloadForInstallChange(next, { namespaceChange, override }).finally(() =>
    setTimeout(() => update({ reloading: false }), RELOAD_CANCELLED_AFTER_MS),
  );
}

function pickChange(
  change: Pick<WaitingChange, "next" | "namespaceChange"> & {
    reason?: WaitingChange["reason"];
  },
  activeNamespace: string,
) {
  const { next, namespaceChange, reason } = change;
  return { next, namespaceChange, reason, activeNamespace };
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
