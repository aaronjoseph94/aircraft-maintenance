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
import { requestAdoption } from "../data/installConfig";
import { applyWaitingUpdate, checkForAppUpdate } from "./appUpdate";

/**
 * How long Reload now waits for the server to offer a newer version of the
 * app before it reloads the version it has.
 */
export const UPDATE_CHECK_TIMEOUT_MS = 5_000;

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
 *   backend: only then is adoption requested, for this exact copy
 *   ({@link requestAdoption}).
 * @param options.override - A system administrator's choice, after exporting
 *   every pending entry, to move with work still waiting.
 * @param deps - The update check and the reload; the browser's by default.
 * @returns Once a waiting update is applied, whose activation reloads the
 *   page, or once the page reloads. A check that fails or passes
 *   {@link UPDATE_CHECK_TIMEOUT_MS} reloads the version the page has. When
 *   the new version reads the waiting copy differently, its start keeps the
 *   copy waiting, and the notice offers Reload now once more.
 */
export async function reloadForInstallChange(
  next: InstallConfig,
  options: { namespaceChange: boolean; override: boolean },
  deps: ReloadDeps = defaultReloadDeps,
): Promise<void> {
  if (options.namespaceChange)
    requestAdoption(next, { override: options.override });
  await checkWithin(deps.checkForUpdate, UPDATE_CHECK_TIMEOUT_MS);
  if (!(await applyWaitingUpdate())) deps.reload();
}

async function checkWithin(
  check: () => Promise<void>,
  timeoutMs: number,
): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, timeoutMs);
  });
  try {
    await Promise.race([check(), timeout]);
  } catch {
    // Offline, or with the server down, the check fails: the person asked to
    // reload, so the page reloads on the version it has.
  } finally {
    clearTimeout(timer);
  }
}
