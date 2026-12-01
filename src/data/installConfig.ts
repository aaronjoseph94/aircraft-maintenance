/**
 * Responsibility: Loads this install's config at start-up, keeps it current
 *   while the app is open, and decides when a changed config is adopted.
 * Layer: Data. Device and session storage, the device cache's count and one
 *   fetch, behind injectable deps; no React. Window storage events only.
 * Dependencies: zod, src/domain/installConfig.ts (schema, describeIssues, the
 *   Worker's settings error text), src/data/local.ts (unsyncedCounts).
 *
 * Pilots open the app offline, so a device holding a valid copy never waits on
 * the network. A first load stores the server's copy before it resolves, so a
 * device holding a snapshot or an outbox also holds the config naming their
 * backend, except when its storage could not be read or refused the write:
 * the app then runs on the fetched copy in memory, and the next start fetches.
 * A new backend means a new namespace, with no snapshot or sign-in and the old
 * one's entries left behind (ADR-0016), so it is adopted only at an online
 * start the person asked for, with nothing waiting; and no window writes over
 * a copy another window changed.
 */
import { z } from "zod";
import {
  INSTALL_SETTINGS_INVALID_TEXT,
  describeIssues,
  installConfigSchema,
  type InstallConfig,
} from "../domain/installConfig";
import { UNKNOWN_NAMESPACE, unsyncedCounts } from "./local";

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
 * to adopt a waiting backend change; that start removes it.
 */
export const ADOPT_REQUEST_KEY = "mr-install-adopt";

const CONFIG_PATH = "/config.json";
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
}

/**
 * The browser's localStorage and sessionStorage, `navigator.onLine`,
 * `/config.json` past the HTTP cache, and the device cache's own count.
 */
export const defaultInstallConfigDeps: InstallConfigDeps = {
  storage: () => reachStorage(() => localStorage),
  session: () => reachStorage(() => sessionStorage),
  isOnline: () => navigator.onLine,
  fetchConfig: (signal) => fetch(CONFIG_PATH, { cache: "no-store", signal }),
  unsyncedCounts,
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
 * A waiting config a start kept for later, and why: `offline`;
 * `not-requested` (no Reload now for this exact copy, or the copy could not
 * be stored as the active one); `unsynced` (entries or photos wait in the
 * active namespace, or under no known one); `count-timeout` (the count failed
 * or passed {@link UNSYNCED_COUNT_TIMEOUT_MS}). Only `not-requested` applies
 * to a change that keeps the namespace.
 */
export interface WaitingChange {
  next: InstallConfig;
  namespaceChange: boolean;
  reason: "offline" | "not-requested" | "unsynced" | "count-timeout";
}

/**
 * How a start ended: ready to boot, or a set-up screen with Try again.
 * `ready` names any change kept waiting, and the namespaces other than the
 * active one and the demo's that still hold entries or photos, with their
 * counts. `invalid` carries what was wrong with the config, for diagnosis.
 */
export type StartResult =
  | {
      status: "ready";
      held: HeldConfig;
      waiting?: WaitingChange;
      stranded: ReadonlyMap<string, number>;
    }
  | { status: "offline" }
  | { status: "invalid"; problem: string };

/** How a newer config differs: see {@link classifyChange}. */
export type ConfigChange = "same" | "live" | "restart";

/**
 * How a refresh ended. `live`: the new name or icons are stored and apply
 * now. `restart`: the new config waits for a start, and its live fields
 * apply now. `changed-elsewhere`: another window changed the stored copy, so
 * this one must stop. `unreachable` also covers storage that cannot be read.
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
  | { status: "changed-elsewhere" };

type Counts = ReadonlyMap<string, number> | undefined;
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
 *   every pending entry, to adopt with entries or photos still waiting.
 * @param deps - Session storage; the browser's by default. When it is
 *   blocked nothing is stored, and the next start keeps the active copy.
 */
export function requestAdoption(
  next: InstallConfig,
  options: { override: boolean },
  deps: Pick<InstallConfigDeps, "session"> = defaultInstallConfigDeps,
): void {
  const request: AdoptRequest = {
    fingerprint: fingerprintOf(next),
    override: options.override,
  };
  try {
    deps.session()?.setItem(ADOPT_REQUEST_KEY, JSON.stringify(request));
  } catch {
    // Storage that refuses the request leaves the change waiting: the next
    // start keeps the active copy and the notice offers Reload now again.
  }
}

/**
 * Finds the config to start with: a valid stored copy at once, else
 * `/config.json` within {@link FIRST_LOAD_TIMEOUT_MS}; a corrupt or invalid
 * copy counts as none. A waiting copy is adopted unless it changes the
 * namespace; a backend change also needs a connection, this tab's
 * {@link requestAdoption} for that exact copy (used up here), and nothing
 * waiting in the active namespace or under no known one, or the override.
 *
 * @param deps - Storage, the connection, fetch and the count; the browser's.
 * @param onWaiting - Called once, before a first-load fetch, to show loading.
 * @returns `ready` with the held config, any change kept `waiting`, and the
 *   `stranded` counts, counted within {@link UNSYNCED_COUNT_TIMEOUT_MS}. A
 *   first load stores the server's exact text and drops a waiting copy,
 *   unless the stored copy could not be read; blocked storage still gives
 *   `ready`. `invalid` for the Worker's settings error or a config failing
 *   the schema; `offline` for any other failure.
 */
export async function startInstallConfig(
  deps: InstallConfigDeps = defaultInstallConfigDeps,
  onWaiting?: () => void,
): Promise<StartResult> {
  const request = takeAdoptRequest(deps);
  const read = readStored(deps, INSTALL_CONFIG_KEY);
  if (read.state === "stored") return startFromStored(deps, read, request);
  onWaiting?.();
  const fetched = await fetchInstallConfig(deps, FIRST_LOAD_TIMEOUT_MS);
  if (fetched.status === "unreachable") return { status: "offline" };
  if (fetched.status === "invalid") return fetched;
  const stored =
    read.state === "unknown" ? null : storeFirstCopy(deps, fetched, read.text);
  return ready(fetched.config, stored, await countUnsynced(deps));
}

/**
 * Fetches `/config.json` again while the app is open, waiting at most
 * {@link REFRESH_TIMEOUT_MS}, and stores what changed. It writes only while
 * the stored copy is still the one this tab holds (compare-and-set), so a
 * window on an old copy never writes it back over another window's adoption.
 * A restart change is stored as the waiting copy and never adopted here: the
 * next start decides, with the outbox counted then.
 *
 * @param held - The config this tab runs on, and the text it last stored.
 * @param deps - Storage and fetch; the browser's by default.
 * @returns The {@link RefreshResult}. `unchanged` and `live` remove a
 *   waiting copy the server no longer serves; `invalid` keeps both copies.
 */
export async function refreshInstallConfig(
  held: HeldConfig,
  deps: Pick<
    InstallConfigDeps,
    "storage" | "fetchConfig"
  > = defaultInstallConfigDeps,
): Promise<RefreshResult> {
  const fetched = await fetchInstallConfig(deps, REFRESH_TIMEOUT_MS);
  const current = readText(deps, INSTALL_CONFIG_KEY);
  if (current.state === "unknown") return { status: "unreachable" };
  if (current.text !== held.stored) return { status: "changed-elsewhere" };
  if (fetched.status !== "valid") return fetched;
  const change = classifyChange(held.config, fetched.config);
  if (change === "restart") return storeRestart(deps, held, fetched);
  removeStored(deps, NEXT_INSTALL_CONFIG_KEY);
  if (change === "same") return { status: "unchanged" };
  const written = writeStored(deps, INSTALL_CONFIG_KEY, fetched.text);
  const stored = written ? fetched.text : held.stored;
  return { status: "live", held: { config: fetched.config, stored } };
}

/**
 * Calls back when another window stores a different active copy: this
 * window then runs on settings the device no longer holds, so it must stop
 * queueing entries and reload.
 *
 * @param held - The config this tab runs on; watch again with the new one
 *   after a refresh returns it.
 * @param onChangedElsewhere - Called for each such change.
 * @param target - Where `storage` events arrive; the window by default.
 * @returns A function that stops watching.
 */
export function watchInstallConfig(
  held: HeldConfig,
  onChangedElsewhere: () => void,
  target: Pick<Window, "addEventListener" | "removeEventListener"> = window,
): () => void {
  const listener = (event: StorageEvent) => {
    if (event.key === INSTALL_CONFIG_KEY && event.newValue !== held.stored)
      onChangedElsewhere();
  };
  target.addEventListener("storage", listener);
  return () => target.removeEventListener("storage", listener);
}

async function startFromStored(
  deps: InstallConfigDeps,
  active: StoredCopy,
  request: AdoptRequest | undefined,
): Promise<StartResult> {
  const next = takeWaitingCopy(deps, active);
  const counts = await countUnsynced(deps);
  if (next === undefined) return ready(active.config, active.text, counts);
  const namespaceChange = changesNamespace(active.config, next.config);
  const reason = namespaceChange
    ? holdReason(deps.isOnline(), request, next, counts, active)
    : undefined;
  if (reason === undefined && replaceStored(deps, active.text, next.text)) {
    removeStored(deps, NEXT_INSTALL_CONFIG_KEY);
    return ready(next.config, next.text, counts);
  }
  const waiting: WaitingChange = {
    next: next.config,
    namespaceChange,
    reason: reason ?? "not-requested",
  };
  return { ...ready(active.config, active.text, counts), waiting };
}

// Correction 3 (review M1, S2): the new namespace has no snapshot and no
// sign-in, so only an online start may move to it, only when the person asked,
// and only when nothing would be left behind. A photo under no known
// namespace may be the active one's. The override is an administrator's,
// made after exporting every pending entry on the device.
function holdReason(
  online: boolean,
  request: AdoptRequest | undefined,
  next: StoredCopy,
  counts: Counts,
  active: StoredCopy,
): WaitingChange["reason"] | undefined {
  if (!online) return "offline";
  if (request?.fingerprint !== fingerprintOf(next.config))
    return "not-requested";
  if (request.override) return undefined;
  if (counts === undefined) return "count-timeout";
  const waiting =
    (counts.get(outboxNamespaceOf(active.config)) ?? 0) +
    (counts.get(UNKNOWN_NAMESPACE) ?? 0);
  return waiting > 0 ? "unsynced" : undefined;
}

function ready(
  config: InstallConfig,
  stored: string | null,
  counts: Counts,
): Extract<StartResult, { status: "ready" }> {
  return {
    status: "ready",
    held: { config, stored },
    stranded: strandedIn(counts, outboxNamespaceOf(config)),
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
  writeStored(deps, NEXT_INSTALL_CONFIG_KEY, fetched.text);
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

// The server's fresh copy supersedes any waiting copy left from before.
function storeFirstCopy(
  deps: InstallConfigDeps,
  fetched: StoredCopy,
  previous: string | null,
): string | null {
  if (!writeStored(deps, INSTALL_CONFIG_KEY, fetched.text)) return previous;
  removeStored(deps, NEXT_INSTALL_CONFIG_KEY);
  return fetched.text;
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

// An IndexedDB open can block behind another tab's upgrade (review S2), and a
// start must never leave a blank page.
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

// Compare-and-set: another window may have adopted, or taken a new name,
// since this tab read the active copy.
function replaceStored(
  deps: InstallConfigDeps,
  expected: string,
  text: string,
): boolean {
  const current = readText(deps, INSTALL_CONFIG_KEY);
  if (current.state === "unknown" || current.text !== expected) return false;
  return writeStored(deps, INSTALL_CONFIG_KEY, text);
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

// Key-sorted, so the request matches the waiting copy whatever the order of
// the server's text. The config is flat: the key list covers every field.
function fingerprintOf(config: InstallConfig): string {
  return JSON.stringify(config, Object.keys(config).sort());
}
