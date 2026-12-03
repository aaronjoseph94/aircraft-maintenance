/**
 * Responsibility: Says where the page reads the install's logo and default
 *   aircraft photo: the Worker's path at the current version, or the demo's
 *   data URL.
 * Layer: UI. A React hook over the workspace and the install's branding.
 * Dependencies: src/data/store.ts, src/domain/branding.ts,
 *   ./installBranding (the logo's version).
 *
 * The version in the query is the service worker's key: it answers a copy
 * only at that version, so a page never shows an image the branding no
 * longer names.
 */
import { useWorkspace } from "../data/store";
import { brandingOf } from "../domain/branding";
import { useInstallLogoVersion } from "./installBranding";

// The Worker's paths (worker/paths.ts), which this build cannot import.
const BRAND_PATHS = {
  logo: "/brand/logo",
  aircraftPhoto: "/brand/aircraft",
} as const;

/** A public branding image the page shows. */
export type BrandImageSource = keyof typeof BRAND_PATHS;

/**
 * Where the page reads an install image, again whenever its version
 * changes.
 *
 * @param kind - The logo or the default aircraft photo.
 * @returns `/brand/logo?v=<version>` or `/brand/aircraft?v=<version>` live;
 *   the uploaded data URL in the demo; undefined when none is set (or, in
 *   the demo, not on this device). The logo's version is the profile's once
 *   known, else the install config's; the photo's is the profile's only.
 */
export function useBrandingImageSrc(
  kind: BrandImageSource,
): string | undefined {
  const logo = useInstallLogoVersion();
  const photo = useWorkspace((x) =>
    x.snapshot ? brandingOf(x.snapshot).aircraftPhoto : undefined,
  );
  const demo = useWorkspace((x) => x.demo);
  const files = useWorkspace((x) => x.snapshot?.brandingFiles);
  const version = kind === "logo" ? logo : photo;
  if (!version) return undefined;
  if (!demo) return `${BRAND_PATHS[kind]}?v=${version}`;
  return files?.find((f) => f.kind === kind && f.assetVersion === version)?.url;
}
