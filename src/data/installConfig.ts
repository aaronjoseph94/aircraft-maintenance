/**
 * Responsibility: Loads the install's config at start-up, refreshes it while
 *   open, and decides when a changed config is adopted.
 * Layer: Data. Storage, counts and fetch behind injectable deps; no React.
 * Dependencies: zod, src/domain/installConfig.ts, src/data (local,
 *   flightSessionDrafts).
 *
 * A new backend is adopted only when the server confirms it, the person asked
 * and nothing is left behind (ADR-0016); no window overwrites another's copy.
 */
import { z } from "zod";
import {
  INSTALL_SETTINGS_INVALID_TEXT,
  describeIssues,
  installConfigSchema,
  type InstallConfig,
} from "../domain/installConfig";
import { UNKNOWN_NAMESPACE, unsyncedCounts } from "./local";
import { countOpenFlightSessions } from "./flightSessionDrafts";

/** The localStorage key of the copy this device starts from. */
export const INSTALL_CONFIG_KEY = "mr-install-config";
/** The localStorage key of a fetched copy waiting for a later start. */
export const NEXT_INSTALL_CONFIG_KEY = "mr-install-config-next";
/** How long a device with no stored copy waits for `/config.json`. */
export const FIRST_LOAD_TIMEOUT_MS = 10_000;
/** How long a background refresh waits before keeping the stored copy. */
export const REFRESH_TIMEOUT_MS = 8_000;
/**
 * How long a start waits for the count of what waits to sync. Past it, a
 * backend change stays waiting and no stranded entries are reported.
 */
export const UNSYNCED_COUNT_TIMEOUT_MS = 3_000;
/**
 * The sessionStorage key Reload now writes to ask the next start in this tab
 * to adopt a waiting backend change. That start removes it, unless it could
 * not reach the server; an override never outlives its start.
 */
export const ADOPT_REQUEST_KEY = "mr-install-adopt";

const CONFIG_PATH = "/config.json";
// How long a start about to adopt a new backend waits for the server to
// confirm the waiting copy; only after Reload now.
const ADOPTION_CHECK_TIMEOUT_MS = 5_000;
// The Worker answers 500 with INSTALL_SETTINGS_INVALID_TEXT when the install's
// variables do not validate. Cloudflare's page for a Worker that threw is a
// 500 too, so only that exact answer reads as invalid. Any other failure (a
// missing route, the free plan's 429, a gateway's 502) is the network's or
// the platform's, and Try again may clear it.
const SETTINGS_INVALID_STATUS = 500;
const DEMO_NAMESPACE = "demo";
// Every other field applies at the next start, so a field a later release
// adds is never applied mid-session unless it is listed here.
const LIVE_FIELDS: ReadonlySet<keyof InstallConfig> = new Set([
  "appName",
  "iconsVersion",
  "accent",
  "logoVersion",
]);
const CONFIG_FIELDS = Object.keys(
  installConfigSchema.shape,
) as (keyof InstallConfig)[];
const adoptRequestSchema = z.object({
  fingerprint: z.string(),
  override: z.boolean(),
});
type AdoptRequest = z.infer<typeof adoptRequestSchema>;

/** What the loader reads and fetches through; tests pass fakes. */
export interface InstallConfigDeps {
  /** The device's storage, or null when the browser blocks it. */
  storage(): Pick<Storage, "getItem" | "setItem" | "removeItem"> | null;
  /** This tab's session storage, or null when the browser blocks it. */
  session(): Pick<Storage, "getItem" | "setItem" | "removeItem"> | null;
  /** Whether the browser reports a network connection. */
  isOnline(): boolean;
  /** Requests `/config.json`; the signal aborts it at the timeout. */
  fetchConfig(signal: AbortSignal): Promise<Response>;
  /** What waits to sync on the device, per namespace (local.ts). */
  unsyncedCounts(): Promise<Map<string, number>>;
  /** Open Start-flight sessions per namespace (flightSessionDrafts.ts). */
  openFlightSessions(): ReadonlyMap<string, number>;
}

/**
 * The browser's localStorage and sessionStorage, `navigator.onLine`,
 * `/config.json` past the HTTP cache, the device cache's own count, and the
 * flights open in localStorage.
 */
export const defaultInstallConfigDeps: InstallConfigDeps = {
  storage: () => reachStorage(() => localStorage),
  session: () => reachStorage(() => sessionStorage),
  isOnline: () => navigator.onLine,
  fetchConfig: (signal) => fetch(CONFIG_PATH, { cache: "no-store", signal }),
  unsyncedCounts,
  openFlightSessions: () => countOpenFlightSessions(localStorage),
};

/** The config this tab runs on, and what it knows its storage holds. */
export interface HeldConfig {
  config: InstallConfig;
  /**
   * The exact text this tab last read or wrote under
   * {@link INSTALL_CONFIG_KEY}; null when it read no text and wrote none.
   */
  stored: string | null;
}

/**
 * A waiting config a start kept for later, and why: `offline` (no
 * connection, or the server did not confirm the copy); `not-requested` (no
 * Reload now for this exact copy, another window changed the copies, or the
 * server now serves another copy, which then waits); `unsynced` (entries or
 * photos in the active namespace, or under no known one); `open-flight` (a
 * Start-flight session in the active namespace); `count-timeout` (a count
 * failed or passed {@link UNSYNCED_COUNT_TIMEOUT_MS}); `cannot-store`
 * (storage refused the copy).
 */
export interface WaitingChange {
  next: InstallConfig;
  namespaceChange: boolean;
  reason:
    | "offline"
    | "not-requested"
    | "unsynced"
    | "open-flight"
    | "count-timeout"
    | "cannot-store";
}

/**
 * How a start ended: ready to boot, or a set-up screen with Try again.
 * `ready` names any change kept waiting, and the namespaces other than the
 * active one and the demo's that still hold entries or photos (`stranded`)
 * or open flights (`strandedFlights`), with their counts. `left` is set only
 * by the start that adopted a new namespace, and names the one it moved the
 * device off. `invalid` carries what was wrong with the config, for
 * diagnosis.
 */
export type StartResult =
  | {
      status: "ready";
      held: HeldConfig;
      waiting?: WaitingChange;
      stranded: ReadonlyMap<string, number>;
      strandedFlights: ReadonlyMap<string, number>;
      left?: string;
    }
  | { status: "offline" }
  | { status: "invalid"; problem: string };

/** How a newer config differs: see {@link classifyChange}. */
export type ConfigChange = "same" | "live" | "restart";

/**
 * How a refresh ended. `live`: a new name or icons, from the server or from
 * another window, are stored and apply now. `restart`: the new config waits
 * for a start, and its live fields apply now. `cannot-store`: storage refused
 * the new config, so no reload can apply it. `changed-elsewhere`: another
 * window stored a copy this one cannot run on, so it must stop.
 * `unreachable` also covers storage that cannot be read.
 */
export type RefreshResult =
  | { status: "unchanged" }
  | { status: "unreachable" }
  | { status: "invalid"; problem: string }
  | { status: "live"; held: HeldConfig }
  | {
      status: "restart";
      held: HeldConfig;
      next: InstallConfig;
      namespaceChange: boolean;
    }
  | { status: "cannot-store" }
  | { status: "changed-elsewhere" };

type Ready = Extract<StartResult, { status: "ready" }>;
type Reason = WaitingChange["reason"];
type Counts = ReadonlyMap<string, number> | undefined;
// What waits on the device: entries and photos, and open flights; a count
// that failed is undefined.
type Pending = { entries: Counts; flights: Counts };
type StoredCopy = { config: InstallConfig; text: string };

type Fetched =
  | { status: "unreachable" }
  | { status: "invalid"; problem: string }
  | { status: "valid"; config: InstallConfig; text: string };

// What a key holds. `none` keeps unusable text, which is still what the
// storage holds; `unknown` is a read that threw, so a copy may be there unseen.
type TextRead = { state: "read"; text: string | null } | { state: "unknown" };
type StoredRead =
  | ({ state: "stored" } & StoredCopy)
  | { state: "none"; text: string | null }
  | { state: "unknown" };

/**
 * The device namespace a config's outbox and snapshot live under.
 *
 * @param config - A validated config.
 * @returns `"live:<convexUrl>"`, or `"demo"` when there is no backend.
 */
export function outboxNamespaceOf(config: InstallConfig): string {
  return config.convexUrl === undefined
    ? DEMO_NAMESPACE
    : "live:" + config.convexUrl;
}

/**
 * How a newer config differs from the one a tab runs on: not at all, only in
 * what applies at once (the name and icons version), or in anything that
 * applies at the next start.
 *
 * @param active - The config the tab runs on.
 * @param next - A newer config.
 * @returns `same`, `live` or `restart`.
 */
export function classifyChange(
  active: InstallConfig,
  next: InstallConfig,
): ConfigChange {
  const changed = CONFIG_FIELDS.filter(
    (field) => active[field] !== next[field],
  );
  if (changed.length === 0) return "same";
  return changed.every((field) => LIVE_FIELDS.has(field)) ? "live" : "restart";
}

/**
 * Whether adopting a config moves the device to another outbox namespace,
 * which strands whatever waits under the old one.
 *
 * @param active - The config the device runs on.
 * @param next - A newer config.
 * @returns True when {@link outboxNamespaceOf} differs.
 */
export function changesNamespace(
  active: InstallConfig,
  next: InstallConfig,
): boolean {
  return outboxNamespaceOf(active) !== outboxNamespaceOf(next);
}

/**
 * Asks the next start in this tab to adopt a waiting backend change: what
 * Reload now records before it reloads. The request names the exact config,
 * so it never adopts a newer one that arrived since.
 *
 * @param next - The waiting config the person saw.
 * @param options.override - A system administrator's choice, after exporting
 *   every pending entry, to adopt with work still waiting. It holds for this
 *   exact copy only, the one the export was made for.
 * @param deps - Session storage; the browser's by default. When it is
 *   blocked nothing is stored, and the next start keeps the active copy.
 */
export function requestAdoption(
  next: InstallConfig,
  options: { override: boolean },
  deps: Pick<InstallConfigDeps, "session"> = defaultInstallConfigDeps,
): void {
  storeAdoptRequest(deps, {
    fingerprint: fingerprintOf(next),
    override: options.override,
  });
}

/**
 * Finds the config to start with: a valid stored copy at once, else
 * `/config.json` within {@link FIRST_LOAD_TIMEOUT_MS}; a corrupt or invalid
 * copy counts as none. A waiting copy is adopted unless it changes the
 * namespace. A backend change also needs this tab's {@link requestAdoption}
 * for that exact copy, nothing waiting or open in the active namespace (or
 * the override), and the server confirming the copy within
 * {@link ADOPTION_CHECK_TIMEOUT_MS}.
 *
 * @param deps - Storage, the connection, fetch and the counts; the browser's.
 * @returns `ready` with the held config, any change kept `waiting`, and what
 *   is stranded, counted within {@link UNSYNCED_COUNT_TIMEOUT_MS}. A first
 *   load stores the server's exact text and drops a waiting copy, unless the
 *   stored copy could not be read or another window stored one meanwhile.
 *   `invalid` for the Worker's settings error or a config failing the schema;
 *   `offline` for any other failure.
 */
export async function startInstallConfig(
  deps: InstallConfigDeps = defaultInstallConfigDeps,
): Promise<StartResult> {
  const request = takeAdoptRequest(deps);
  const read = readStored(deps, INSTALL_CONFIG_KEY);
  if (read.state === "stored") return startFromStored(deps, read, request);
  const fetched = await fetchInstallConfig(deps, FIRST_LOAD_TIMEOUT_MS);
  if (fetched.status === "unreachable") return { status: "offline" };
  if (fetched.status === "invalid") return fetched;
  if (read.state === "unknown")
    return ready(fetched.config, null, await countPending(deps));
  return storeFirstCopy(deps, fetched, read.text);
}

/**
 * Fetches `/config.json` again while the app is open, waiting at most
 * {@link REFRESH_TIMEOUT_MS}, and stores what changed. It writes only while
 * the stored copy is still the one this tab holds (compare-and-set), so a
 * window on an old copy never writes it back over another window's adoption.
 * A copy another window stored that differs only in the name or icons is
 * taken as this tab's own. A restart change is stored as the waiting copy
 * and never adopted here: the next start decides, with the outbox counted.
 *
 * @param held - The config this tab runs on, and the text it last stored.
 * @param deps - Storage and fetch; the browser's by default.
 * @returns The {@link RefreshResult}; `changed-elsewhere`, without a fetch,
 *   for any other stored copy. `unchanged` and `live` remove a waiting copy
 *   the server no longer serves; `live` also carries a copy taken from
 *   another window. `invalid` keeps both copies.
 */
export async function refreshInstallConfig(
  held: HeldConfig,
  deps: Pick<
    InstallConfigDeps,
    "storage" | "fetchConfig"
  > = defaultInstallConfigDeps,
): Promise<RefreshResult> {
  const before = followStored(deps, held);
  if (before === "changed-elsewhere") return { status: before };
  const fetched = await fetchInstallConfig(deps, REFRESH_TIMEOUT_MS);
  const current = followStored(deps, before === "unknown" ? held : before);
  if (current === "unknown") return { status: "unreachable" };
  if (current === "changed-elsewhere") return { status: current };
  if (fetched.status !== "valid") return fetched;
  const change = classifyChange(current.config, fetched.config);
  if (change === "restart") return storeRestart(deps, current, fetched);
  removeStored(deps, NEXT_INSTALL_CONFIG_KEY);
  if (change === "same")
    return current === held
      ? { status: "unchanged" }
      : { status: "live", held: current };
  const written = writeStored(deps, INSTALL_CONFIG_KEY, fetched.text);
  const stored = written ? fetched.text : current.stored;
  return { status: "live", held: { config: fetched.config, stored } };
}

/** What a window does when another window stores a different copy. */
export interface InstallConfigWatch {
  /**
   * The copy differs in more than the name and icons, is not a config, or
   * was removed: this window runs on settings the device no longer holds,
   * so it must stop queueing entries and reload.
   */
  onChangedElsewhere(): void;
  /** The copy differs only in the name or icons: this window runs on it. */
  onLiveChange(held: HeldConfig): void;
}

/**
 * Tells this window when another window stores a different active copy.
 *
 * @param held - The config this tab runs on; watch again with the new one
 *   after a refresh or a live change returns it.
 * @param watch - What to do for each such copy.
 * @param target - Where `storage` events arrive; the window by default.
 * @returns A function that stops watching.
 */
export function watchInstallConfig(
  held: HeldConfig,
  watch: InstallConfigWatch,
  target: Pick<Window, "addEventListener" | "removeEventListener"> = window,
): () => void {
  const listener = (event: StorageEvent) => {
    if (event.key !== INSTALL_CONFIG_KEY || event.newValue === held.stored)
      return;
    const live = liveCopyOf(held, event.newValue);
    if (live === undefined) watch.onChangedElsewhere();
    else watch.onLiveChange(live);
  };
  target.addEventListener("storage", listener);
  return () => target.removeEventListener("storage", listener);
}

// What this tab may run on now: the copy it holds, or one another window
// stored that differs only in the name or icons. Anything else, a removal
// included, means another window moved on.
function followStored(
  deps: Pick<InstallConfigDeps, "storage">,
  held: HeldConfig,
): HeldConfig | "changed-elsewhere" | "unknown" {
  const read = readText(deps, INSTALL_CONFIG_KEY);
  if (read.state === "unknown") return "unknown";
  if (read.text === held.stored) return held;
  return liveCopyOf(held, read.text) ?? "changed-elsewhere";
}

function liveCopyOf(
  held: HeldConfig,
  text: string | null,
): HeldConfig | undefined {
  if (text === null) return undefined;
  const parsed = parseConfig(text);
  if ("problem" in parsed) return undefined;
  if (classifyChange(held.config, parsed.config) === "restart")
    return undefined;
  return { config: parsed.config, stored: text };
}

// A start that could not reach the server keeps a request for one that can.
// An override never outlives its start: it follows an export made in that page
// load, and entries logged later must hold the change.
async function startFromStored(
  deps: InstallConfigDeps,
  active: StoredCopy,
  request: AdoptRequest | undefined,
): Promise<Ready> {
  const result = await settleWaiting(deps, active, request);
  const unreached = result.waiting?.reason === "offline";
  if (request !== undefined && !request.override && unreached)
    storeAdoptRequest(deps, request);
  return result;
}

async function settleWaiting(
  deps: InstallConfigDeps,
  active: StoredCopy,
  request: AdoptRequest | undefined,
): Promise<Ready> {
  const next = takeWaitingCopy(deps, active);
  const pending = await countPending(deps);
  if (next === undefined) return ready(active.config, active.text, pending);
  if (!changesNamespace(active.config, next.config))
    return adopt(deps, active, next, pending);
  const reason = holdReason(deps.isOnline(), request, next, pending, active);
  if (reason !== undefined) return keep(active, next, reason, pending);
  return confirmAndAdopt(deps, active, next, request);
}

// The new namespace has no snapshot and no sign-in, so only a start the person
// asked for may move to it, and only when nothing would be left behind. A photo
// under no known namespace may be the active one's. The override is an
// administrator's, after an export.
function holdReason(
  online: boolean,
  request: AdoptRequest | undefined,
  next: StoredCopy,
  pending: Pending,
  active: StoredCopy,
): Reason | undefined {
  if (!online) return "offline";
  if (request?.fingerprint !== fingerprintOf(next.config))
    return "not-requested";
  return request.override ? undefined : workReason(pending, active);
}

function workReason(pending: Pending, active: StoredCopy): Reason | undefined {
  const { entries, flights } = pending;
  if (entries === undefined || flights === undefined) return "count-timeout";
  const namespace = outboxNamespaceOf(active.config);
  const unsynced =
    (entries.get(namespace) ?? 0) + (entries.get(UNKNOWN_NAMESPACE) ?? 0);
  if (unsynced > 0) return "unsynced";
  return (flights.get(namespace) ?? 0) > 0 ? "open-flight" : undefined;
}

// navigator.onLine is true on Wi-Fi with no uplink or behind a captive portal,
// and the server may have withdrawn the copy since it was stored; only the
// server's own answer settles both.
async function confirmAndAdopt(
  deps: InstallConfigDeps,
  active: StoredCopy,
  next: StoredCopy,
  request: AdoptRequest | undefined,
): Promise<Ready> {
  const served = await fetchInstallConfig(deps, ADOPTION_CHECK_TIMEOUT_MS);
  // Counted again right before adopting: the server may take seconds to
  // answer, and work queued meanwhile must hold the change.
  const pending = await countPending(deps);
  if (served.status !== "valid") return keep(active, next, "offline", pending);
  if (fingerprintOf(served.config) !== fingerprintOf(next.config))
    return replaceWaiting(deps, active, next, served, pending);
  const work = request?.override ? undefined : workReason(pending, active);
  if (work !== undefined) return keep(active, next, work, pending);
  return adopt(deps, active, next, pending);
}

async function adopt(
  deps: InstallConfigDeps,
  active: StoredCopy,
  next: StoredCopy,
  pending: Pending,
): Promise<Ready> {
  if (!unchangedSince(deps, active.text, next.text))
    return keep(active, next, "not-requested", pending);
  if (!writeStored(deps, INSTALL_CONFIG_KEY, next.text))
    return keep(active, next, "cannot-store", pending);
  removeStored(deps, NEXT_INSTALL_CONFIG_KEY);
  if (!changesNamespace(active.config, next.config))
    return ready(next.config, next.text, pending);
  // Another window may have queued under the old namespace after the count.
  const after = await countPending(deps);
  const adopted = ready(next.config, next.text, {
    entries: after.entries ?? pending.entries,
    flights: after.flights ?? pending.flights,
  });
  return { ...adopted, left: outboxNamespaceOf(active.config) };
}

// The server moved on since Reload now: a withdrawn copy is dropped, and what
// it serves instead waits for a fresh press.
function replaceWaiting(
  deps: InstallConfigDeps,
  active: StoredCopy,
  next: StoredCopy,
  served: StoredCopy,
  pending: Pending,
): Ready {
  if (!unchangedSince(deps, active.text, next.text))
    return keep(active, next, "not-requested", pending);
  if (classifyChange(active.config, served.config) === "same") {
    removeStored(deps, NEXT_INSTALL_CONFIG_KEY);
    return ready(active.config, active.text, pending);
  }
  const stored = writeStored(deps, NEXT_INSTALL_CONFIG_KEY, served.text);
  return keep(
    active,
    served,
    stored ? "not-requested" : "cannot-store",
    pending,
  );
}

function keep(
  active: StoredCopy,
  next: StoredCopy,
  reason: Reason,
  pending: Pending,
): Ready {
  const namespaceChange = changesNamespace(active.config, next.config);
  const waiting = { next: next.config, namespaceChange, reason };
  return { ...ready(active.config, active.text, pending), waiting };
}

function ready(
  config: InstallConfig,
  stored: string | null,
  pending: Pending,
): Ready {
  const active = outboxNamespaceOf(config);
  return {
    status: "ready",
    held: { config, stored },
    stranded: strandedIn(pending.entries, active),
    strandedFlights: strandedIn(pending.flights, active),
  };
}

// The demo's entries are fictional, and stay for the demo to sync.
function strandedIn(counts: Counts, active: string): Map<string, number> {
  return new Map(
    [...(counts ?? [])].filter(
      ([namespace, count]) =>
        count > 0 && namespace !== active && namespace !== DEMO_NAMESPACE,
    ),
  );
}

function storeRestart(
  deps: Pick<InstallConfigDeps, "storage">,
  held: HeldConfig,
  fetched: StoredCopy,
): RefreshResult {
  // A restart offered on a copy that was never stored loops on Reload now.
  if (!writeStored(deps, NEXT_INSTALL_CONFIG_KEY, fetched.text))
    return { status: "cannot-store" };
  return {
    status: "restart",
    held: withLiveFields(deps, held, fetched.config),
    next: fetched.config,
    namespaceChange: changesNamespace(held.config, fetched.config),
  };
}

// The name and icons apply now even while the rest waits for a start. The
// stored text keeps fields this release does not know, so a newer release
// sharing the storage still sees them. Nothing is written when nothing live
// changed: every write stops the other windows (watchInstallConfig).
function withLiveFields(
  deps: Pick<InstallConfigDeps, "storage">,
  held: HeldConfig,
  next: InstallConfig,
): HeldConfig {
  const live = { appName: next.appName, iconsVersion: next.iconsVersion };
  const config = { ...held.config, ...live };
  if (classifyChange(held.config, config) === "same") return held;
  const text = held.stored === null ? undefined : mergeText(held.stored, live);
  if (text === undefined || !writeStored(deps, INSTALL_CONFIG_KEY, text))
    return { config, stored: held.stored };
  return { config, stored: text };
}

// Only a valid copy is merged: unusable text (kept when storage refused the
// server's copy) has no fields worth keeping.
function mergeText(
  stored: string,
  live: Pick<InstallConfig, "appName" | "iconsVersion">,
): string | undefined {
  if ("problem" in parseConfig(stored)) return undefined;
  return JSON.stringify({ ...JSON.parse(stored), ...live });
}

// The server's fresh copy supersedes any waiting copy left from before, but
// never a copy another window stored during the fetch.
async function storeFirstCopy(
  deps: InstallConfigDeps,
  fetched: StoredCopy,
  previous: string | null,
): Promise<StartResult> {
  if (!unchangedSince(deps, previous)) return startFromNewer(deps, fetched);
  const written = writeStored(deps, INSTALL_CONFIG_KEY, fetched.text);
  if (written) removeStored(deps, NEXT_INSTALL_CONFIG_KEY);
  const stored = written ? fetched.text : previous;
  return ready(fetched.config, stored, await countPending(deps));
}

async function startFromNewer(
  deps: InstallConfigDeps,
  fetched: StoredCopy,
): Promise<StartResult> {
  const now = readStored(deps, INSTALL_CONFIG_KEY);
  if (now.state === "stored") return startFromStored(deps, now, undefined);
  const stored = now.state === "unknown" ? null : now.text;
  return ready(fetched.config, stored, await countPending(deps));
}

// A waiting copy equal to the active one is stale: the server went back.
function takeWaitingCopy(
  deps: InstallConfigDeps,
  active: StoredCopy,
): StoredCopy | undefined {
  const next = readStored(deps, NEXT_INSTALL_CONFIG_KEY);
  if (next.state !== "stored") return undefined;
  if (classifyChange(active.config, next.config) !== "same") return next;
  removeStored(deps, NEXT_INSTALL_CONFIG_KEY);
  return undefined;
}

// Read once and removed, so a request works for one start only. A request
// that cannot be removed is never honoured, or it would work again.
function takeAdoptRequest(deps: InstallConfigDeps): AdoptRequest | undefined {
  let text: string | null;
  try {
    const session = deps.session();
    text = session?.getItem(ADOPT_REQUEST_KEY) ?? null;
    session?.removeItem(ADOPT_REQUEST_KEY);
  } catch {
    // Blocked session storage holds no request: a backend change waits.
    return undefined;
  }
  return text === null ? undefined : parseAdoptRequest(text);
}

function parseAdoptRequest(text: string): AdoptRequest | undefined {
  try {
    return adoptRequestSchema.parse(JSON.parse(text));
  } catch {
    // A request cut short or edited by hand adopts nothing.
    return undefined;
  }
}

async function countPending(deps: InstallConfigDeps): Promise<Pending> {
  return { entries: await countUnsynced(deps), flights: countFlights(deps) };
}

function countFlights(deps: InstallConfigDeps): Counts {
  try {
    return deps.openFlightSessions();
  } catch {
    // Storage whose keys cannot be listed: nothing is known, so no backend
    // change is adopted on it.
    return undefined;
  }
}

// An IndexedDB open can block behind another tab's upgrade, and a start must
// never leave a blank page.
async function countUnsynced(deps: InstallConfigDeps): Promise<Counts> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), UNSYNCED_COUNT_TIMEOUT_MS);
  try {
    return await Promise.race([
      deps.unsyncedCounts(),
      rejectOnAbort(controller.signal),
    ]);
  } catch {
    // An IndexedDB error (local.ts rejects, never resolving zeros) or the
    // limit: nothing is known, so no backend change is adopted on it.
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchInstallConfig(
  deps: Pick<InstallConfigDeps, "fetchConfig">,
  timeoutMs: number,
): Promise<Fetched> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let answer: { status: number; ok: boolean; text: string };
  try {
    answer = await Promise.race([
      receive(deps.fetchConfig(controller.signal)),
      rejectOnAbort(controller.signal),
    ]);
  } catch {
    // A fetch rejects only when no answer came: no network, a dropped
    // connection, or the abort at the timeout.
    return { status: "unreachable" };
  } finally {
    clearTimeout(timer);
  }
  if (answer.ok) return validate(answer.text);
  const settingsError =
    answer.status === SETTINGS_INVALID_STATUS &&
    answer.text === INSTALL_SETTINGS_INVALID_TEXT;
  if (!settingsError) return { status: "unreachable" };
  return {
    status: "invalid",
    problem: `${CONFIG_PATH} answered ${answer.status}.`,
  };
}

// The body is read inside the race, so a stalled body times out too.
async function receive(
  pending: Promise<Response>,
): Promise<{ status: number; ok: boolean; text: string }> {
  const response = await pending;
  const { status, ok } = response;
  return { status, ok, text: await response.text() };
}

// Settles the race even when a fetch ignores its signal.
function rejectOnAbort(signal: AbortSignal): Promise<never> {
  return new Promise((_, reject) =>
    signal.addEventListener("abort", () => reject(signal.reason), {
      once: true,
    }),
  );
}

function validate(text: string): Fetched {
  const parsed = parseConfig(text);
  if ("problem" in parsed)
    return { status: "invalid", problem: parsed.problem };
  return { status: "valid", config: parsed.config, text };
}

function parseConfig(
  text: string,
): { config: InstallConfig } | { problem: string } {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    // An HTML error page, or a stored copy cut short or edited by hand.
    return { problem: `${CONFIG_PATH} is not JSON.` };
  }
  const result = installConfigSchema.safeParse(json);
  if (!result.success) return { problem: describeIssues(result.error) };
  return { config: result.data };
}

function readStored(deps: InstallConfigDeps, key: string): StoredRead {
  const read = readText(deps, key);
  if (read.state === "unknown") return read;
  if (read.text === null) return { state: "none", text: null };
  const parsed = parseConfig(read.text);
  if ("problem" in parsed) return { state: "none", text: read.text };
  return { state: "stored", config: parsed.config, text: read.text };
}

function readText(
  deps: Pick<InstallConfigDeps, "storage">,
  key: string,
): TextRead {
  try {
    return { state: "read", text: deps.storage()?.getItem(key) ?? null };
  } catch {
    // Blocked or failing storage: nothing is written after such a read.
    return { state: "unknown" };
  }
}

// Compare-and-set: another window may have adopted, dropped the waiting copy
// or taken a new name since this tab read them. localStorage has no
// transactions, so this narrows the race; watchInstallConfig is the backstop.
function unchangedSince(
  deps: InstallConfigDeps,
  active: string | null,
  next?: string,
): boolean {
  const current = readText(deps, INSTALL_CONFIG_KEY);
  if (current.state === "unknown" || current.text !== active) return false;
  if (next === undefined) return true;
  const waiting = readText(deps, NEXT_INSTALL_CONFIG_KEY);
  return waiting.state === "read" && waiting.text === next;
}

function removeStored(
  deps: Pick<InstallConfigDeps, "storage">,
  key: string,
): void {
  try {
    deps.storage()?.removeItem(key);
  } catch {
    // A waiting copy that stays is harmless: each start compares it with the
    // active copy, and the next refresh replaces or removes it.
  }
}

function writeStored(
  deps: Pick<InstallConfigDeps, "storage">,
  key: string,
  text: string,
): boolean {
  try {
    const storage = deps.storage();
    storage?.setItem(key, text);
    return storage !== null;
  } catch {
    // Full or blocked storage keeps no copy: the tab runs on what it holds,
    // and the next start or refresh tries again.
    return false;
  }
}

function reachStorage(
  reach: () => Storage,
): Pick<Storage, "getItem" | "setItem" | "removeItem"> | null {
  try {
    return reach();
  } catch {
    // Reading the storage throws a SecurityError when site data is blocked.
    return null;
  }
}

// Key-sorted: zod emits keys in schema order, which another release may
// change, and Reload now may apply a new release before the start that reads
// the request. The config is flat, so the key list covers every field.
function fingerprintOf(config: InstallConfig): string {
  return JSON.stringify(config, Object.keys(config).sort());
}

function storeAdoptRequest(
  deps: Pick<InstallConfigDeps, "session">,
  request: AdoptRequest,
): void {
  try {
    deps.session()?.setItem(ADOPT_REQUEST_KEY, JSON.stringify(request));
  } catch {
    // Storage that refuses the request leaves the change waiting: the next
    // start keeps the active copy and the notice offers Reload now again.
  }
}
