/**
 * Responsibility: The demo's branding images and administrators' branding
 *   record, mirroring convex/branding.ts's `upload`, `get`, `images` and
 *   `removeImage`: the same refusals in the same order, versions by
 *   content, one change-log row per real change.
 * Layer: Data. Demo adapter helper; images stay in this browser as data
 *   URLs.
 * Dependencies: ./backend (type), ./demoAircraftFiles (readDataUrl),
 *   ./demoSettings, src/domain (branding, brandingImages, brandingRemoval,
 *   model, rejection, settingVersions).
 *
 * The demo has no Worker, so the page's icons and sign-in screen keep the
 * standard ones; Settings shows the uploaded images from the data URLs.
 */
import type { Backend } from "./backend";
import { readDataUrl } from "./demoAircraftFiles";
import { appendDemoSetting } from "./demoSettings";
import {
  brandingChangeFor,
  brandingRecordOf,
  brandingStateSchema,
  changesBranding,
  type BrandingUpload,
  type IconSource,
} from "../domain/branding";
import {
  assertBrandImages,
  assetVersionOf,
  ICON_SET,
  iconSetVersion,
  sha256Hex,
  type CheckedBrandImage,
} from "../domain/brandingImages";
import {
  brandingImagesOf,
  brandingRemovalFor,
  brandingVersionSchema,
  IMAGE_ALREADY_REMOVED,
  removalReason,
  type BrandingImages,
} from "../domain/brandingRemoval";
import type { Snapshot } from "../domain/model";
import { Rejection } from "../domain/rejection";
import {
  newestVersion,
  nextVersion,
  SETTING_VERSION_LIST_MAX,
} from "../domain/settingVersions";

type Modify = (fn: (s: Snapshot) => void) => Promise<void>;
type UploadInput = Parameters<Backend["uploadBrandingImages"]>[0];
type DemoFile = NonNullable<Snapshot["brandingFiles"]>[number];
type DemoAsset = NonNullable<Snapshot["brandingAssets"]>[number];
type RemoveInput = Parameters<Backend["removeBrandingImage"]>[0];

const ADMIN_ONLY = "Administrator permission required.";
const NO_ICON_SOURCE = "Choose a background for the icons.";
const UNKNOWN_USER = "Unknown user";

/** One checked image's facts, as the change log names them. */
interface ImageFacts extends CheckedBrandImage {
  file?: string;
  sha256: string;
  bytes: number;
}

/** A checked upload, ready to put in place. */
interface CheckedUpload {
  upload: BrandingUpload;
  images: ImageFacts[];
  files: DemoFile[];
}

/**
 * The demo's `brandingRecord`, `uploadBrandingImages`, `brandingImages` and
 * `removeBrandingImage`.
 *
 * @param modify - The demo's serialized read-modify-write of the full
 *   snapshot; refuses offline.
 * @param readFull - Reads the full demo snapshot.
 * @returns The Backend calls, as {@link Backend} documents them; the demo
 *   has no upload allowance.
 */
export function demoBrandingCalls(
  modify: Modify,
  readFull: () => Promise<Snapshot>,
): Pick<
  Backend,
  | "brandingRecord"
  | "uploadBrandingImages"
  | "brandingImages"
  | "removeBrandingImage"
> {
  return {
    brandingRecord: async () => {
      const s = await readFull();
      assertAdmin(s);
      return brandingRecordOf(
        newestVersion(s.settingVersions ?? {}, "branding"),
      );
    },
    uploadBrandingImages: async (input) => {
      // As on the server, the caller is checked before the files are read.
      assertAdmin(await readFull());
      const checked = await checkUpload(input);
      let saved = { version: input.version };
      await modify((s) => {
        assertAdmin(s);
        saved = commitUpload(s, input.version, checked);
      });
      return saved;
    },
    brandingImages: async () => {
      const s = await readFull();
      assertAdmin(s);
      return listImages(s);
    },
    removeBrandingImage: async (input) => {
      let saved = { version: input.version };
      await modify((s) => {
        assertAdmin(s);
        saved = removeImage(s, input);
      });
      return saved;
    },
  };
}

function assertAdmin(s: Snapshot): void {
  if (!s.user.isAdmin) throw new Error(ADMIN_ONLY);
}

async function checkUpload(input: UploadInput): Promise<CheckedUpload> {
  const files = await Promise.all(
    input.files.map(async (f) => ({
      type: f.type,
      bytes: await f.arrayBuffer(),
    })),
  );
  const checked = assertBrandImages(input.kind, files);
  if (input.kind === "icons" && !input.source)
    throw new Rejection(NO_ICON_SOURCE);
  const shas = await Promise.all(files.map((f) => sha256Hex(f.bytes)));
  const assetVersion =
    input.kind === "icons"
      ? await iconSetVersion(shas)
      : assetVersionOf(shas[0]);
  const urls = await Promise.all(input.files.map(readDataUrl));
  const images = files.map(({ bytes }, i) => ({
    file: input.kind === "icons" ? ICON_SET[i].file : undefined,
    sha256: shas[i],
    bytes: bytes.byteLength,
    ...checked[i],
  }));
  return {
    upload: uploadOf(input.kind, assetVersion, input.source),
    images,
    files: images.map(({ file }, i) =>
      demoFile(input.kind, assetVersion, file, urls[i]),
    ),
  };
}

// The server's commitUpload on the demo's versions: the version first, so a
// stale form is refused even for an image already in place.
function commitUpload(s: Snapshot, version: number, checked: CheckedUpload) {
  const row = newestVersion(s.settingVersions ?? {}, "branding");
  nextVersion("branding", row?.version ?? 0, version);
  const applied = brandingChangeFor(row, checked.upload);
  fileImages(s, checked);
  if (!changesBranding(applied)) return { version };
  const next = appendDemoSetting(s, "branding", {
    expectedVersion: version,
    savedBy: s.user.id,
    schema: brandingStateSchema,
    payload: applied.next,
    action: applied.action,
    before: applied.before,
    after: { ...applied.after, images: checked.images },
  });
  return { version: next };
}

function uploadOf(
  kind: UploadInput["kind"],
  assetVersion: string,
  source: IconSource | undefined,
): BrandingUpload {
  if (kind === "logo") return { kind: "logo", logo: assetVersion };
  if (kind === "aircraftPhoto")
    return { kind: "aircraftPhoto", aircraftPhoto: assetVersion };
  if (!source) throw new Rejection(NO_ICON_SOURCE);
  return { kind: "icons", icons: { version: assetVersion, source } };
}

function demoFile(
  kind: UploadInput["kind"],
  assetVersion: string,
  file: string | undefined,
  url: string,
): DemoFile {
  return file ? { kind, assetVersion, file, url } : { kind, assetVersion, url };
}

// One copy of each kind: every change rewrites the snapshot and every view
// carries it, so a replaced image's bytes are dropped; the change log keeps
// its SHA-256, and uploading it again brings its bytes back. Its record
// stays, newest first as the server lists them, so it can be removed.
function fileImages(s: Snapshot, checked: CheckedUpload): void {
  const kinds = new Set(checked.files.map((f) => f.kind));
  const kept = (s.brandingFiles ?? []).filter((f) => !kinds.has(f.kind));
  s.brandingFiles = [...kept, ...checked.files];
  const onFile = s.brandingAssets ?? [];
  const added = checked.files
    .map((f, i) => assetOf(s, f, checked.images[i].sha256))
    .filter((a) => !onFile.some((o) => sameFile(o, a)));
  s.brandingAssets = [...added.reverse(), ...onFile];
}

function assetOf(s: Snapshot, f: DemoFile, sha256: string): DemoAsset {
  const { kind, assetVersion, file } = f;
  const facts = { id: crypto.randomUUID(), kind, assetVersion, sha256 };
  const by = { uploadedAt: Date.now(), uploadedBy: s.user.id };
  return file ? { ...facts, file, ...by } : { ...facts, ...by };
}

function sameFile(a: DemoAsset, b: DemoAsset): boolean {
  return sameImage(a, b) && a.file === b.file;
}

function sameImage(a: DemoAsset, b: DemoAsset): boolean {
  return a.kind === b.kind && a.assetVersion === b.assetVersion;
}

function listImages(s: Snapshot): BrandingImages {
  const names = new Map(s.members.map((m) => [m.id, m.name]));
  return brandingImagesOf({
    versions: (s.settingVersions?.branding ?? []).slice(
      0,
      SETTING_VERSION_LIST_MAX,
    ),
    assets: (s.brandingAssets ?? []).map(({ id, ...a }) => ({
      ...a,
      assetId: id,
    })),
    nameOf: (id) => names.get(id) ?? UNKNOWN_USER,
  });
}

// The server's removeImage: the reason, then the image, then the version,
// so a second removal says the image is gone; nothing changes on a refusal.
function removeImage(s: Snapshot, input: RemoveInput) {
  const reason = removalReason(input.reason);
  const assets = s.brandingAssets ?? [];
  const asset = assets.find((a) => a.id === input.assetId);
  if (!asset) throw new Rejection(IMAGE_ALREADY_REMOVED);
  const rows = assets.filter((a) => sameImage(a, asset));
  const row = newestVersion(s.settingVersions ?? {}, "branding");
  nextVersion("branding", row?.version ?? 0, input.version);
  const { kind, assetVersion } = asset;
  const sha256 = rows.map((a) => a.sha256);
  const removed = { assetId: asset.id, kind, assetVersion, sha256 };
  const removal = brandingRemovalFor(row, removed);
  const version = appendDemoSetting(s, "branding", {
    expectedVersion: input.version,
    savedBy: s.user.id,
    reason,
    schema: brandingVersionSchema,
    payload: removal.next,
    action: removal.action,
    after: removal.after,
  });
  s.brandingAssets = assets.filter((a) => !sameImage(a, asset));
  s.brandingFiles = (s.brandingFiles ?? []).filter(
    (f) => !(f.kind === kind && f.assetVersion === assetVersion),
  );
  return { version };
}
