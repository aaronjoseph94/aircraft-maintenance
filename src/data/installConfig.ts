/**
 * Responsibility: Loads this install's config at start-up: the copy stored on
 *   the device at once, else `/config.json`, stored before it resolves.
 * Layer: Data. Device storage and one fetch, behind injectable deps; no React,
 *   no DOM.
 * Dependencies: src/domain/installConfig.ts (schema, describeIssues).
 *
 * Pilots open the app offline, so a device holding a valid copy never waits on
 * the network. The copy is stored before the Convex client exists, so a device
 * holding a snapshot or an outbox also holds the config naming their backend.
 */
import {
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
// The Worker answers 500 only when the install's variables do not validate.
// Any other failure (a missing route, the free plan's 429, a gateway's 502)
// is the network's, and Try again may clear it.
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
   * {@link INSTALL_CONFIG_KEY}; null when it read none and could write none.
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
 *   exact text before it resolves; blocked storage still gives `ready`, and
 *   the next start fetches again. `invalid` when `/config.json` answers 500
 *   or a config that fails the schema; `offline` on any other failure.
 */
export async function startInstallConfig(
  deps: InstallConfigDeps = defaultInstallConfigDeps,
  onWaiting?: () => void,
): Promise<StartResult> {
  const storedText = readStored(deps, INSTALL_CONFIG_KEY);
  const stored = storedText === null ? undefined : parseConfig(storedText);
  if (stored && "config" in stored)
    return {
      status: "ready",
      held: { config: stored.config, stored: storedText },
    };
  onWaiting?.();
  const fetched = await fetchInstallConfig(deps, FIRST_LOAD_TIMEOUT_MS);
  if (fetched.status === "unreachable") return { status: "offline" };
  if (fetched.status === "invalid") return fetched;
  const written = writeStored(deps, INSTALL_CONFIG_KEY, fetched.text);
  const held = {
    config: fetched.config,
    stored: written ? fetched.text : storedText,
  };
  return { status: "ready", held };
}

async function fetchInstallConfig(
  deps: InstallConfigDeps,
  timeoutMs: number,
): Promise<Fetched> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let answer: { status: number; text?: string };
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
  if (answer.text !== undefined) return validate(answer.text);
  if (answer.status !== SETTINGS_INVALID_STATUS)
    return { status: "unreachable" };
  return {
    status: "invalid",
    problem: `${CONFIG_PATH} answered ${answer.status}.`,
  };
}

// The body is read inside the race, so a stalled body times out too.
async function receive(
  pending: Promise<Response>,
): Promise<{ status: number; text?: string }> {
  const response = await pending;
  if (!response.ok) return { status: response.status };
  return { status: response.status, text: await response.text() };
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

function readStored(deps: InstallConfigDeps, key: string): string | null {
  try {
    return deps.storage()?.getItem(key) ?? null;
  } catch {
    // Blocked storage reads as no copy; the start fetches instead.
    return null;
  }
}

function writeStored(
  deps: InstallConfigDeps,
  key: string,
  text: string,
): boolean {
  const storage = deps.storage();
  if (!storage) return false;
  try {
    storage.setItem(key, text);
    return true;
  } catch {
    // Full or blocked storage keeps no copy: this start still boots, and the
    // next one fetches again.
    return false;
  }
}
