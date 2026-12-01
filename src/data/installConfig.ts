/**
 * Responsibility: Loads this install's config at start-up: the copy stored on
 *   the device at once, else `/config.json`, stored before it resolves.
 * Layer: Data. Device storage and one fetch, behind injectable deps; no React,
 *   no DOM.
 * Dependencies: src/domain/installConfig.ts (schema, describeIssues, the
 *   Worker's settings error text).
 *
 * Pilots open the app offline, so a device holding a valid copy never waits on
 * the network. A first load stores the server's copy before it resolves, so a
 * device holding a snapshot or an outbox also holds the config naming their
 * backend, except when its storage could not be read or refused the write:
 * the app then runs on the fetched copy in memory, and the next start fetches.
 */
import {
  INSTALL_SETTINGS_INVALID_TEXT,
  describeIssues,
  installConfigSchema,
  type InstallConfig,
} from "../domain/installConfig";

/** The localStorage key of the copy this device starts from. */
export const INSTALL_CONFIG_KEY = "mr-install-config";
/** The localStorage key of a fetched copy waiting for a later start. */
export const NEXT_INSTALL_CONFIG_KEY = "mr-install-config-next";
/** How long a device with no stored copy waits for `/config.json`. */
export const FIRST_LOAD_TIMEOUT_MS = 10_000;
/** How long a background refresh waits before keeping the stored copy. */
export const REFRESH_TIMEOUT_MS = 8_000;

const CONFIG_PATH = "/config.json";
// The Worker answers 500 with INSTALL_SETTINGS_INVALID_TEXT when the install's
// variables do not validate. Cloudflare's page for a Worker that threw is a
// 500 too, so only that exact answer reads as invalid. Any other failure (a
// missing route, the free plan's 429, a gateway's 502) is the network's or
// the platform's, and Try again may clear it.
const SETTINGS_INVALID_STATUS = 500;

/** What the loader reads and fetches through; tests pass fakes. */
export interface InstallConfigDeps {
  /** The device's storage, or null when the browser blocks it. */
  storage(): Pick<Storage, "getItem" | "setItem" | "removeItem"> | null;
  /** Requests `/config.json`; the signal aborts it at the timeout. */
  fetchConfig(signal: AbortSignal): Promise<Response>;
}

/** The browser's localStorage, and `/config.json` past the HTTP cache. */
export const defaultInstallConfigDeps: InstallConfigDeps = {
  storage() {
    try {
      return localStorage;
    } catch {
      // Reading localStorage throws a SecurityError when site data is blocked.
      return null;
    }
  },
  fetchConfig: (signal) => fetch(CONFIG_PATH, { cache: "no-store", signal }),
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
 * How a start ended: ready to boot, or a set-up screen with Try again.
 * `invalid` carries what was wrong with the config, for diagnosis.
 */
export type StartResult =
  | { status: "ready"; held: HeldConfig }
  | { status: "offline" }
  | { status: "invalid"; problem: string };

type Fetched =
  | { status: "unreachable" }
  | { status: "invalid"; problem: string }
  | { status: "valid"; config: InstallConfig; text: string };

// What a key holds. `none` keeps unusable text, which is still what the
// storage holds; `unknown` is a read that threw, so a copy may be there unseen.
type StoredRead =
  | { state: "stored"; config: InstallConfig; text: string }
  | { state: "none"; text: string | null }
  | { state: "unknown" };

/**
 * The device namespace a config's outbox and snapshot live under.
 *
 * @param config - A validated config.
 * @returns `"live:<convexUrl>"`, or `"demo"` when there is no backend.
 */
export function outboxNamespaceOf(config: InstallConfig): string {
  return config.convexUrl === undefined ? "demo" : "live:" + config.convexUrl;
}

/**
 * Finds the config to start with: a valid stored copy at once, without
 * fetching; otherwise `/config.json`, waiting at most
 * {@link FIRST_LOAD_TIMEOUT_MS}. A corrupt or invalid copy counts as none.
 *
 * @param deps - Storage and fetch; the browser's by default.
 * @param onWaiting - Called once, before a first-load fetch, to show loading.
 * @returns `ready` with the held config. A first load stores the server's
 *   exact text before it resolves, unless the stored copy could not be read:
 *   then nothing is written, so a copy naming another backend is never
 *   replaced. Blocked storage still gives `ready`, and the next start fetches
 *   again. `invalid` when `/config.json` answers the Worker's settings error
 *   or a config that fails the schema; `offline` on any other failure.
 */
export async function startInstallConfig(
  deps: InstallConfigDeps = defaultInstallConfigDeps,
  onWaiting?: () => void,
): Promise<StartResult> {
  const read = readStored(deps, INSTALL_CONFIG_KEY);
  if (read.state === "stored") return ready(read.config, read.text);
  onWaiting?.();
  const fetched = await fetchInstallConfig(deps, FIRST_LOAD_TIMEOUT_MS);
  if (fetched.status === "unreachable") return { status: "offline" };
  if (fetched.status === "invalid") return fetched;
  if (read.state === "unknown") return ready(fetched.config, null);
  const written = writeStored(deps, INSTALL_CONFIG_KEY, fetched.text);
  return ready(fetched.config, written ? fetched.text : read.text);
}

function ready(config: InstallConfig, stored: string | null): StartResult {
  return { status: "ready", held: { config, stored } };
}

async function fetchInstallConfig(
  deps: InstallConfigDeps,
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
  let text: string | null;
  try {
    text = deps.storage()?.getItem(key) ?? null;
  } catch {
    // Blocked or failing storage: the start fetches, and writes nothing.
    return { state: "unknown" };
  }
  if (text === null) return { state: "none", text };
  const parsed = parseConfig(text);
  if ("problem" in parsed) return { state: "none", text };
  return { state: "stored", config: parsed.config, text };
}

function writeStored(
  deps: InstallConfigDeps,
  key: string,
  text: string,
): boolean {
  try {
    const storage = deps.storage();
    storage?.setItem(key, text);
    return storage !== null;
  } catch {
    // Full or blocked storage keeps no copy: this start still boots, and the
    // next one fetches again.
    return false;
  }
}
