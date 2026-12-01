/**
 * Responsibility: Offers a waiting app update, checks for one on request,
 *   and applies it.
 * Layer: UI. A notice component and the module state it reads; the service
 *   worker registration in src/main.tsx hands it the update.
 * Dependencies: react, @phosphor-icons/react.
 *
 * Kept apart from the workspace's one-line notice so a later notice (such as
 * "Entry saved") cannot replace the offer before the user acts on it.
 */
import { useState, useSyncExternalStore } from "react";
import { X } from "@phosphor-icons/react";

/** Activates the waiting service worker; the page then reloads itself. */
export type ApplyUpdate = () => Promise<void>;

// The registration reloads the page once the new worker takes control. If it
// never does (another tab already applied the update, so this page has no
// waiting worker to switch, or the apply itself hangs), reload anyway, so
// Reload now never leaves the page as it was.
const RELOAD_FALLBACK_MS = 4000;

let offered: ApplyUpdate | null = null;
let offerCount = 0;
const listeners = new Set<() => void>();

/**
 * Shows the update notice in the open workspace, replacing any earlier offer.
 *
 * @param apply - Activates the waiting worker (vite-plugin-pwa's
 *   `updateSW`).
 */
export function offerAppUpdate(apply: ApplyUpdate) {
  offered = apply;
  offerCount += 1;
  for (const listener of listeners) listener();
}

/**
 * Asks the server for a newer version of the app, and waits until the newest
 * one is offered, so {@link applyWaitingUpdate} applies that one. While a
 * version installs, an update offered before it does not count: on a page
 * left open across two deploys, it is the older one.
 *
 * @returns Once the newest version is offered, or at once when the server has
 *   no newer version or the browser has no service worker. A version still
 *   installing (it downloads the whole shell) or failing to install holds it:
 *   bound the wait.
 * @throws The browser's error when the server cannot be reached.
 */
export async function checkForAppUpdate(): Promise<void> {
  if (!("serviceWorker" in navigator)) return;
  const registration = await navigator.serviceWorker.getRegistration();
  if (registration === undefined) return;
  await registration.update();
  if (registration.installing !== null) return untilOfferedAfter(offerCount);
  if (registration.waiting !== null) await untilOfferedAfter(0);
}

/**
 * Applies the offered update: the waiting worker takes control, and this page
 * reloads into the new version, as does every other open window that was
 * offered it. This page reloads within 4 s even if that never happens.
 *
 * @param onControlled - Runs once the new version controls this page, just
 *   before the page reloads into it; never once the 4 s reload has gone
 *   ahead on the old version.
 * @returns True when an update was offered and applied; false, with nothing
 *   done, when none is.
 */
export async function applyWaitingUpdate(
  onControlled?: () => void,
): Promise<boolean> {
  const apply = offered;
  if (apply === null) return false;
  const stopWatching = watchControl(onControlled);
  setTimeout(() => {
    stopWatching();
    location.reload();
  }, RELOAD_FALLBACK_MS);
  await apply();
  return true;
}

/**
 * The update notice: "A new version is ready. Save any open form first." with
 * a Reload now button that activates the waiting worker and reloads the page.
 * The warning stays because a reload discards input not yet saved.
 *
 * @returns The notice, or nothing while no update waits or after the user
 *   dismissed it.
 */
export function AppUpdateNotice() {
  const apply = useSyncExternalStore(subscribe, () => offered);
  const [reloading, setReloading] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  if (!apply || dismissed) return null;
  const reload = () => {
    setReloading(true);
    void applyWaitingUpdate();
  };
  return (
    <div className="notice app-update" role="status">
      <span>A new version is ready. Save any open form first.</span>
      <span className="app-update-actions">
        <button
          type="button"
          className="button primary small"
          disabled={reloading}
          onClick={reload}
        >
          {reloading ? "Reloading…" : "Reload now"}
        </button>
        <button
          type="button"
          className="icon-button"
          aria-label="Dismiss update notice"
          onClick={() => setDismissed(true)}
        >
          <X size={16} aria-hidden="true" />
        </button>
      </span>
    </div>
  );
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// vite-plugin-pwa offers a found version only once it has installed, and the
// page's own update a moment later (workbox-window's "waiting" event).
function untilOfferedAfter(count: number): Promise<void> {
  return new Promise((resolve) => {
    const settle = () => {
      if (offerCount <= count) return;
      listeners.delete(settle);
      resolve();
    };
    listeners.add(settle);
    settle();
  });
}

// registerSW reloads the page from workbox-window's "controllerchange"
// listener, added at registration; this one runs in the same event, before
// the page unloads, so what it stores reaches the reloaded page.
function watchControl(onControlled?: () => void): () => void {
  if (onControlled === undefined || !("serviceWorker" in navigator))
    return () => {};
  const container = navigator.serviceWorker;
  container.addEventListener("controllerchange", onControlled, { once: true });
  return () => container.removeEventListener("controllerchange", onControlled);
}
