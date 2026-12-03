/**
 * Responsibility: The demo's branding images and administrators' branding
 *   record, mirroring convex/branding.ts's `upload` and `get`: the same
 *   refusals in the same order, versions by content, one change-log row per
 *   real change.
 * Layer: Data. Demo adapter helper; images stay in this browser as data
 *   URLs.
 * Dependencies: ./backend (type), ./demoAircraftFiles (readDataUrl),
 *   ./demoSettings, src/domain (branding, brandingImages, model, rejection,
 *   settingVersions).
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
  imageDimensions,
  sha256Hex,
} from "../domain/brandingImages";
import type { Snapshot } from "../domain/model";
import { Rejection } from "../domain/rejection";
import { newestVersion, nextVersion } from "../domain/settingVersions";

type Modify = (fn: (s: Snapshot) => void) => Promise<void>;
type UploadInput = Parameters<Backend["uploadBrandingImages"]>[0];
type DemoFile = NonNullable<Snapshot["brandingFiles"]>[number];

const PNG = "image/png" as const;
const ADMIN_ONLY = "Administrator permission required.";
const NO_ICON_SOURCE = "Choose a background for the icons.";

/** One checked image's facts, as the change log names them. */
interface ImageFacts {
  file?: string;
  sha256: string;
  contentType: typeof PNG;
  bytes: number;
  width: number;
  height: number;
}

/** A checked upload, ready to put in place. */
interface CheckedUpload {
  upload: BrandingUpload;
  images: ImageFacts[];
  files: DemoFile[];
}

/**
 * The demo's `brandingRecord` and `uploadBrandingImages`.
 *
 * @param modify - The demo's serialized read-modify-write of the full
 *   snapshot; refuses offline.
 * @param readFull - Reads the full demo snapshot.
 * @returns The two Backend calls, as {@link Backend} documents them; the
 *   demo has no upload allowance.
 */
export function demoBrandingCalls(
  modify: Modify,
  readFull: () => Promise<Snapshot>,
): Pick<Backend, "brandingRecord" | "uploadBrandingImages"> {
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
  assertBrandImages(input.kind, files);
  if (input.kind === "icons" && !input.source)
    throw new Rejection(NO_ICON_SOURCE);
  const shas = await Promise.all(files.map((f) => sha256Hex(f.bytes)));
  const assetVersion =
    input.kind === "logo"
      ? assetVersionOf(shas[0])
      : await iconSetVersion(shas);
  const urls = await Promise.all(input.files.map(readDataUrl));
  const images = files.map(({ bytes }, i) => ({
    file: input.kind === "icons" ? ICON_SET[i].file : undefined,
    sha256: shas[i],
    contentType: PNG,
    bytes: bytes.byteLength,
    // assertBrandImages read every header as a PNG's, so none is null.
    ...(imageDimensions(PNG, bytes) as { width: number; height: number }),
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
  fileImages(s, checked.files);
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

// The same bytes give the same version, so an image already on file keeps
// its one copy, as the server keeps one row.
function fileImages(s: Snapshot, files: DemoFile[]): void {
  const kept = s.brandingFiles ?? [];
  const added = files.filter(
    (f) =>
      !kept.some(
        (k) =>
          k.kind === f.kind &&
          k.assetVersion === f.assetVersion &&
          k.file === f.file,
      ),
  );
  if (added.length) s.brandingFiles = [...kept, ...added];
}
