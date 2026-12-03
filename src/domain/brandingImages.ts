/**
 * Responsibility: The rules a branding image must meet, the pixel sizes read
 *   from PNG and WebP headers, and the versions images are named by.
 * Layer: Domain. Pure functions (Web Crypto for hashing); no other I/O, no
 *   React.
 * Dependencies: ./inventoryAttachments (file signatures), ./rejection.
 *
 * These images are public: anyone who opens the app's address loads them.
 * So the rules trust nothing the browser claims; they read the bytes. Sizes
 * come from the header alone, never by decoding, so a file whose header lies
 * is refused before anything decodes it.
 */
import { matchesFileType } from "./inventoryAttachments";
import { Rejection } from "./rejection";

/** The largest logo file, 1 MiB. */
export const LOGO_MAX_BYTES = 1_048_576;
/** The largest icon file, 256 KiB. */
export const ICON_MAX_BYTES = 262_144;
/** The largest default aircraft photo file, 1 MiB. */
export const AIRCRAFT_PHOTO_MAX_BYTES = 1_048_576;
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

const PNG = "image/png";
const NOT_PNG =
  "This file's contents do not match its type. Choose a PNG file.";
const ICONS_REFUSAL =
  "Icons must be PNGs of 192, 512, 512 and 180 pixels square, each 256 KiB or less.";
const IHDR_DATA_LENGTH = 13;
// PNG caps each side at 2^31 - 1 (PNG specification, section 11.2.2).
const PNG_MAX_SIDE = 0x7fffffff;
const VP8_START_CODE = [0x9d, 0x01, 0x2a];
const VP8L_SIGNATURE = 0x2f;
const FOURTEEN_BITS = 0x3fff;
const ASSET_VERSION_DIGITS = 16;
const SHA256_HEX = /^[a-f0-9]{64}$/;

/**
 * An image's size in pixels, read from its header.
 *
 * @param type - The declared MIME type; only PNG and WebP are read.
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
  const size = type === PNG ? pngSize(view) : webpSize(view);
  if (!size || size.width < 1 || size.height < 1) return null;
  return size;
}

/**
 * Refuses an upload that breaks its kind's rule, reading types and sizes
 * from the bytes. Each file is checked to be a PNG first.
 *
 * @param kind - The image being replaced.
 * @param files - The upload, in order.
 * @throws {Rejection} "This file's contents do not match its type. Choose a
 *   PNG file." for a file that is not a readable PNG, whatever its declared
 *   type (SVG included); for a logo, "Choose one logo file.", "Choose a logo
 *   of 1 MiB or less." and "The logo must be at most 1024 pixels on its
 *   longest side."; for icons, "Icons must be PNGs of 192, 512, 512 and 180
 *   pixels square, each 256 KiB or less." for the wrong count, order, sizes
 *   or bytes.
 * @throws {Error} For the aircraft photo, whose rule is not built yet.
 */
export function assertBrandImages(
  kind: BrandImageKind,
  files: BrandImageFile[],
): void {
  if (kind === "logo") return assertLogo(files);
  if (kind === "icons") return assertIcons(files);
  throw new Error(`No upload rule for ${kind} images.`);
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

function assertLogo(files: BrandImageFile[]): void {
  if (files.length !== 1) throw new Rejection("Choose one logo file.");
  const size = assertPng(files[0]);
  if (files[0].bytes.byteLength > LOGO_MAX_BYTES)
    throw new Rejection("Choose a logo of 1 MiB or less.");
  if (Math.max(size.width, size.height) > LOGO_MAX_EDGE)
    throw new Rejection(
      "The logo must be at most 1024 pixels on its longest side.",
    );
}

function assertIcons(files: BrandImageFile[]): void {
  const sizes = files.map(assertPng);
  if (files.length !== ICON_SET.length) throw new Rejection(ICONS_REFUSAL);
  const fits = ICON_SET.every(
    ({ size }, i) =>
      sizes[i].width === size &&
      sizes[i].height === size &&
      files[i].bytes.byteLength <= ICON_MAX_BYTES,
  );
  if (!fits) throw new Rejection(ICONS_REFUSAL);
}

// Every upload words a first-bytes mismatch this way (assertFileContents).
function assertPng(file: BrandImageFile) {
  const size = file.type === PNG ? imageDimensions(PNG, file.bytes) : null;
  if (!size) throw new Rejection(NOT_PNG);
  return size;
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

function fourCc(view: DataView, at: number): string {
  const codes = [0, 1, 2, 3].map((i) => view.getUint8(at + i));
  return String.fromCharCode(...codes);
}

function uint24(view: DataView, at: number): number {
  return view.getUint16(at, true) | (view.getUint8(at + 2) << 16);
}
