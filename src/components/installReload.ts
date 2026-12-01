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
  ADOPT_REQUEST_KEY,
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

/**
 * How long this page may still be here after Reload now asked it to reload
 * before the reload counts as cancelled, as by an unsaved-changes prompt
 * answered "Stay": its adoption request is then taken back. Counted from the
 * end of the update check, it outlasts the 4 s wait for the new version to
 * take control plus a slow reload.
 */
export const RELOAD_CANCELLED_AFTER_MS = 10_000;

const UNFINISHED_RELOAD_KEY = "mr-install-reload-unfinished";
let presses = 0;

interface ReloadDeps {
  /** Asks for a newer version; settles once it can be applied or none is. */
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
 * it, on the newest version of the app the server offers. If this page is
 * still here {@link RELOAD_CANCELLED_AFTER_MS} later, the reload was
 * cancelled and the adoption request is taken back.
 *
 * @param next - The waiting config the person saw.
 * @param options - `namespaceChange`: it moves the device to another backend,
 *   so adoption is requested ({@link requestAdoption}); `override`: a system
 *   administrator's choice, after exporting every pending entry.
 * @param deps - The update check and the reload; the browser's by default.
 * @returns Once an update is applied or the page reloads.
 */
export async function reloadForInstallChange(
  next: InstallConfig,
  options: { namespaceChange: boolean; override: boolean },
  deps: ReloadDeps = defaultReloadDeps,
): Promise<void> {
  const press = ++presses;
  const checked = await checkWithin(deps.checkForUpdate);
  if (options.namespaceChange) markUnfinished(true);
  const request =
    options.namespaceChange && checked
      ? () => requestOnNewest(next, options.override)
      : undefined;
  takeBackIfStillHere(press);
  if (await applyWaitingUpdate(request)) return;
  request?.();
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

// A page that reloads takes this timer with it. One still here was not
// reloaded, so its request must not adopt at some later reload over work
// queued since. A timer is used rather than writing the request at
// "pagehide": the request stays written before the reload, where the next
// page was seen to read it, and no unload event is relied on. A later press
// owns the request it wrote.
function takeBackIfStillHere(press: number): void {
  setTimeout(() => {
    if (press === presses) removeAdoptRequest();
  }, RELOAD_CANCELLED_AFTER_MS);
}

function removeAdoptRequest(): void {
  try {
    defaultInstallConfigDeps.session()?.removeItem(ADOPT_REQUEST_KEY);
  } catch {
    // Blocked or failing session storage: nothing more can be done from this
    // page, and the next start reads the request once.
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

// Never adopt a new backend on an old shell, whose CSP may block it. The
// request is written only after a check that finished, right before a plain
// reload or, for an applied update, once the new version controls the page.
// Until then the press stays marked unfinished (a failed or slow check, or a
// version that never took control), so the notice can ask for one more. A new
// version that reads the waiting copy differently also needs one, unmarked.
function requestOnNewest(next: InstallConfig, override: boolean): void {
  markUnfinished(false);
  requestAdoption(next, { override });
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
