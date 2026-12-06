/**
 * Responsibility: Builds the install's web app manifest from its branding.
 * Layer: Config. Worker code, never wrangler's main module; pure.
 * Dependencies: worker/installConfig.ts (types only), worker/paths.ts.
 *
 * Installed apps and caches keep an icon by its URL, so each icon carries the
 * install's icons version: a new icon set gets new URLs.
 */
import type { Branding } from "./installConfig";
import { ICON_PATHS } from "./paths";

const MANIFEST_ICONS = [
  { path: ICON_PATHS.icon192, sizes: "192x192", purpose: "any" },
  { path: ICON_PATHS.icon512, sizes: "512x512", purpose: "any" },
  { path: ICON_PATHS.maskable512, sizes: "512x512", purpose: "maskable" },
] as const;
// The default accent's header band (--browser-bar in src/styles/tokens.css),
// for the installed app's title bar before the page sets its own.
const THEME_COLOR = "#1f5fcf";

/** The web app manifest members an install sets (W3C Web App Manifest). */
export interface WebAppManifest {
  name: string;
  short_name: string;
  description: string;
  lang: string;
  theme_color: string;
  background_color: string;
  display: "standalone";
  start_url: string;
  scope: string;
  icons: {
    src: string;
    sizes: string;
    type: "image/png";
    purpose: "any" | "maskable";
  }[];
}

/**
 * The manifest `/manifest.webmanifest` answers for an install.
 *
 * @param branding - The install's names and icons version, each valid under
 *   the config schema.
 * @returns The app named `appName`, and short `shortName` (else `appName`),
 *   in English, opening standalone at `/`, with its 192 and 512 px icons and
 *   a maskable 512 px icon, in that order, each at its Worker path with
 *   `?v=<iconsVersion>`.
 */
export function manifestFor(
  branding: Pick<Branding, "appName" | "shortName" | "iconsVersion">,
): WebAppManifest {
  const { appName, shortName, iconsVersion } = branding;
  return {
    name: appName,
    short_name: shortName ?? appName,
    description: "Aircraft flights, discrepancies, and maintenance status",
    lang: "en",
    theme_color: THEME_COLOR,
    background_color: "#ffffff",
    display: "standalone",
    start_url: "/",
    scope: "/",
    icons: MANIFEST_ICONS.map(({ path, sizes, purpose }) => ({
      src: `${path}?v=${iconsVersion}`,
      sizes,
      type: "image/png",
      purpose,
    })),
  };
}
