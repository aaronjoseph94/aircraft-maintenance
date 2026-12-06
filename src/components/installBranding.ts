/**
 * Responsibility: Applies the install's name, environment, icons version,
 *   accent and logo version while the app runs: the name to the page title,
 *   the environment to the screens that label staging, the icons version to
 *   the page's icon links, the accent to <html data-accent>, the logo version
 *   to the logo's readers; the profile's name, accent and logo win over the
 *   config's once the workspace has them.
 * Layer: UI. Module state read through React hooks, and the page's <html>,
 *   <link>s and browser bar.
 * Dependencies: react, src/data/store.ts, src/domain/branding.ts,
 *   src/domain/hiddenCharacters.ts,
 *   src/domain/installConfig.ts (types), src/domain/installProfile.ts
 *   (type), src/domain/organization.ts, src/domain/productIdentity.ts,
 *   ./browserBar.
 *
 * Browsers cache an icon by its URL, so a new version in the query makes them
 * fetch the install's current icons. The config comes before sign-in and the
 * profile after, so a save shows at once on every signed-in screen while the
 * Worker's copy of /config.json catches up.
 */
import { useEffect, useSyncExternalStore } from "react";
import { useWorkspace } from "../data/store";
import {
  ACCENT_PRESETS,
  accentOf,
  brandingOf,
  DEFAULT_ACCENT,
  type AccentId,
} from "../domain/branding";
import { withoutHiddenCharacters } from "../domain/hiddenCharacters";
import type {
  InstallConfig,
  InstallEnvironment,
} from "../domain/installConfig";
import type { CachedProfile } from "../domain/installProfile";
import { organizationOf } from "../domain/organization";
import { PRODUCT_NAME } from "../domain/productIdentity";
import { paintBrowserBar } from "./browserBar";

const ICON_RELS = ["icon", "apple-touch-icon"];
const VERSION_QUERY = "?v=";
// public/theme-init.js reads this key to paint the same accent before the
// app loads, so a reload never flashes the config's accent first.
const ACCENT_KEY = "mr-accent";
// A letter, digit, punctuation mark or symbol other than the blank Braille
// pattern (U+2800), which is a symbol that prints nothing.
const VISIBLE_CHARACTER = /(?!\u2800)[\p{L}\p{N}\p{P}\p{S}]/u;

/** What the profile shows over the config; unset fields keep the config's. */
interface ProfileOverride {
  name?: string;
  accent?: AccentId;
  /** Present once the profile has branding; its version is absent when the
   * install has no logo. */
  logo?: { version?: string };
}

let configName = PRODUCT_NAME;
let configAccent: AccentId = DEFAULT_ACCENT;
let configLogo: string | undefined;
let override: ProfileOverride = {};
// The accent theme-init.js painted, which was the profile's last time: it
// stands over the config's until the first profile call, because the stored
// config can lag a saved accent and painting it would flash between the two.
let remembered = readRememberedAccent();
let painted = remembered;
let appName = PRODUCT_NAME;
let logoVersion: string | undefined;
let environment: InstallEnvironment | undefined;
const listeners = new Set<() => void>();

/**
 * Applies the install config's branding at once: every
 * {@link useInstallAppName} and {@link useInstallEnvironment} caller gets the
 * new name and environment, unless the profile names the install; the page
 * gets the accent, unless the profile has one or, until the profile is
 * known, the last load painted a preset; and each icon link's `href` gets
 * `?v=<iconsVersion>` in place of any earlier version.
 *
 * @param branding - The install's name, environment, icons version, accent
 *   and logo version; an accent id this release lacks paints as the
 *   default.
 * @param doc - The page: its <html> takes `data-accent` (and the browser bar
 *   that accent's band colour), and its links with an `icon` or
 *   `apple-touch-icon` rel token are versioned (links without an `href` are
 *   left alone).
 */
export function applyInstallBranding(
  branding: Pick<
    InstallConfig,
    "appName" | "environment" | "iconsVersion" | "accent" | "logoVersion"
  >,
  doc: Document = document,
): void {
  configName = branding.appName;
  configAccent = accentOf(branding.accent);
  configLogo = branding.logoVersion;
  environment = branding.environment;
  paint(doc);
  for (const link of doc.querySelectorAll("link"))
    if (ICON_RELS.some((rel) => link.relList.contains(rel)))
      versionHref(link, branding.iconsVersion);
}

/**
 * Applies the install profile's name, accent and logo over the config's, or
 * restores the config's. The first call, with or without a profile, ends
 * the hold of the last load's accent.
 *
 * @param profile - The workspace's cached profile; undefined once it is
 *   gone. A copy without an organization or branding (never saved, or cached
 *   by an older release) keeps the config's name or accent.
 * @param doc - The page whose <html> takes `data-accent`, and whose browser
 *   bar takes that accent's band colour.
 */
export function applyProfileBranding(
  profile: CachedProfile | undefined,
  doc: Document = document,
): void {
  override = profile ? overrideOf(profile) : {};
  remembered = undefined;
  paint(doc);
}

/**
 * Paints the page with the open workspace's profile while the caller is
 * mounted, and with the config's branding again once it unmounts.
 */
export function useProfileBranding(): void {
  const profile = useWorkspace((x) => x.snapshot?.installProfile);
  useEffect(() => {
    applyProfileBranding(profile);
  }, [profile]);
  useEffect(() => () => applyProfileBranding(undefined), []);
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

/**
 * Reads the install's name, and renders again when it changes.
 *
 * @returns The organization's name once the profile has one, else the
 *   config's `appName`, without hidden characters; {@link PRODUCT_NAME}
 *   before any branding is applied, in server rendering, and for a name of
 *   hidden characters only.
 */
export function useInstallAppName(): string {
  return useSyncExternalStore(subscribe, readAppName, readAppName);
}

/**
 * Reads the version of the install's logo, and renders again when it
 * changes.
 *
 * @returns The profile's once it has branding (none when it has no logo),
 *   else the config's `logoVersion`; undefined before any branding is
 *   applied.
 */
export function useInstallLogoVersion(): string | undefined {
  return useSyncExternalStore(subscribe, readLogoVersion, readLogoVersion);
}

/**
 * Reads the environment of the install config this page runs on, and renders
 * again when branding is applied.
 *
 * @returns `production` or `staging`; undefined until the first
 *   {@link applyInstallBranding}, as on the set-up screens, which come before
 *   any config is known.
 */
export function useInstallEnvironment(): InstallEnvironment | undefined {
  return useSyncExternalStore(subscribe, readEnvironment, readEnvironment);
}

function overrideOf(profile: CachedProfile): ProfileOverride {
  const holder = { installProfile: profile };
  return {
    name: organizationOf(holder)?.name,
    accent: profile.branding ? brandingOf(holder).accent : undefined,
    logo: profile.branding ? { version: brandingOf(holder).logo } : undefined,
  };
}

function paint(doc: Document): void {
  appName = shownName(override.name ?? configName);
  logoVersion = override.logo ? override.logo.version : configLogo;
  const accent = override.accent ?? remembered ?? configAccent;
  doc.documentElement.setAttribute("data-accent", accent);
  paintBrowserBar(doc);
  if (accent !== painted) rememberAccent(accent);
  painted = accent;
  for (const listener of listeners) listener();
}

// A name stored before hidden characters were refused still reads; shown
// without them, it never reads differently from its letters. A name left
// with nothing visible, such as only blank Braille or lone marks, would
// show as a blank brand, so the product's name stands in.
function shownName(name: string): string {
  const shown = withoutHiddenCharacters(name).trim();
  return VISIBLE_CHARACTER.test(shown) ? shown : PRODUCT_NAME;
}

function rememberAccent(accent: AccentId): void {
  try {
    localStorage.setItem(ACCENT_KEY, accent);
  } catch {
    // Storage blocked or full: the next load paints the config's accent
    // first, then this one once the app runs.
  }
}

function readRememberedAccent(): AccentId | undefined {
  try {
    const id = localStorage.getItem(ACCENT_KEY);
    return ACCENT_PRESETS.find((preset) => preset === id);
  } catch {
    // Storage blocked: the config's accent paints, as theme-init.js's did.
    return undefined;
  }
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

function readLogoVersion(): string | undefined {
  return logoVersion;
}

function readEnvironment(): InstallEnvironment | undefined {
  return environment;
}
