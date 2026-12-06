/**
 * Responsibility: The workspace store: the scoped snapshot every screen reads
 *   with the install profile kept in it, the device outbox of offline flights
 *   and problem reports, the queue of logbook page photos waiting on them,
 *   and their sync.
 * Layer: Data. Zustand store over IndexedDB and the Backend; no UI.
 * Dependencies: zustand, convex/values, src/data (local, backend, demo,
 *   demoBackend, demoHistory, deviceManuals, errors, logbookPhotos,
 *   aircraftSetupSession),
 *   src/domain (model, installProfile, flights, flightChecklistLink,
 *   flightPlans, flightSubmission, flightTypes, aircraftStatus, aircraftFiles,
 *   rejection).
 *
 * Only flights and problem reports queue offline; every other write needs a
 * connection. A logbook page photo is the one exception: it waits on the
 * device until its flight has synced, then uploads. The client checks in
 * enqueue() and attachLogbookPhoto() are a convenience: the server checks
 * each entry again when it syncs.
 */
import { validateChecklistFlight } from "../domain/flightChecklistLink";
import { validatePlanFlight } from "../domain/flightPlans";
import {
  aircraftAfterPendingFlights,
  assertReportDescription,
} from "../domain/flightSubmission";
import { create } from "zustand";
import { ConvexError } from "convex/values";
import type { Operation, QueuedOperation, Snapshot } from "../domain/model";
import type { InstallProfile } from "../domain/installProfile";
import { can, localDate, offlineValid } from "../domain/model";
import { dispatchGate, groundedDuringFlight } from "../domain/aircraftStatus";
import { assertPlausibleStart, validateFlight } from "../domain/flights";
import {
  assertAircraftFileWriter,
  hasAircraftFileTarget,
  validateLogbookPhoto,
  type AircraftFileLink,
} from "../domain/aircraftFiles";
import { Rejection } from "../domain/rejection";
import { assertNewEntryType, flightTypesOf } from "../domain/flightTypes";
import * as local from "./local";
import {
  pendingPhotoFile,
  pendingPhotoKey,
  pendingPhotoReady,
  relinkPendingPhoto,
  type PendingLogbookPhoto,
} from "./logbookPhotos";
import { reconcileKeptManuals, removeAllKeptManuals } from "./deviceManuals";
import { demoWorkspace, withDemoRole, type DemoRole } from "./demo";
import type { Backend } from "./backend";
import { demoBackend } from "./demoBackend";
import { demoWorkspaceView } from "./demoHistory";
import { CONVEX_FAILURE_PREFIX, errorText } from "./errors";
import {
  SETUP_DRAFT_PREFIX,
  UNSCOPED_SETUP_DRAFT_NOTICE,
  discardUnscopedSetupDrafts,
} from "./aircraftSetupSession";

// The demo keeps its full fictional snapshot under this suffix of the
// namespace and shows the workspace a scoped copy, as the server would.
const DEMO_FULL_SUFFIX = ":all";
// Snapshots cached before Flight Program scoping lack this version and are
// not shown; the next snapshot from the server replaces them.
const PROGRAM_SCOPE_VERSION = 1;

/** The workspace state and actions the screens use, through useWorkspace. */
export interface Workspace {
  /** False until {@link Workspace.initialize} has read the device cache. */
  ready: boolean;
  /** The scoped snapshot shown; null before sign-in or after sign-out. */
  snapshot: Snapshot | null;
  /** This namespace's outbox, oldest first. */
  queue: QueuedOperation[];
  /** Logbook page photos waiting to upload, oldest first. */
  pendingPhotos: PendingLogbookPhoto[];
  /** The device-cache namespace: "demo", or "live:" and the deployment URL. */
  namespace: string;
  demo: boolean;
  online: boolean;
  connected: boolean;
  syncing: boolean;
  /** Set when the session ended or the user signed out; nothing may queue. */
  blocked: boolean;
  error: string;
  notice: string;
  /** True once the app's files are cached, so it opens without a network. */
  offlineReady: boolean;
  favorites: string[];
  backend: Backend | null;
  /**
   * Opens a namespace from the device cache: its snapshot and outbox. The
   * demo opens its full snapshot (else the cached one, else a fresh demo)
   * and scopes it. A snapshot or profile still arriving for the namespace
   * open before is dropped. Aircraft-setup drafts saved before drafts were
   * kept per user are deleted, with `notice` set to
   * {@link UNSCOPED_SETUP_DRAFT_NOTICE}. Sets
   * `error` to "Persistent storage is unavailable. Enable browser storage
   * before adding offline entries." when IndexedDB fails.
   *
   * @param namespace - The device-cache namespace.
   * @param demo - Whether this is the demo, which uses the demo backend.
   */
  initialize(namespace: string, demo: boolean): Promise<void>;
  /**
   * Shows and caches a snapshot from the server, then reconciles kept manuals
   * and flushes. The snapshot keeps the install profile it carries, which is
   * how the demo, with no server to ask, supplies one; else it takes the
   * newest {@link Workspace.receiveProfile} was given, else the one already
   * on the device. Null means the session ended: the cached snapshot, the
   * profile and kept manuals are removed and the workspace is blocked. A
   * call that finishes after a newer one started is dropped.
   *
   * @param snapshot - The new snapshot, or null when signed out.
   * @throws {Error} As {@link Workspace.signOutLocal} when a session-end
   *   draft cannot be removed, once the rest is cleared.
   */
  receive(snapshot: Snapshot | null): Promise<void>;
  /**
   * Keeps the install profile the server sent in the snapshot, shown and
   * cached as {@link Workspace.receive} does, so it opens offline and after
   * a reload for the same seven days. The profile given last is the newest:
   * it replaces an earlier one and the device's own copy, and no later
   * snapshot brings an older one back. One that arrives before a snapshot
   * waits for it. The session's end, a sign-out and opening a namespace
   * forget it.
   *
   * @param profile - What `installProfile.get` answers a signed-in member.
   */
  receiveProfile(profile: InstallProfile): Promise<void>;
  /**
   * Records the browser's and the backend's connection; flushes once both
   * are up.
   *
   * @param online - Whether the browser reports a network.
   * @param connected - Whether the backend connection is open.
   */
  setConnection(online: boolean, connected: boolean): void;
  /**
   * Saves a flight or problem report on the device, stamped with the active
   * program, then tries to sync it.
   *
   * @param operation - The entry, written by the signed-in user.
   * @param keptType - The type of operation a started flight was flown under
   *   (End flight): the entry may keep it even if it was retired since.
   * @throws {Error} "Your offline access expired. Reconnect and sign in;
   *   pending entries are preserved."; "Account does not match this
   *   entry."; "You cannot add entries for this aircraft."; for a flight
   *   linked to a plan with a queued flight, "This plan has a failed flight
   *   entry. Discard it in the Sync center before logging the flight
   *   again." or "This plan already has a flight pending synchronization.";
   *   "“<label>” is retired. Choose a current type of operation." for a
   *   type this device's list has retired (a label it lacks is left to the
   *   server); and as validateFlight, validateChecklistFlight, dispatchGate
   *   and validatePlanFlight.
   */
  enqueue(operation: Operation, keptType?: string): Promise<void>;
  /**
   * Attaches a photo of the paper logbook line or signed page to a flight or
   * work order on the aircraft. Connected, with the record already synced,
   * the photo uploads at once; otherwise it is kept on this device and
   * uploads on a later flush, once the record is in the snapshot. A record
   * older than the workspace keeps (`olderRecord`, from a history page) is
   * not waited for: its photo uploads once connected.
   *
   * @param target - The aircraft and the flight or work order.
   * @param file - The photo.
   * @throws {Error} "Your offline access expired. Reconnect and sign in;
   *   pending entries are preserved."; as validateLogbookPhoto and
   *   assertAircraftFileWriter; and, when uploading at once, as
   *   `backend.uploadAircraftFile`.
   */
  attachLogbookPhoto(
    target: { aircraftUuid: string; olderRecord?: boolean } & AircraftFileLink,
    file: File,
  ): Promise<void>;
  /**
   * Sends the signed-in author's entries for the active program, one at a
   * time, while connected and within the offline window, then the author's
   * queued photos whose flight or work order is in the snapshot. A server
   * rejection is kept on the entry or photo for the Sync center, as errorText
   * words it; other failures are retried on the next flush. A flush requested
   * while one runs adds one more pass.
   *
   * @param retry - Also resend entries and photos holding a rejection.
   */
  flush(retry?: boolean): Promise<void>;
  /**
   * Deletes an outbox entry from the device without sending it.
   *
   * @param uuid - The entry's operation uuid.
   */
  discard(uuid: string): Promise<void>;
  /**
   * Deletes a queued photo from the device without uploading it.
   *
   * @param key - The photo's key.
   */
  discardPhoto(key: string): Promise<void>;
  /**
   * Replaces a failed outbox entry with an edited one (Edit and retry): the
   * old entry is discarded, then the new one is queued as
   * {@link Workspace.enqueue} does, under its own request id. If queuing is
   * refused, the old entry is put back with its error, so nothing recorded on
   * the device is lost. Logbook page photos waiting on a replaced flight move
   * to the new one. A flight keeps the replaced entry's type of operation
   * even if it was retired since.
   *
   * @param uuid - The entry to replace.
   * @param operation - The edited entry, with a new uuid.
   * @throws As {@link Workspace.enqueue}.
   */
  replace(uuid: string, operation: Operation): Promise<void>;
  /**
   * Adds or removes a favorite aircraft, kept per user on this device; does
   * nothing without a snapshot.
   *
   * @param uuid - The aircraft's uuid.
   */
  toggleFavorite(uuid: string): Promise<void>;
  /**
   * Signs out on this device: blocks the workspace, then deletes what the
   * device keeps for the signed-in user (the cached snapshot, the outbox
   * entries and queued photos they recorded, favorites, read-alert lists),
   * every unsent form draft and kept manual for the namespace. Other people's
   * unsynced entries and photos stay, and so do device settings such as the
   * theme. Nothing the server sends after a sign-out begins is shown or
   * written back, until {@link Workspace.initialize} opens a namespace. Callers
   * confirm with the user first when anything has not synced (unsyncedItems
   * in src/data/pendingEntries.ts): it cannot be recovered.
   *
   * @throws {Error} "Browser storage refused to remove <n> form draft(s) from
   *   this device." after clearing everything else, so the caller still
   *   removes the sign-in; or the device cache's error.
   */
  signOutLocal(): Promise<void>;
}

/**
 * Whether a sync failure is a server rejection that will fail again if
 * resent: a ConvexError, or any error the Convex client reports as
 * "[CONVEX M(...)] ...". Anything else (a dropped connection, a timeout, a
 * client-side failure) is retried automatically.
 *
 * @param error - The failure from `backend.submit`.
 * @returns True for a permanent rejection.
 */
function permanentSyncError(error: unknown) {
  return (
    error instanceof ConvexError ||
    (error instanceof Error && error.message.startsWith(CONVEX_FAILURE_PREFIX))
  );
}
function canFlush(state: Workspace) {
  return (
    state.online &&
    state.connected &&
    !!state.backend &&
    state.snapshot !== null &&
    !state.blocked &&
    offlineValid(state.snapshot)
  );
}
// Set when flush is called during a running flush so the running loop makes
// another pass instead of dropping the request.
let flushRequested = false;
let retryRequested = false;
// Drops a snapshot or profile that finishes arriving after a newer one
// started, the namespace was opened again or the user signed out.
let receiveSequence = 0;
// The newest profile the server sent since the namespace opened or the last
// session ended. Kept apart from the snapshot because it can arrive first:
// the next snapshot takes it.
let receivedProfile: InstallProfile | undefined;
// What the server sent last and the workspace does not show yet: a snapshot
// on its way to the device, or null while the session's end clears it. A
// profile that arrives meanwhile belongs with this, not with what is shown.
let arriving: Snapshot | null | undefined;
// Set from the start of a sign-out until a namespace opens: the server can
// still send the signed-out user's records until the page reloads, and a
// copy written back would open offline for the next person on the device.
let signedOut = false;
// Unsent form drafts, kept per namespace under these localStorage prefixes by
// the guided-flight, flight-session, checklist, aircraft-setup and legal text
// screens; cleared on sign-out.
const LEGAL_DRAFT_PREFIX = "mr-legal:";
const DRAFT_PREFIXES = [
  "mr-guided:",
  "mr-flight-sessions:",
  "mr-checks:",
  SETUP_DRAFT_PREFIX,
  LEGAL_DRAFT_PREFIX,
];
// When a session ends without a sign-out, only an administrator's
// unpublished legal wording goes: the other drafts are flights, checks and
// aircraft setups in progress, keyed by user, that an expired session must
// not lose.
const SESSION_END_DRAFT_PREFIXES = [LEGAL_DRAFT_PREFIX];
// Returns how many drafts storage refused to remove. A refusal must not stop
// the rest of the clearing, nor the caller's sign-out after it: the sign-in
// tokens it removes next are what keep the next person on the device out.
function clearDeviceDrafts(namespace: string, prefixes = DRAFT_PREFIXES) {
  let keys: string[];
  try {
    keys = Object.keys(localStorage);
  } catch {
    return 0; // Storage is unavailable, so no drafts were written.
  }
  const drafts = keys.filter((key) =>
    prefixes.some((prefix) => key.startsWith(prefix + namespace + ":")),
  );
  return drafts.filter((key) => !removeDraft(key)).length;
}
// Storage that is blocked, or corrupted in some browsers, can refuse a
// removal; assertDraftsRemoved reports it once the clearing is done.
function removeDraft(key: string): boolean {
  try {
    localStorage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}
function assertDraftsRemoved(refused: number) {
  if (refused > 0)
    throw new Error(
      `Browser storage refused to remove ${refused} form draft(s) from this device.`,
    );
}
/**
 * The app's one workspace store. Writes other than outbox entries go through
 * `backend` methods; the store itself only caches what the server sends.
 */
export const useWorkspace = create<Workspace>((set, get) => ({
  ready: false,
  snapshot: null,
  queue: [],
  pendingPhotos: [],
  namespace: "",
  demo: false,
  online: navigator.onLine,
  connected: false,
  syncing: false,
  blocked: false,
  error: "",
  notice: "",
  // A controlling service worker means an earlier visit already cached the
  // app; the first install reports itself through main.tsx.
  offlineReady: !!globalThis.navigator?.serviceWorker?.controller,
  favorites: [],
  backend: null,
  async initialize(namespace, demo) {
    dropArrivals();
    signedOut = false;
    const discarded = discardUnscopedSetupDrafts(namespace);
    set({
      ready: false,
      snapshot: null,
      queue: [],
      pendingPhotos: [],
      namespace,
      demo,
      blocked: false,
      error: "",
      notice: discarded ? UNSCOPED_SETUP_DRAFT_NOTICE : "",
    });
    try {
      const opened = await readDeviceWorkspace(namespace, demo);
      set({
        namespace,
        demo,
        ...opened,
        ready: true,
        connected: demo && navigator.onLine,
        backend: demo ? demoBackend(useWorkspace) : get().backend,
      });
      if (opened.snapshot)
        void reconcileKeptManuals(namespace, opened.snapshot);
    } catch {
      set({
        ready: true,
        error:
          "Persistent storage is unavailable. Enable browser storage before adding offline entries.",
      });
    }
  },
  async receive(snapshot) {
    const { namespace } = get();
    if (!namespace || signedOut) return;
    if (snapshot)
      return showSnapshot(namespace, withNewestProfile(snapshot, get()));
    const sequence = ++receiveSequence;
    // The session ended: nobody on this device may open kept manuals or an
    // unpublished legal draft, and the profile goes with the snapshot it was
    // kept in.
    receivedProfile = undefined;
    arriving = null;
    const refused = clearDeviceDrafts(namespace, SESSION_END_DRAFT_PREFIXES);
    try {
      await local.clearSnapshot(namespace);
      await removeAllKeptManuals(namespace);
      if (sequence !== receiveSequence) return;
      set({ snapshot: null, blocked: true });
    } finally {
      settleArrival(sequence);
    }
    assertDraftsRemoved(refused);
  },
  async receiveProfile(profile) {
    if (signedOut) return;
    receivedProfile = profile;
    const snapshot = newestSnapshot(get());
    // Nothing to keep it in yet: the next snapshot takes it.
    if (!snapshot) return;
    await showSnapshot(get().namespace, {
      ...snapshot,
      installProfile: profile,
    });
  },
  setConnection(online, connected) {
    set({ online, connected });
    if (online && connected) void get().flush();
  },
  enqueue(operation, keptType) {
    return queueEntry(operation, keptType);
  },
  async attachLogbookPhoto(target, file) {
    const state = get();
    const { snapshot, namespace } = state;
    if (!snapshot || state.blocked || !offlineValid(snapshot))
      throw new Error(
        "Your offline access expired. Reconnect and sign in; pending entries are preserved.",
      );
    validateLogbookPhoto(file.name, file.type, file.size);
    assertAircraftFileWriter(snapshot, target.aircraftUuid, target.linkedKind);
    const link = {
      linkedKind: target.linkedKind,
      linkedUuid: target.linkedUuid,
    };
    const synced = hasAircraftFileTarget(snapshot, target.aircraftUuid, link);
    const olderRecord = !synced && !!target.olderRecord;
    if (canFlush(state) && (synced || olderRecord)) {
      await state.backend!.uploadAircraftFile(
        target.aircraftUuid,
        "logbook-page",
        file,
        link,
      );
      set({ notice: "Photo attached." });
      return;
    }
    await local.savePendingPhoto(namespace, {
      ...buildPendingPhoto(snapshot, target, file),
      ...(olderRecord && { olderRecord }),
    });
    set({
      pendingPhotos: await local.readPendingPhotos(namespace),
      notice: olderRecord
        ? "Photo saved on this device. It will upload when connected."
        : "Photo saved on this device. It will upload once the record has synced.",
    });
    void get().flush();
  },
  async flush(retry = false) {
    const state = get();
    if (state.syncing) {
      flushRequested = true;
      retryRequested ||= retry;
      return;
    }
    if (!canFlush(state)) return;
    set({ syncing: true });
    try {
      // Each extra pass needs a new flush request made during the previous
      // pass (an enqueue or a received snapshot), never a failure, so a
      // persistently failing entry cannot spin this loop.
      do {
        flushRequested = false;
        await flushPass(state.namespace, state.backend!, retry);
        await flushPhotos(state.namespace, state.backend!, retry);
        retry = retryRequested;
        retryRequested = false;
      } while (flushRequested && canFlush(get()));
      set({
        queue: await local.readQueue(state.namespace),
        pendingPhotos: await local.readPendingPhotos(state.namespace),
      });
    } finally {
      set({ syncing: false });
    }
  },
  async discard(uuid) {
    const { namespace } = get();
    await local.removeOperation(namespace, uuid);
    set({ queue: await local.readQueue(namespace) });
  },
  async discardPhoto(key) {
    const { namespace } = get();
    await local.removePendingPhoto(namespace, key);
    set({ pendingPhotos: await local.readPendingPhotos(namespace) });
  },
  async replace(uuid, operation) {
    const { namespace, queue, discard } = get();
    const previous = queue.find((q) => q.operation.uuid === uuid);
    await discard(uuid);
    try {
      await queueEntry(operation, typeOf(previous?.operation));
    } catch (error) {
      if (previous) {
        await local.persistOperation(namespace, previous);
        set({ queue: await local.readQueue(namespace) });
      }
      throw error;
    }
    if (!(await movePendingPhotos(namespace, uuid, operation))) return;
    set({ pendingPhotos: await local.readPendingPhotos(namespace) });
    // enqueue's flush may already be past its photo pass.
    void get().flush();
  },
  async toggleFavorite(uuid) {
    const { snapshot, namespace, favorites } = get();
    if (!snapshot) return;
    const next = favorites.includes(uuid)
      ? favorites.filter((id) => id !== uuid)
      : [...favorites, uuid];
    await local.saveFavorites(
      local.favoritesKey(namespace, snapshot.user.id),
      next,
    );
    set({ favorites: next });
  },
  async signOutLocal() {
    const { namespace, snapshot } = get();
    // Blocked first, so no entry is queued or sent while the device is
    // cleared, and a refusal arriving afterwards is not stored again.
    set({ blocked: true });
    signedOut = true;
    dropArrivals();
    const refused = clearDeviceDrafts(namespace);
    if (snapshot) await local.clearUserData(namespace, snapshot.user.id);
    else await local.clearSnapshot(namespace);
    await removeAllKeptManuals(namespace);
    set({
      snapshot: null,
      favorites: [],
      queue: await local.readQueue(namespace),
      pendingPhotos: await local.readPendingPhotos(namespace),
    });
    assertDraftsRemoved(refused);
  },
}));
async function flushPass(namespace: string, backend: Backend, retry: boolean) {
  const { getState: get } = useWorkspace;
  for (const entry of await local.readQueue(namespace)) {
    if (
      !get().online ||
      !get().connected ||
      get().snapshot?.user.id !== entry.operation.authorId ||
      entry.operation.programUuid !== get().snapshot?.activeProgramUuid
    )
      continue;
    if (entry.error && !retry) continue;
    await submitEntry(namespace, backend, entry);
  }
}

// A permanent refusal stays in the outbox with its text; any other failure
// is retried on the next flush. After sign-out nothing is stored again: the
// user chose to delete the entry, and a session that ended keeps it as it
// was.
async function submitEntry(
  namespace: string,
  backend: Backend,
  entry: QueuedOperation,
) {
  try {
    const result = await backend.submit(entry.operation);
    await local.removeOperation(namespace, entry.operation.uuid);
    useWorkspace.setState({
      notice:
        result.status === "review"
          ? "Entry synced and held for administrator review. Aircraft totals are unchanged."
          : "Entry synchronized successfully.",
    });
  } catch (error) {
    if (!permanentSyncError(error) || useWorkspace.getState().blocked) return;
    await local.persistOperation(namespace, {
      ...entry,
      error: errorText(error),
    });
  }
}
// Caches and shows a snapshot, then reconciles kept manuals and flushes. A
// call that finishes after a newer one started is dropped: the newer one
// carries this snapshot or a later one, with the newest profile.
async function showSnapshot(namespace: string, snapshot: Snapshot) {
  arriving = snapshot;
  const sequence = ++receiveSequence;
  try {
    await cacheAndShow(namespace, snapshot, sequence);
  } finally {
    settleArrival(sequence);
  }
}

async function cacheAndShow(
  namespace: string,
  snapshot: Snapshot,
  sequence: number,
) {
  const favorites =
    (await local.readFavorites(
      local.favoritesKey(namespace, snapshot.user.id),
    )) ?? [];
  // Check before writing too: IndexedDB applies writes in issue order, so a
  // newer call always persists after this one.
  if (sequence !== receiveSequence) return;
  await local.saveSnapshot(namespace, snapshot);
  if (sequence !== receiveSequence) return;
  useWorkspace.setState({ snapshot, favorites, blocked: false });
  // Kept manuals follow the snapshot: access revoked, aircraft transferred
  // or program switched away removes the device copy.
  void reconcileKeptManuals(namespace, snapshot);
  void useWorkspace.getState().flush();
}

// Once the newest arrival has shown, or failed to reach the device, what is
// shown is the newest again. A call a newer one replaced leaves `arriving`
// to that one.
function settleArrival(sequence: number) {
  if (sequence === receiveSequence) arriving = undefined;
}

// The snapshot a new profile is kept in: the one arriving, else the one
// shown. None while the session's end clears the device (arriving is null),
// so a profile never writes back a copy that is being removed.
function newestSnapshot(state: Workspace): Snapshot | null {
  return arriving !== undefined ? arriving : state.snapshot;
}

// A server snapshot never carries the profile, so it takes the newest the
// server sent, else the one already on the device. One that carries its own
// keeps it: the demo has no server to ask.
function withNewestProfile(snapshot: Snapshot, state: Workspace): Snapshot {
  if (snapshot.installProfile) return snapshot;
  const installProfile =
    receivedProfile ?? newestSnapshot(state)?.installProfile;
  return installProfile ? { ...snapshot, installProfile } : snapshot;
}

// A namespace opening and a sign-out start afresh: what was still arriving
// is neither shown nor cached, and the profile goes with the snapshot.
function dropArrivals() {
  receiveSequence += 1;
  receivedProfile = undefined;
  arriving = undefined;
}

// The device copy a namespace opens with. The demo rebuilds its scoped view
// from the full fictional snapshot and saves both before the workspace shows,
// so once it renders no startup write is still pending that could overwrite
// a newer one. A live copy cached under another program scope format is
// dropped.
async function readDeviceWorkspace(namespace: string, demo: boolean) {
  const [cached, queue, pendingPhotos] = await Promise.all([
    local.readSnapshot(namespace),
    local.readQueue(namespace),
    local.readPendingPhotos(namespace),
  ]);
  const snapshot = demo
    ? await openDemoSnapshot(namespace, cached)
    : cached?.programScopeVersion === PROGRAM_SCOPE_VERSION
      ? cached
      : null;
  const favorites = snapshot
    ? ((await local.readFavorites(
        local.favoritesKey(namespace, snapshot.user.id),
      )) ?? [])
    : [];
  return { snapshot, queue, pendingPhotos, favorites };
}

async function openDemoSnapshot(
  namespace: string,
  cached: Snapshot | undefined,
): Promise<Snapshot> {
  const full =
    (await local.readSnapshot(namespace + DEMO_FULL_SUFFIX)) ??
    cached ??
    demoWorkspace();
  if (cached?.user.id === full.user.id)
    full.authenticatedAt = cached.authenticatedAt;
  const snapshot = demoWorkspaceView(full);
  await local.saveSnapshot(namespace + DEMO_FULL_SUFFIX, full);
  await local.saveSnapshot(namespace, snapshot);
  return snapshot;
}

// The one queueing step: `keptType` is a type of operation chosen before it
// could have been retired (a started flight's, or the entry this one
// replaces), which the entry may keep.
async function queueEntry(operation: Operation, keptType?: string) {
  const { getState: get, setState: set } = useWorkspace;
  const { snapshot, namespace } = get();
  if (!snapshot || get().blocked || !offlineValid(snapshot))
    throw new Error(
      "Your offline access expired. Reconnect and sign in; pending entries are preserved.",
    );
  assertEntryAllowed(snapshot, operation);
  if (operation.kind === "flight") {
    assertFlightEntry(snapshot, operation, get().queue, keptType);
    operation = chainAfterPendingFlights(snapshot, operation, get().queue);
  }
  operation = { ...operation, programUuid: snapshot.activeProgramUuid };
  const entry = { operation, queuedAt: Date.now() };
  await local.persistOperation(namespace, entry);
  set({
    queue: await local.readQueue(namespace),
    notice: "Entry saved on this device. It will sync when connected.",
  });
  void get().flush();
}

function typeOf(operation: Operation | undefined) {
  return operation?.kind === "flight" ? operation.input.operation : undefined;
}

function assertEntryAllowed(snapshot: Snapshot, operation: Operation) {
  if (operation.authorId !== snapshot.user.id)
    throw new Error("Account does not match this entry.");
  const flight = operation.kind === "flight";
  const aircraftUuid = flight
    ? operation.input.aircraftUuid
    : operation.aircraftUuid;
  if (!can(snapshot, aircraftUuid, flight ? "flight" : "discrepancy"))
    throw new Error("You cannot add entries for this aircraft.");
  if (operation.kind === "discrepancy")
    assertReportDescription(operation.description);
}

// Checks the server's submitOperation makes too, refused here before the
// flight waits in the outbox.
function assertFlightEntry(
  snapshot: Snapshot,
  operation: FlightEntry,
  queue: QueuedOperation[],
  keptType: string | undefined,
) {
  const { input } = operation;
  if (input.operation !== keptType)
    assertNewEntryType(flightTypesOf(snapshot), input.operation);
  validateFlight(
    snapshot.aircraft.find((a) => a.uuid === input.aircraftUuid)!,
    input,
  );
  assertPlausibleStart(input);
  validateChecklistFlight(snapshot, input);
  assertDispatchable(snapshot, operation);
  if (!input.flightPlanUuid) return;
  validatePlanFlight(snapshot, input);
  assertPlanFree(queue, input.flightPlanUuid);
}

// A flight the aircraft was grounded after it began is queued: the server
// holds it for review, as it would refuse one grounded before it began.
function assertDispatchable(snapshot: Snapshot, operation: FlightEntry) {
  const { aircraftUuid, startTime } = operation.input;
  const today = localDate();
  if (
    operation.dispatchOverrideReason === undefined &&
    groundedDuringFlight(snapshot, aircraftUuid, startTime, today)
  )
    return;
  dispatchGate(snapshot, aircraftUuid, operation.dispatchOverrideReason, today);
}

// A failed entry still blocks: it can be retried, and letting a second
// flight queue beside it risks logging the plan twice.
function assertPlanFree(queue: QueuedOperation[], planUuid: string) {
  const pending = queue.find(
    (q) =>
      q.operation.kind === "flight" &&
      q.operation.input.flightPlanUuid === planUuid,
  );
  if (pending?.error)
    throw new Error(
      "This plan has a failed flight entry. Discard it in the Sync center before logging the flight again.",
    );
  if (pending)
    throw new Error("This plan already has a flight pending synchronization.");
}

type FlightEntry = Extract<Operation, { kind: "flight" }>;

// A leg started from the stored aircraft while this user's earlier legs on it
// wait in the outbox takes the version they will leave, so the server accepts
// the legs in order. A form that opened on other readings keeps
// its version, and the server holds it as before.
function chainAfterPendingFlights(
  snapshot: Snapshot,
  operation: FlightEntry,
  queue: QueuedOperation[],
): FlightEntry {
  const { aircraftUuid } = operation.input;
  const stored = snapshot.aircraft.find((a) => a.uuid === aircraftUuid);
  if (operation.baseVersion !== stored?.version) return operation;
  const pending = queue.map((q) => q.operation);
  const after = aircraftAfterPendingFlights(snapshot, aircraftUuid, pending);
  return { ...operation, baseVersion: after?.version ?? stored.version };
}

function buildPendingPhoto(
  snapshot: Snapshot,
  target: { aircraftUuid: string } & AircraftFileLink,
  file: File,
): PendingLogbookPhoto {
  const link = { linkedKind: target.linkedKind, linkedUuid: target.linkedUuid };
  return {
    key: pendingPhotoKey(link, crypto.randomUUID()),
    aircraftUuid: target.aircraftUuid,
    ...link,
    authorId: snapshot.user.id,
    programUuid: snapshot.activeProgramUuid,
    name: file.name,
    type: file.type,
    size: file.size,
    queuedAt: Date.now(),
    blob: file,
  };
}
// When a failed flight entry is replaced, its queued photos follow the new
// entry. Without this, a photo of the failed flight would name a record that
// never reaches the server, and the Sync center could only offer to discard
// it. The new copy is saved before the old one goes, so a crash loses no
// photo.
async function movePendingPhotos(
  namespace: string,
  from: string,
  operation: Operation,
): Promise<boolean> {
  if (operation.kind !== "flight" || operation.uuid === from) return false;
  const flight = {
    uuid: operation.uuid,
    aircraftUuid: operation.input.aircraftUuid,
  };
  const photos = (await local.readPendingPhotos(namespace)).filter(
    (p) => p.linkedKind === "flight" && p.linkedUuid === from,
  );
  for (const photo of photos) {
    await local.savePendingPhoto(namespace, relinkPendingPhoto(photo, flight));
    await local.removePendingPhoto(namespace, photo.key);
  }
  return photos.length > 0;
}

// A photo waits until its flight or work order is in the snapshot: the
// server can file it only against a record it holds.
async function flushPhotos(
  namespace: string,
  backend: Backend,
  retry: boolean,
) {
  const { getState: get } = useWorkspace;
  for (const photo of await local.readPendingPhotos(namespace)) {
    const snapshot = get().snapshot;
    if (!get().online || !get().connected || !snapshot) continue;
    if (!pendingPhotoReady(photo, snapshot)) continue;
    if (photo.error && !retry) continue;
    await uploadPhoto(namespace, backend, photo);
  }
}

// A domain Rejection counts as permanent like a ConvexError: the demo adapter
// throws it as is. Blocked, the photo is left as submitEntry leaves entries.
async function uploadPhoto(
  namespace: string,
  backend: Backend,
  photo: PendingLogbookPhoto,
) {
  try {
    await backend.uploadAircraftFile(
      photo.aircraftUuid,
      "logbook-page",
      pendingPhotoFile(photo),
      { linkedKind: photo.linkedKind, linkedUuid: photo.linkedUuid },
    );
    await local.removePendingPhoto(namespace, photo.key);
    useWorkspace.setState({ notice: "Logbook page photo uploaded." });
  } catch (error) {
    if (!permanentSyncError(error) && !(error instanceof Rejection)) return;
    if (useWorkspace.getState().blocked) return;
    await local.savePendingPhoto(namespace, {
      ...photo,
      error: errorText(error),
    });
  }
}
/**
 * Demo only: switches the demo user to a sample aircraft owner, to preview
 * the read-only owner portal, or back.
 *
 * @param owner - True to view as the owner, false to return.
 * @throws {Error} "Owner preview is available in the demo." outside the demo.
 */
export async function previewDemoOwner(owner: boolean) {
  const current = useWorkspace.getState();
  if (!current.demo) throw new Error("Owner preview is available in the demo.");
  await previewDemoRole(current, owner ? "owner" : "admin");
}

/**
 * Demo only: switches the demo user to a sample board member, to preview the
 * read-only board view, or back.
 *
 * @param board - True to view as the board member, false to return.
 * @throws {Error} "Board preview is available in the demo." outside the demo.
 */
export async function previewDemoBoard(board: boolean) {
  const current = useWorkspace.getState();
  if (!current.demo) throw new Error("Board preview is available in the demo.");
  await previewDemoRole(current, board ? "board" : "admin");
}

// Rebuilds the full demo snapshot as that account and shows its scoped view.
async function previewDemoRole(current: Workspace, role: DemoRole) {
  const all =
    (await local.readSnapshot(current.namespace + DEMO_FULL_SUFFIX)) ??
    current.snapshot!;
  const next = withDemoRole(all, role);
  await local.saveSnapshot(current.namespace + DEMO_FULL_SUFFIX, next);
  await current.receive(demoWorkspaceView(next));
}
/**
 * Demo only: restarts the offline window. Demo changes rebuild the workspace
 * from the full snapshot, so that one is renewed too.
 *
 * @throws {Error} "Renewal is available in the demo." outside the demo.
 */
export async function renewDemoAccess() {
  const current = useWorkspace.getState();
  if (!current.demo) throw new Error("Renewal is available in the demo.");
  const all =
    (await local.readSnapshot(current.namespace + DEMO_FULL_SUFFIX)) ??
    current.snapshot!;
  const next = { ...all, authenticatedAt: Date.now() };
  await local.saveSnapshot(current.namespace + DEMO_FULL_SUFFIX, next);
  await current.receive(demoWorkspaceView(next));
}
