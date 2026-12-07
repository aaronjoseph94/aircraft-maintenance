/**
 * Responsibility: "Keep on this device" for reference manuals: the shared
 *   download, kept-copy and error state, and the controls that show it.
 * Layer: UI. Components over a zustand store; storage rules live in
 *   src/data/deviceManuals.ts.
 * Dependencies: react, zustand, @phosphor-icons/react, src/data/store.ts,
 *   src/data/deviceManuals.ts, src/data/manualDownload.ts,
 *   src/data/pdfOffline.ts, src/domain/manuals.ts (types), ./design.tsx,
 *   ./ui.tsx, ./manuals.css.
 *
 * The library, the viewer and any open reference share the state, so a
 * download started in one place shows its progress everywhere and keeps
 * running across navigation.
 */
import { useEffect } from "react";
import { create } from "zustand";
import {
  CheckCircle,
  CloudArrowDown,
  CloudCheck,
  HardDrives,
  ShieldCheck,
  Warning,
  WarningCircle,
  X,
} from "@phosphor-icons/react";
import { useWorkspace } from "../data/store";
import type { Manual } from "../domain/manuals";
import {
  DeviceStorageError,
  formatBytes,
  keepManual,
  keptManualsSupported,
  keptStorage,
  listKeptManuals,
  onKeptManualsChange,
  readKeptManual,
  removeKeptManual,
  requestPersistentStorage,
  type KeptManual,
} from "../data/deviceManuals";
import { downloadManualFile, streamManualFile } from "../data/manualDownload";
import { warmPdfViewer } from "../data/pdfOffline";
import { NoticeBar, ProgressTrack, StatusPill } from "./design";
import { errorText } from "./ui";
import "./manuals.css";

// Progress re-renders every open view, so it is published at most this often
// (the final chunk always is).
const PROGRESS_INTERVAL_MS = 150;

type Download = {
  received: number;
  total: number;
  controller: AbortController;
};
interface DeviceManuals {
  /** Namespace and user the lists below were read for. */
  scope: string;
  kept: Record<string, KeptManual>;
  downloads: Record<string, Download>;
  errors: Record<string, string>;
  storage: { usage?: number; quota?: number; persisted?: boolean };
}
const useDeviceManuals = create<DeviceManuals>(() => ({
  scope: "",
  kept: {},
  downloads: {},
  errors: {},
  storage: {},
}));
const scopeOf = (namespace: string, userId?: string) =>
  userId ? `${namespace}\n${userId}` : "";
const currentScope = () => {
  const { namespace, snapshot } = useWorkspace.getState();
  return scopeOf(namespace, snapshot?.user.id);
};
const patch = <K extends "downloads" | "errors">(
  key: K,
  uuid: string,
  value: DeviceManuals[K][string] | undefined,
) =>
  useDeviceManuals.setState((s) => {
    const next = { ...s[key] };
    if (value === undefined) delete next[uuid];
    else next[uuid] = value;
    return { [key]: next } as Pick<DeviceManuals, K>;
  });

// Counts list reads so that only the latest one is stored: an older read that
// finishes late would bring back another user's or a stale list.
let reads = 0;
async function refresh() {
  const { namespace, snapshot } = useWorkspace.getState();
  const scope = scopeOf(namespace, snapshot?.user.id);
  const read = ++reads;
  const [kept, storage] = await Promise.all([
    snapshot ? listKeptManuals(namespace, snapshot) : [],
    keptStorage(),
  ]);
  if (read !== reads) return;
  useDeviceManuals.setState((s) => ({
    scope,
    kept: Object.fromEntries(kept.map((m) => [m.uuid, m])),
    storage,
    errors: s.scope === scope ? s.errors : {},
  }));
}
onKeptManualsChange(() => void refresh());

/**
 * Re-reads the signed-in user's kept manuals and storage use whenever the
 * namespace, the user or the program's manuals change. Call once per screen.
 */
export function useKeptManualsRefresh() {
  const namespace = useWorkspace((s) => s.namespace);
  const userId = useWorkspace((s) => s.snapshot?.user.id);
  const manuals = useWorkspace((s) =>
    (s.snapshot?.manuals ?? []).map((m) => m.uuid).join(),
  );
  useEffect(() => {
    void refresh();
  }, [namespace, userId, manuals]);
}
function useKeptManual(uuid: string) {
  const namespace = useWorkspace((s) => s.namespace);
  const userId = useWorkspace((s) => s.snapshot?.user.id);
  const current =
    useDeviceManuals((s) => s.scope) === scopeOf(namespace, userId);
  const kept = useDeviceManuals((s) => s.kept[uuid]);
  const download = useDeviceManuals((s) => s.downloads[uuid]);
  const error = useDeviceManuals((s) => s.errors[uuid]);
  // Never show another account's state while the lists are re-read.
  return current ? { kept, download, error } : {};
}

/**
 * Downloads the manual once through its authorized file URL and keeps it on
 * this device, publishing progress to every open view. Does nothing without a
 * signed-in snapshot and backend, or while that manual is already downloading.
 * A failure other than a cancel is kept for KeepManualError, unless the user
 * changed meanwhile.
 *
 * @param manual - The manual; its recorded size is the progress total.
 */
export async function keepOnDevice(manual: Manual) {
  const { namespace, snapshot, backend } = useWorkspace.getState();
  if (
    !snapshot ||
    !backend ||
    useDeviceManuals.getState().downloads[manual.uuid]
  )
    return;
  // Asked while the tap still counts as a user action. Persistent storage
  // makes mobile browsers far less likely to evict kept manuals.
  const persisted = requestPersistentStorage();
  const controller = new AbortController();
  const scope = currentScope();
  patch("errors", manual.uuid, undefined);
  patch("downloads", manual.uuid, {
    received: 0,
    total: manual.size,
    controller,
  });
  try {
    await keepManual({
      namespace,
      snapshot,
      uuid: manual.uuid,
      signal: controller.signal,
      download: async (signal) =>
        new Response(
          streamManualFile(() => backend.openManual(manual.uuid), signal),
        ),
      onProgress: throttleProgress(manual.uuid, controller),
    });
    void warmPdfViewer();
  } catch (error) {
    if (scope === currentScope()) recordKeepError(manual.uuid, error);
  } finally {
    patch("downloads", manual.uuid, undefined);
    await persisted;
    await refresh();
  }
}

/** Aborts the manual's running download, if any. */
export function cancelKeep(uuid: string) {
  useDeviceManuals.getState().downloads[uuid]?.controller.abort();
}

/**
 * Deletes the manual's kept copy for the signed-in user; a failure is kept
 * for KeepManualError.
 */
export async function removeFromDevice(manual: Manual) {
  const { namespace, snapshot } = useWorkspace.getState();
  if (!snapshot) return;
  patch("errors", manual.uuid, undefined);
  try {
    await removeKeptManual(namespace, snapshot, manual.uuid);
  } catch (error) {
    patch(
      "errors",
      manual.uuid,
      errorText(error, "The manual was not removed."),
    );
  }
}

/**
 * A URL for the manual's PDF: the copy kept on this device when there is a
 * readable one (no network, so it opens offline), otherwise the online file,
 * downloaded once in parts. Either way an object URL, the caller's to revoke:
 * a file link stops working after five minutes while the viewer's Open and
 * Download buttons stay on screen.
 *
 * @param options.useDevice - False skips the kept copy.
 * @param options.signal - Stops the online download.
 * @throws Error "Manual is not available." with no kept copy and no backend;
 *   ManualDownloadError, with a message for the user, when the download
 *   fails; the signal's reason when stopped; as Backend.openManual.
 */
export async function openManualFile(
  uuid: string,
  {
    useDevice = true,
    signal,
  }: { useDevice?: boolean; signal?: AbortSignal } = {},
): Promise<{ url: string; fromDevice: boolean }> {
  const { namespace, snapshot, backend } = useWorkspace.getState();
  const kept =
    useDevice && snapshot
      ? await readKeptManual(namespace, snapshot, uuid)
      : undefined;
  if (kept) return { url: URL.createObjectURL(kept), fromDevice: true };
  if (!backend) throw new Error("Manual is not available.");
  const file = await downloadManualFile(() => backend.openManual(uuid), signal);
  return { url: URL.createObjectURL(file), fromDevice: false };
}

function DownloadProgress({
  manual,
  download,
}: {
  manual: Manual;
  download: Download;
}) {
  return (
    <span className="manual-keep-progress">
      <ProgressTrack
        value={download.received / download.total}
        label={`Keeping ${manual.title} on this device`}
      />
      <span className="manual-keep-note">
        {formatBytes(download.received)} of {formatBytes(download.total)}
      </span>
    </span>
  );
}

/**
 * The manual's device action: Cancel download while downloading, Remove from
 * this device once kept, otherwise Keep on this device with the file's size
 * (disabled offline).
 *
 * @param props.compact - An icon button for a library row: the action's
 *   wording becomes its accessible name and tooltip.
 */
export function KeepManualButton({
  manual,
  compact = false,
}: {
  manual: Manual;
  compact?: boolean;
}) {
  const online = useWorkspace((s) => s.online && s.connected);
  const { kept, download } = useKeptManual(manual.uuid);
  const action = deviceAction(manual, { kept: !!kept, download: !!download });
  const { label, Icon } = action;
  const text = action.needsOnline
    ? `${label} · ${formatBytes(manual.size)}`
    : label;
  return (
    <button
      type="button"
      className={compact ? "button small manual-keep-icon" : "button small"}
      disabled={action.needsOnline && !online}
      onClick={action.run}
      aria-label={compact ? label : undefined}
      title={compact ? label : undefined}
    >
      <Icon size={compact ? 20 : 17} aria-hidden="true" />
      {!compact && text}
    </button>
  );
}

/** The manual's last keep or remove failure as an alert, or nothing. */
export function KeepManualError({ manual }: { manual: Manual }) {
  const { error } = useKeptManual(manual.uuid);
  return error ? (
    <p className="manual-keep-error" role="alert">
      <WarningCircle size={16} aria-hidden="true" />
      {error}
    </p>
  ) : null;
}

/**
 * A library row's device state: download progress, an "On this device" pill,
 * or nothing. The row places it under the file size, the button among its
 * actions and any error below them.
 */
export function KeepManualStatus({ manual }: { manual: Manual }) {
  const { kept, download } = useKeptManual(manual.uuid);
  return download ? (
    <DownloadProgress manual={manual} download={download} />
  ) : kept ? (
    <span className="manual-keep-status">
      <StatusPill tone="good" icon={CheckCircle}>
        On this device
      </StatusPill>
    </span>
  ) : null;
}

/**
 * The manual viewer's device controls, beside its PDF buttons: the state
 * once kept, any download progress, the device action and any error. What
 * keeping means is the group's tooltip and accessible text. Refreshes the
 * kept list; renders nothing where kept manuals are unsupported.
 *
 * @param props.fromDevice - The open copy was read from this device.
 */
export function KeepManualPanel({
  manual,
  fromDevice,
}: {
  manual: Manual;
  fromDevice: boolean;
}) {
  useKeptManualsRefresh();
  const online = useWorkspace((s) => s.online && s.connected);
  const { kept, download } = useKeptManual(manual.uuid);
  if (!keptManualsSupported()) return null;
  const note = panelNote({
    kept: !!kept,
    download: !!download,
    fromDevice,
    online,
  });
  return (
    <section
      className="manual-keep-inline"
      aria-label="This device"
      title={note}
    >
      {kept && (
        <span className="manual-keep-state">
          <CheckCircle size={16} aria-hidden="true" />
          On this device
        </span>
      )}
      {download && <DownloadProgress manual={manual} download={download} />}
      <KeepManualButton manual={manual} />
      <span className="sr-only">{note}</span>
      <KeepManualError manual={manual} />
    </section>
  );
}

/**
 * The library's chip for kept manuals: how many and the space left, with an
 * icon for whether the browser protects them from clean-up. The count and
 * space used are its tooltip and accessible text. A protected or empty
 * state is told by the icon and those texts; the warning that kept manuals
 * may be cleared is written beside the icon at every width, since a touch
 * screen has no hover. Renders nothing where kept manuals are unsupported.
 */
export function KeptManualsSummary() {
  const namespace = useWorkspace((s) => s.namespace);
  const userId = useWorkspace((s) => s.snapshot?.user.id);
  const { scope, kept, storage } = useDeviceManuals();
  if (!keptManualsSupported()) return null;
  const manuals =
    scope === scopeOf(namespace, userId) ? Object.values(kept) : [];
  const used = manuals.reduce((total, m) => total + m.size, 0);
  const left = describeSpaceLeft(storage);
  const protection = protectionOf(!!storage.persisted, manuals.length);
  const warning = protection.tone === "warn" ? protection.label : "";
  const detail = [
    summarySub(manuals.length, used),
    !warning && protection.label,
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <section
      className="manual-keep-summary"
      aria-label="Manuals on this device"
      data-tone={protection.tone}
      title={detail}
    >
      <protection.icon size={16} aria-hidden="true" />
      <span aria-hidden="true">
        {[`${manuals.length} on device`, left].filter(Boolean).join(" · ")}
      </span>
      <span className="sr-only">{detail}</span>
      {warning && (
        <>
          <span aria-hidden="true">·</span>
          <span className="manual-keep-warning">{warning}</span>
        </>
      )}
    </section>
  );
}

function describeSpaceLeft(storage: DeviceManuals["storage"]) {
  if (storage.quota === undefined || storage.usage === undefined) return;
  return `${formatBytes(Math.max(0, storage.quota - storage.usage))} left`;
}

/** Says the kept copy could not be opened and the online file is opening. */
export function DeviceCopyNotice() {
  return (
    <NoticeBar tone="warn" icon={WarningCircle} role="status">
      This manual could not be opened from this device, so the online file is
      opening instead. This needs a connection.
    </NoticeBar>
  );
}

function throttleProgress(uuid: string, controller: AbortController) {
  let shown = 0;
  return (received: number, total: number) => {
    const now = Date.now();
    if (received < total && now - shown < PROGRESS_INTERVAL_MS) return;
    shown = now;
    patch("downloads", uuid, { received, total, controller });
  };
}

function recordKeepError(uuid: string, error: unknown) {
  if (error instanceof DeviceStorageError && error.kind === "canceled") return;
  patch(
    "errors",
    uuid,
    errorText(error, "The manual could not be kept on this device."),
  );
}

function panelNote(state: {
  kept: boolean;
  download: boolean;
  fromDevice: boolean;
  online: boolean;
}): string {
  if (state.kept)
    return `${state.fromDevice ? "Opened from this device. " : ""}Opens instantly, even offline.`;
  if (state.download)
    return "Downloading once; afterwards it opens instantly, even offline.";
  return `Keep it to open it instantly, even offline.${state.online ? "" : " Connect to keep it."}`;
}

// Only keeping needs the connection, and only it shows the file's size.
function deviceAction(
  manual: Manual,
  state: { kept: boolean; download: boolean },
) {
  if (state.download)
    return {
      label: "Cancel download",
      Icon: X,
      needsOnline: false,
      run: () => cancelKeep(manual.uuid),
    };
  if (state.kept)
    return {
      label: "Remove from this device",
      Icon: CloudCheck,
      needsOnline: false,
      run: () => void removeFromDevice(manual),
    };
  return {
    label: "Keep on this device",
    Icon: CloudArrowDown,
    needsOnline: true,
    run: () => void keepOnDevice(manual),
  };
}

function summarySub(count: number, used: number): string {
  if (!count)
    return "None kept yet. Keep a manual to open it instantly, even offline.";
  return `${count} ${count === 1 ? "manual" : "manuals"} · ${formatBytes(used)} used.`;
}

// The chip's icon says whether kept manuals survive the browser's clean-up.
// The words for the at-risk state are shown beside it as well, never in the
// tooltip alone (a touch screen has no hover); the protected state's words
// stay in the tooltip and the screen-reader text.
function protectionOf(persisted: boolean, count: number) {
  if (persisted)
    return {
      icon: ShieldCheck,
      tone: "good",
      label: "Protected from clean-up.",
    } as const;
  if (!count) return { icon: HardDrives, tone: "neutral", label: "" } as const;
  return {
    icon: Warning,
    tone: "warn",
    label: "May be cleared if storage runs low",
  } as const;
}
