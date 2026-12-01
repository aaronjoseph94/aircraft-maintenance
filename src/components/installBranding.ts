/**
 * Responsibility: Applies the install's name and icons version while the app
 *   runs: the name to its subscribers and the page title, the version to the
 *   page's icon links.
 * Layer: UI. Module state read through React hooks, and the page's <link>s.
 * Dependencies: react, src/domain/installConfig.ts (InstallConfig),
 *   src/domain/productIdentity.ts (PRODUCT_NAME).
 *
 * Browsers cache an icon by its URL, so a new version in the query makes them
 * fetch the install's current icons.
 */
import { useEffect, useSyncExternalStore } from "react";
import type { InstallConfig } from "../domain/installConfig";
import { PRODUCT_NAME } from "../domain/productIdentity";

const ICON_RELS = ["icon", "apple-touch-icon"];
const VERSION_QUERY = "?v=";

let appName = PRODUCT_NAME;
const listeners = new Set<() => void>();

/**
 * Applies the install's branding at once: every {@link useInstallAppName}
 * caller gets the new name, and each icon link's `href` gets
 * `?v=<iconsVersion>` in place of any earlier version.
 *
 * @param branding - The install's name and icons version.
 * @param doc - The page whose links with an `icon` or `apple-touch-icon` rel
 *   token are versioned; links without an `href` are left alone.
 */
export function applyInstallBranding(
  branding: Pick<InstallConfig, "appName" | "iconsVersion">,
  doc: Document = document,
): void {
  appName = branding.appName;
  for (const listener of listeners) listener();
  for (const link of doc.querySelectorAll("link"))
    if (ICON_RELS.some((rel) => link.relList.contains(rel)))
      versionHref(link, branding.iconsVersion);
}

/**
 * The install's name, for the page title.
 *
 * @returns The last name {@link applyInstallBranding} applied, or
 *   `PRODUCT_NAME` before the first call; server rendering reads the same.
 */
export function useInstallAppName(): string {
  return useSyncExternalStore(subscribe, readAppName, readAppName);
}

/**
 * Titles the page with the install's name, after the screen's own title when
 * it has one, again whenever the name changes. Browser history, tabs and
 * screen-reader page announcements tell pages apart by the title.
 *
 * @param screen - The screen's title, such as "Overview"; none on the screens
 *   before the workspace.
 */
export function useInstallTitle(screen?: string): void {
  const appName = useInstallAppName();
  useEffect(() => {
    document.title = screen === undefined ? appName : `${screen} · ${appName}`;
  }, [screen, appName]);
}

function versionHref(link: HTMLLinkElement, iconsVersion: string): void {
  const href = link.getAttribute("href");
  if (href === null) return;
  const unversioned = href.split(VERSION_QUERY)[0];
  link.setAttribute("href", unversioned + VERSION_QUERY + iconsVersion);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function readAppName(): string {
  return appName;
}
