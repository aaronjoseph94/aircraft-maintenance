/**
 * Responsibility: The rules a branding image must meet, the pixel sizes read
 *   from PNG, WebP and JPEG headers, and the versions images are named by.
 * Layer: Domain. Pure functions (Web Crypto for hashing); no other I/O, no
 *   React.
 * Dependencies: ./brandingImageSizes, ./inventoryAttachments (file
 *   signatures), ./rejection.
 *
 * These images are public: anyone who opens the app's address loads them.
 * So the rules trust nothing the browser claims; they read the bytes. Sizes
 * come from the header alone, never by decoding, so a file whose header lies
 * is refused before anything decodes it.
 */
import {
  AIRCRAFT_PHOTO_MAX_BYTES,
  ICON_MAX_BYTES,
  LOGO_MAX_BYTES,
} from "./brandingImageSizes";
import { matchesFileType } from "./inventoryAttachments";
import { Rejection } from "./rejection";

export {
  AIRCRAFT_PHOTO_MAX_BYTES,
  ICON_MAX_BYTES,
  LOGO_MAX_BYTES,
} from "./brandingImageSizes";
/**
 * The default aircraft photo's exact size: twice the bundled photo's
 * 640 × 250, so every screen lays it out in the same proportions.
 */
export const AIRCRAFT_PHOTO_SIZE = { width: 1280, height: 500 } as const;
/** The logo's longest side, in pixels: twice the largest place it shows. */
export const LOGO_MAX_EDGE = 1024;

/**
 * The install's icons, in upload order: the web app icons, the maskable one
 * (its source kept in the central 80%) and the iPhone home-screen icon.
 */
export const ICON_SET = [
  { file: "192.png", size: 192 },
  { file: "512.png", size: 512 },
  { file: "maskable-512.png", size: 512 },
  { file: "apple-touch.png", size: 180 },
] as const;

/** The kinds of public image an install can replace. */
export const BRAND_IMAGE_KINDS = ["logo", "icons", "aircraftPhoto"] as const;

/** One kind of public image. */
export type BrandImageKind = (typeof BRAND_IMAGE_KINDS)[number];

/** An image as uploaded: its declared MIME type and its bytes. */
export interface BrandImageFile {
  type: string;
  bytes: ArrayBuffer;
}

/** The types a branding image may be stored and served as. */
export type BrandImageType = "image/png" | "image/webp";

/** A file the rules accepted: the type its bytes proved, and its size. */
export interface CheckedBrandImage {
  contentType: BrandImageType;
  width: number;
  height: number;
}

const PNG = "image/png";
const WEBP = "image/webp";
const NOT_PNG =
  "This file's contents do not match its type. Choose a PNG file.";
const NOT_PHOTO =
  "This file's contents do not match its type. Choose a WebP or PNG file.";
const ICONS_REFUSAL =
  "Icons must be PNGs of 192, 512, 512 and 180 pixels square, each 256 KiB or less.";
const IHDR_DATA_LENGTH = 13;
const PNG_SIGNATURE_BYTES = 8;
// A PNG chunk's length, type and CRC around its data.
const CHUNK_OVERHEAD = 12;
const JPEG_FILL = 0xff;
const JPEG_START_OF_SCAN = 0xda;
// Frame headers SOF0 to SOF15, apart from DHT, JPG and DAC, which share the
// range (ITU-T T.81, table B.1).
const JPEG_FRAME_MARKERS = new Set([
  0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf,
]);
// PNG caps each side at 2^31 - 1 (PNG specification, section 11.2.2).
const PNG_MAX_SIDE = 0x7fffffff;
// "RIFF", its size and "WEBP", then chunks: a FourCC and a little-endian
// size before the data (RFC 9649, section 2).
const RIFF_HEADER_BYTES = 12;
const RIFF_CHUNK_HEADER = 8;
const WEBP_IMAGE_CHUNKS = ["VP8 ", "VP8L"];
const VP8_START_CODE = [0x9d, 0x01, 0x2a];
const VP8L_SIGNATURE = 0x2f;
const FOURTEEN_BITS = 0x3fff;
const ASSET_VERSION_DIGITS = 16;
type Size = { width: number; height: number } | null;
// One reader per type, so no format is ever read with another's layout.
const SIZE_READERS = new Map<string, (view: DataView) => Size>([
  [PNG, pngSize],
  [WEBP, webpSize],
  ["image/jpeg", jpegSize],
]);
const SHA256_HEX = /^[a-f0-9]{64}$/;

/**
 * An image's size in pixels, read from its header.
 *
 * @param type - The declared MIME type; only PNG, WebP and JPEG are read.
 * @param bytes - The file, or at least its header.
 * @returns The width and height the header states; null for another type,
 *   bytes that are not that type, or a header that is short, malformed or
 *   names a zero side.
 */
export function imageDimensions(
  type: string,
  bytes: ArrayBuffer,
): { width: number; height: number } | null {
  if (!matchesFileType(type, bytes)) return null;
  const view = new DataView(bytes);
  const size = SIZE_READERS.get(type)?.(view);
  if (!size || size.width < 1 || size.height < 1) return null;
  return size;
}

/**
 * Refuses an upload that breaks its kind's rule, reading types and sizes
 * from the bytes. Each file's type is checked first: a PNG for a logo or an
 * icon, a WebP or PNG for the photo, with image data either way.
 *
 * @param kind - The image being replaced.
 * @param files - The upload, in order.
 * @returns Each file's proven type and size, in upload order.
 * @throws {Rejection} "This file's contents do not match its type. Choose a
 *   PNG file." (for the photo, "… Choose a WebP or PNG file.") for a file
 *   that is not a readable image of an accepted type with image data,
 *   whatever its declared type (SVG and a bare header included); for a
 *   logo, "Choose one logo file.", "Choose a logo of 1 MiB or less." and
 *   "The logo must be at most 1024 pixels on its longest side."; for
 *   icons, "Icons must be PNGs of 192, 512, 512 and 180 pixels square, each
 *   256 KiB or less." for the wrong count, order, sizes or bytes; for the
 *   photo, "Choose one photo file.", "Choose a photo of 1 MiB or less." and
 *   "The photo must be 1280 × 500 pixels."
 */
export function assertBrandImages(
  kind: BrandImageKind,
  files: BrandImageFile[],
): CheckedBrandImage[] {
  if (kind === "logo") return assertLogo(files);
  if (kind === "icons") return assertIcons(files);
  return assertAircraftPhoto(files);
}

/**
 * Hashes bytes with SHA-256.
 *
 * @param bytes - Any bytes.
 * @returns The digest as 64 lower-case hex digits.
 */
export async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return [...digest].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * The version an image is named by: the same bytes always get the same
 * version, so a cached copy is right for as long as its version is current.
 *
 * @param sha256 - The image's SHA-256, as {@link sha256Hex} gives it.
 * @returns Its first 16 hex digits.
 * @throws {RangeError} For anything but 64 lower-case hex digits.
 */
export function assetVersionOf(sha256: string): string {
  if (!SHA256_HEX.test(sha256))
    throw new RangeError("An asset version needs a SHA-256 in hex.");
  return sha256.slice(0, ASSET_VERSION_DIGITS);
}

/**
 * The version an icon set is named by, which changes when any icon does.
 *
 * @param sha256s - Each icon's SHA-256, in {@link ICON_SET} order.
 * @returns The first 16 hex digits of the SHA-256 of the hashes written one
 *   after another, with nothing between them.
 */
export async function iconSetVersion(sha256s: string[]): Promise<string> {
  const joined = new TextEncoder().encode(sha256s.join(""));
  return assetVersionOf(await sha256Hex(joined.buffer as ArrayBuffer));
}

function assertLogo(files: BrandImageFile[]): CheckedBrandImage[] {
  if (files.length !== 1) throw new Rejection("Choose one logo file.");
  const size = assertPng(files[0]);
  if (files[0].bytes.byteLength > LOGO_MAX_BYTES)
    throw new Rejection("Choose a logo of 1 MiB or less.");
  if (Math.max(size.width, size.height) > LOGO_MAX_EDGE)
    throw new Rejection(
      "The logo must be at most 1024 pixels on its longest side.",
    );
  return [size];
}

function assertIcons(files: BrandImageFile[]): CheckedBrandImage[] {
  const sizes = files.map(assertPng);
  if (files.length !== ICON_SET.length) throw new Rejection(ICONS_REFUSAL);
  const fits = ICON_SET.every(
    ({ size }, i) =>
      sizes[i].width === size &&
      sizes[i].height === size &&
      files[i].bytes.byteLength <= ICON_MAX_BYTES,
  );
  if (!fits) throw new Rejection(ICONS_REFUSAL);
  return sizes;
}

function assertAircraftPhoto(files: BrandImageFile[]): CheckedBrandImage[] {
  if (files.length !== 1) throw new Rejection("Choose one photo file.");
  const photo = assertPhotoType(files[0]);
  if (files[0].bytes.byteLength > AIRCRAFT_PHOTO_MAX_BYTES)
    throw new Rejection("Choose a photo of 1 MiB or less.");
  const { width, height } = AIRCRAFT_PHOTO_SIZE;
  if (photo.width !== width || photo.height !== height)
    throw new Rejection("The photo must be 1280 × 500 pixels.");
  return [photo];
}

// Every upload words a first-bytes mismatch this way (assertFileContents).
// A header alone promises an image it does not carry, so a PNG must also
// hold its image data.
function assertPng(file: BrandImageFile): CheckedBrandImage {
  const size = file.type === PNG ? imageDimensions(PNG, file.bytes) : null;
  if (!size || !hasPngImageData(new DataView(file.bytes)))
    throw new Rejection(NOT_PNG);
  return { contentType: PNG, ...size };
}

function assertPhotoType(file: BrandImageFile): CheckedBrandImage {
  const type = file.type === PNG || file.type === WEBP ? file.type : null;
  const size = type && imageDimensions(type, file.bytes);
  const view = new DataView(file.bytes);
  const hasData = type === PNG ? hasPngImageData : hasWebpImageData;
  if (!type || !size || !hasData(view)) throw new Rejection(NOT_PHOTO);
  return { contentType: type, ...size };
}

// After the signature come chunks: a 4-byte length, a 4-byte type, the data
// and a 4-byte CRC (PNG specification, section 5.3). Image data is at least
// one non-empty IDAT before IEND, which must end the file. The smallest such
// file is 58 bytes. CRCs are left to the decoder: a wrong one shows a broken
// image, never a different one.
function hasPngImageData(view: DataView): boolean {
  let at = PNG_SIGNATURE_BYTES;
  let imageData = false;
  while (at + CHUNK_OVERHEAD <= view.byteLength) {
    const length = view.getUint32(at);
    const type = fourCc(view, at + 4);
    const next = at + CHUNK_OVERHEAD + length;
    if (type === "IEND") return imageData && next === view.byteLength;
    imageData ||= type === "IDAT" && length > 0;
    at = next;
  }
  return false;
}

// Each chunk's data is padded to an even length (RFC 9649, section 2).
// As for a PNG, image data must be present and the container must end the
// file: the RIFF size names the file's length, and the chunks fill it
// exactly. Image data is a non-empty VP8 or VP8L chunk at the top level; an
// animation keeps its frames inside ANMF chunks, so it is refused.
function hasWebpImageData(view: DataView): boolean {
  const riffSize = view.getUint32(4, true);
  if (riffSize !== view.byteLength - RIFF_CHUNK_HEADER) return false;
  let at = RIFF_HEADER_BYTES;
  let imageData = false;
  while (at + RIFF_CHUNK_HEADER <= view.byteLength) {
    const length = view.getUint32(at + 4, true);
    imageData ||= WEBP_IMAGE_CHUNKS.includes(fourCc(view, at)) && length > 0;
    at += RIFF_CHUNK_HEADER + length + (length % 2);
  }
  return imageData && at === view.byteLength;
}

// The IHDR chunk comes first: its length, "IHDR", then width and height as
// big-endian 32-bit numbers (PNG specification, section 11.2.2).
function pngSize(view: DataView) {
  if (view.byteLength < 24 || view.getUint32(8) !== IHDR_DATA_LENGTH)
    return null;
  if (fourCc(view, 12) !== "IHDR") return null;
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  if (width > PNG_MAX_SIDE || height > PNG_MAX_SIDE) return null;
  return { width, height };
}

// After "RIFF", the size and "WEBP", the first chunk names the format; each
// stores the size its own way (RFC 9649, sections 2.5 to 2.7).
function webpSize(view: DataView) {
  if (view.byteLength < 30) return null;
  const format = fourCc(view, 12);
  if (format === "VP8 ") return vp8Size(view);
  if (format === "VP8L") return vp8lSize(view);
  if (format === "VP8X")
    return { width: uint24(view, 24) + 1, height: uint24(view, 27) + 1 };
  return null;
}

// A key frame's start code, then 14-bit width and height, each with 2
// scaling bits above it.
function vp8Size(view: DataView) {
  const startCode = VP8_START_CODE.every((b, i) => view.getUint8(23 + i) === b);
  if (!startCode) return null;
  return {
    width: view.getUint16(26, true) & FOURTEEN_BITS,
    height: view.getUint16(28, true) & FOURTEEN_BITS,
  };
}

// The signature byte, then width - 1 and height - 1 in 14 bits each.
function vp8lSize(view: DataView) {
  if (view.getUint8(20) !== VP8L_SIGNATURE) return null;
  const bits = view.getUint32(21, true);
  return {
    width: (bits & FOURTEEN_BITS) + 1,
    height: ((bits >>> 14) & FOURTEEN_BITS) + 1,
  };
}

// After SOI, each segment is 0xFF, a marker byte and a 2-byte length that
// counts itself; the frame header holds the height, then the width (ITU-T
// T.81, section B.2.2). Image data (SOS) before a frame header means none.
function jpegSize(view: DataView): Size {
  let at = 2;
  while (at + 9 <= view.byteLength) {
    if (view.getUint8(at) !== JPEG_FILL) return null;
    const marker = view.getUint8(at + 1);
    if (JPEG_FRAME_MARKERS.has(marker))
      return { width: view.getUint16(at + 7), height: view.getUint16(at + 5) };
    if (marker === JPEG_START_OF_SCAN) return null;
    at += marker === JPEG_FILL ? 1 : 2 + view.getUint16(at + 2);
  }
  return null;
}

function fourCc(view: DataView, at: number): string {
  const codes = [0, 1, 2, 3].map((i) => view.getUint8(at + i));
  return String.fromCharCode(...codes);
}

function uint24(view: DataView, at: number): number {
  return view.getUint16(at, true) | (view.getUint8(at + 2) << 16);
}
