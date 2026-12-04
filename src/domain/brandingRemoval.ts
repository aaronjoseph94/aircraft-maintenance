/**
 * Responsibility: Removing a replaced branding image: which images are in
 *   use, the version a removal appends, and the administrators' list of
 *   replaced and removed images.
 * Layer: Domain. Pure zod schemas and functions; no I/O, no React.
 * Dependencies: zod, ./branding, ./brandingImages, ./installConfig,
 *   ./rejection, ./settingVersions.
 *
 * A removal deletes the file, so the branding history keeps a marker naming
 * what was removed: the version copies the latest branding and adds
 * `removed`. Kept apart from ./branding, which the Worker bundles.
 */
import * as z from "zod";
import {
  brandingRecordOf,
  brandingStateSchema,
  DEFAULT_BRANDING,
  type BrandingState,
} from "./branding";
import {
  BRAND_IMAGE_KINDS,
  ICON_SET,
  type BrandImageKind,
} from "./brandingImages";
import { ASSET_VERSION_PATTERN } from "./installConfig";
import { Rejection } from "./rejection";
import {
  readPayload,
  settingReason,
  type SettingVersion,
} from "./settingVersions";

/** The refusal to remove an image the branding names. */
export const IMAGE_IN_USE =
  "This image is in use. Replace it or return to the standard one first.";
/** The refusal to remove an image no longer on file. */
export const IMAGE_ALREADY_REMOVED = "This image was already removed.";
const NO_REASON = "Enter a reason.";

/** One image: a kind and the version its bytes give. */
export interface BrandImageRef {
  kind: BrandImageKind;
  assetVersion: string;
}

/**
 * What a removal version records: the image's first row id, kind, version
 * and each file's SHA-256 (four for an icon set), so the history still
 * names the bytes once the file is gone.
 */
export const removedImageSchema = z.object({
  assetId: z.string().min(1),
  kind: z.enum(BRAND_IMAGE_KINDS),
  assetVersion: z.string().regex(ASSET_VERSION_PATTERN),
  sha256: z
    .array(z.string().regex(/^[a-f0-9]{64}$/))
    .min(1)
    .max(ICON_SET.length),
});

/** The marker a removal version carries. */
export type RemovedImageMarker = z.infer<typeof removedImageSchema>;

/**
 * A stored branding version as a removal writes it. Readers of the branding
 * parse with `brandingStateSchema`, which drops `removed`, so no profile or
 * later version carries the marker.
 *
 * @throws {z.ZodError} From `parse()`: as `brandingStateSchema`, or a marker
 *   off its rules.
 */
export const brandingVersionSchema = brandingStateSchema.extend({
  removed: removedImageSchema.optional(),
});

/** A branding version with its optional removed marker. */
export type BrandingVersionPayload = z.infer<typeof brandingVersionSchema>;

/**
 * Whether the branding shows an image, so it may not be removed.
 *
 * @param state - The current branding.
 * @param image - The image's kind and version.
 * @returns True when the branding names that version for that kind.
 */
export function isImageInUse(
  state: BrandingState,
  image: BrandImageRef,
): boolean {
  if (image.kind === "logo") return state.logo === image.assetVersion;
  if (image.kind === "icons")
    return state.icons?.version === image.assetVersion;
  return state.aircraftPhoto === image.assetVersion;
}

/**
 * The reason a removal keeps on its version and change-log row: a removal
 * deletes a file for good, so it always says why.
 *
 * @param reason - The reason as typed.
 * @returns It trimmed.
 * @throws {Rejection} "Enter a reason." when blank; "Keep the reason to 500
 *   characters." when longer.
 */
export function removalReason(reason: string): string {
  const why = settingReason(reason);
  if (!why) throw new Rejection(NO_REASON);
  return why;
}

/** A removal's version and the change-log row's `after`. */
export interface BrandingRemoval {
  next: BrandingVersionPayload;
  action: "branding.image_removed";
  after: { removed: RemovedImageMarker };
}

/**
 * The version that records a removal: the latest branding as it reads, with
 * the marker.
 *
 * @param row - The newest stored version, or nothing when never saved.
 * @param removed - What is removed.
 * @returns The next payload, its action and the change log's `after`.
 * @throws {Rejection} IMAGE_IN_USE when the branding names the image.
 * @throws {SettingPayloadError} While the newest version cannot be read:
 *   which images are in use is then unknown.
 */
export function brandingRemovalFor(
  row: SettingVersion | null | undefined,
  removed: RemovedImageMarker,
): BrandingRemoval {
  const read = readPayload("branding", row, brandingStateSchema);
  if (read.state === "damaged") throw read.error;
  const state = read.state === "read" ? read.value : { ...DEFAULT_BRANDING };
  if (isImageInUse(state, removed)) throw new Rejection(IMAGE_IN_USE);
  return {
    next: { ...state, removed },
    action: "branding.image_removed",
    after: { removed },
  };
}

/** A stored image's facts, one per file (an icon set has four). */
export interface BrandingAssetFacts extends BrandImageRef {
  assetId: string;
  uploadedAt: number;
  /** The uploader's user id. */
  uploadedBy: string;
}

/** An image on file that the branding no longer shows. */
export interface ReplacedImage extends BrandImageRef {
  /** The id `removeImage` takes: any one row of the image. */
  assetId: string;
  uploadedAt: number;
  /** The uploader's name. */
  uploadedBy: string;
}

/** A removal, as the branding history records it. */
export interface RemovedImage extends BrandImageRef {
  at: number;
  /** The remover's name. */
  by: string;
  reason: string;
}

/** A branding version that cannot be read, so may hide a removal. */
export interface DamagedBrandingVersion {
  version: number;
  at: number;
  by: string;
}

/** The administrators' view of the install's branding images. */
export interface BrandingImages {
  /** The `branding` version the list was read at, 0 before any save; a
   * removal sends it, so a list older than the branding is refused. */
  version: number;
  /** The branding as it reads; the defaults when never saved or damaged. */
  current: BrandingState;
  /** Images that may be removed, newest upload first; none while the
   * newest version cannot be read. */
  replaced: ReplacedImage[];
  /** Removals among the versions read, newest first. */
  removed: RemovedImage[];
  /** Versions read that cannot be read, newest first. */
  damaged: DamagedBrandingVersion[];
  /** True when rows older than the newest {@link ASSET_ROWS_LISTED} were
   * held back, so older images are missing from `replaced`. */
  truncated: boolean;
}

/**
 * The image rows listed, newest first: a hundred icon sets' rows, a year of
 * monthly changes many times over. Older images are listed once newer ones
 * are removed.
 */
export const ASSET_ROWS_LISTED = 400;

/**
 * Builds the administrators' list of branding images, for the server and
 * the demo.
 *
 * @param input.versions - Branding versions, newest first.
 * @param input.assets - Image rows on file, newest first; read one more
 *   than {@link ASSET_ROWS_LISTED} to learn whether any were held back.
 * @param input.nameOf - A user's name from their id.
 * @returns As {@link BrandingImages}; each replaced image once, by its
 *   newest listed row.
 */
export function brandingImagesOf(input: {
  versions: readonly SettingVersion[];
  assets: readonly BrandingAssetFacts[];
  nameOf: (userId: string) => string;
}): BrandingImages {
  const { versions, assets, nameOf } = input;
  const record = brandingRecordOf(versions[0]);
  const listed = assets.slice(0, ASSET_ROWS_LISTED);
  const replaced = record.damaged
    ? []
    : replacedImagesOf(record.value, listed, nameOf);
  return {
    version: versions[0]?.version ?? 0,
    current: record.value,
    replaced,
    ...historyOf(versions, nameOf),
    truncated: assets.length > ASSET_ROWS_LISTED,
  };
}

function replacedImagesOf(
  current: BrandingState,
  assets: readonly BrandingAssetFacts[],
  nameOf: (userId: string) => string,
): ReplacedImage[] {
  const seen = new Set<string>();
  const replaced: ReplacedImage[] = [];
  for (const asset of assets) {
    const key = `${asset.kind}:${asset.assetVersion}`;
    if (seen.has(key) || isImageInUse(current, asset)) continue;
    seen.add(key);
    const { assetId, kind, assetVersion, uploadedAt, uploadedBy } = asset;
    const by = nameOf(uploadedBy);
    replaced.push({ assetId, kind, assetVersion, uploadedAt, uploadedBy: by });
  }
  return replaced;
}

function historyOf(
  versions: readonly SettingVersion[],
  nameOf: (userId: string) => string,
): Pick<BrandingImages, "removed" | "damaged"> {
  const removed: RemovedImage[] = [];
  const damaged: DamagedBrandingVersion[] = [];
  for (const row of versions) {
    const read = readPayload("branding", row, brandingVersionSchema);
    const at = row.savedAt;
    const by = nameOf(row.savedBy);
    if (read.state === "damaged")
      damaged.push({ version: row.version, at, by });
    const marker = read.state === "read" ? read.value.removed : undefined;
    if (!marker) continue;
    const { kind, assetVersion } = marker;
    removed.push({ kind, assetVersion, at, by, reason: row.reason ?? "" });
  }
  return { removed, damaged };
}
