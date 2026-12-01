/**
 * Responsibility: Reloads the app into a changed install config, through the
 *   newest version of the app.
 * Layer: UI. Page actions (session storage, the service worker, reload);
 *   no React.
 * Dependencies: src/components/appUpdate.tsx, src/data/installConfig.ts,
 *   src/domain/installConfig.ts.
 *
 * A cached shell keeps the CSP it was cached with, and a reload goes through
 * the active service worker, never a waiting one: only the newest version can
 * reach a backend added since (ADR-0016).
 */
import type { InstallConfig } from "../domain/installConfig";
import {
  defaultInstallConfigDeps,
  requestAdoption,
} from "../data/installConfig";
import { applyWaitingUpdate, checkForAppUpdate } from "./appUpdate";

/**
 * How long Reload now waits for the server to offer a newer version of the
 * app. Past it, the page reloads on the version it has, and a backend change
 * keeps waiting.
 */
export const UPDATE_CHECK_TIMEOUT_MS = 5_000;

const UNFINISHED_RELOAD_KEY = "mr-install-reload-unfinished";

interface ReloadDeps {
  /** Asks for a newer version; settles once it is offered or none is found. */
  checkForUpdate(): Promise<void>;
  /** Reloads the page on the version it has. */
  reload(): void;
}

const defaultReloadDeps: ReloadDeps = {
  checkForUpdate: checkForAppUpdate,
  reload: () => location.reload(),
};

/**
 * Reload now for a changed install config: the next start in this tab reads
 * it, on the newest version of the app the server offers.
 *
 * @param next - The waiting config the person saw.
 * @param options.namespaceChange - Whether it moves the device to another
 *   backend. Only then is adoption requested ({@link requestAdoption}), for
 *   this exact copy, and only once the check has finished: right before a
 *   plain reload, or, when an update is applied, once the new version
 *   controls the page. After a check that failed or passed
 *   {@link UPDATE_CHECK_TIMEOUT_MS}, or an update that never took control,
 *   the change keeps waiting for one more press, and
 *   {@link takeUnfinishedReload} says so after the reload.
 * @param options.override - A system administrator's choice, after exporting
 *   every pending entry, to move with work still waiting.
 * @param deps - The update check and the reload; the browser's by default.
 * @returns Once a waiting update is applied, whose activation reloads the
 *   page, or once the page reloads. When the new version reads the waiting
 *   copy differently, its start keeps the copy waiting, and the notice offers
 *   Reload now once more.
 */
export async function reloadForInstallChange(
  next: InstallConfig,
  options: { namespaceChange: boolean; override: boolean },
  deps: ReloadDeps = defaultReloadDeps,
): Promise<void> {
  const checked = await checkWithin(deps.checkForUpdate);
  const adopt = options.namespaceChange
    ? () => askToAdopt(next, options.override, checked)
    : undefined;
  // Unfinished until the new version controls the page: the backstop reload
  // after a failed activation goes through the old one.
  if (adopt) markUnfinished(true);
  if (await applyWaitingUpdate(adopt)) return;
  adopt?.();
  deps.reload();
}

/**
 * Whether this tab's last Reload now for a backend change reloaded without
 * requesting it, because its check failed, the newest version was still
 * installing, or the new version never took control: the change still waits,
 * and one more press applies it.
 *
 * @returns True once after such a reload, then false; false when session
 *   storage is blocked.
 */
export function takeUnfinishedReload(): boolean {
  try {
    const session = defaultInstallConfigDeps.session();
    if (session === null || session.getItem(UNFINISHED_RELOAD_KEY) === null)
      return false;
    session.removeItem(UNFINISHED_RELOAD_KEY);
    return true;
  } catch {
    // Storage that fails to read holds no mark: the notice still offers
    // Reload now for the waiting change, only without the reason.
    return false;
  }
}

// Resolves true when the check finished in time; false when it failed
// (offline, or the server down) or passed the limit.
async function checkWithin(check: () => Promise<void>): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), UPDATE_CHECK_TIMEOUT_MS);
  });
  try {
    return await Promise.race([check().then(() => true), timeout]);
  } catch {
    // The person asked to reload, so the page reloads on the version it has.
    return false;
  } finally {
    clearTimeout(timer);
  }
}

// Never adopt a new backend on an old shell, whose CSP may block it: a check
// that did not finish may leave the newest version installing. The mark lets
// the notice ask for one more press.
function askToAdopt(
  next: InstallConfig,
  override: boolean,
  checked: boolean,
): void {
  markUnfinished(!checked);
  if (checked) requestAdoption(next, { override });
}

function markUnfinished(unfinished: boolean): void {
  try {
    const session = defaultInstallConfigDeps.session();
    if (unfinished) session?.setItem(UNFINISHED_RELOAD_KEY, "true");
    else session?.removeItem(UNFINISHED_RELOAD_KEY);
  } catch {
    // A refused mark loses only the reason: the change still waits, and the
    // notice still offers Reload now.
  }
}
