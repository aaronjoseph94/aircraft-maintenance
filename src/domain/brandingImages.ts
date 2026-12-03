/**
 * Responsibility: The rules a branding image must meet, the pixel sizes read
 *   from PNG, WebP and JPEG headers, and the versions images are named by.
 * Layer: Domain. Pure functions (Web Crypto for hashing); no other I/O, no
 *   React.
 * Dependencies: ./brandingImageSizes, ./inventoryAttachments (file
 *   signatures), ./pngImageData (the bounded inflate), ./rejection.
 *
 * These images are public: anyone who opens the app's address loads them.
 * So the rules trust nothing the browser claims; they read the bytes. Sizes
 * come from the header alone, never by decoding, so a file whose header lies
 * is refused before anything decodes it. A header may also tell the truth and
 * still be a decompression bomb, so the pixels it declares are capped per
 * kind, and a PNG's image data may inflate to no more than they need.
 */
import {
  AIRCRAFT_PHOTO_MAX_BYTES,
  AIRCRAFT_PHOTO_MAX_PIXELS,
  ICON_MAX_BYTES,
  ICON_MAX_PIXELS,
  LOGO_MAX_BYTES,
  LOGO_MAX_PIXELS,
} from "./brandingImageSizes";
import { matchesFileType } from "./inventoryAttachments";
import { inflatesWithin } from "./pngImageData";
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
const MAX_PIXELS: Readonly<Record<BrandImageKind, number>> = {
  logo: LOGO_MAX_PIXELS,
  icons: ICON_MAX_PIXELS,
  aircraftPhoto: AIRCRAFT_PHOTO_MAX_PIXELS,
};
// The browser only ever prepares far smaller images, so a file this large
// was not made by the app: the refusal asks for what it would have made.
const TOO_MANY_PIXELS: Readonly<Record<BrandImageKind, string>> = {
  logo: "This image is too large to open safely. Choose a logo of at most 1024 pixels on its longest side.",
  icons:
    "This image is too large to open safely. Choose icons of 192, 512, 512 and 180 pixels square.",
  aircraftPhoto:
    "This image is too large to open safely. Choose a photo of 1280 × 500 pixels.",
};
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
// Where the first chunk's data starts, after its FourCC and size.
const WEBP_FIRST_DATA = 20;
// The bytes each image data chunk's own header takes: VP8's frame tag,
// start code and sizes; VP8L's signature and sizes.
const WEBP_IMAGE_HEADER = new Map([
  ["VP8 ", 10],
  ["VP8L", 5],
]);
const WEBP_ANIMATION_CHUNKS = ["ANIM", "ANMF"];
// The VP8X flags byte's animation bit (RFC 9649, section 2.7).
const VP8X_ANIMATION_FLAG = 0x02;
const VP8_START_CODE = [0x9d, 0x01, 0x2a];
const VP8L_SIGNATURE = 0x2f;
const FOURTEEN_BITS = 0x3fff;
const ASSET_VERSION_DIGITS = 16;
type Size = { width: number; height: number } | null;
// A top-level RIFF chunk: its FourCC, where its data starts, and the length
// its header declares (which the file may not hold).
interface RiffChunk {
  name: string;
  data: number;
  length: number;
}
// One reader per type, so no format is ever read with another's layout.
const SIZE_READERS = new Map<string, (view: DataView) => Size>([
  [PNG, pngSize],
  [WEBP, webpSize],
  ["image/jpeg", jpegSize],
]);
const SHA256_HEX = /^[a-f0-9]{64}$/;

/**
 * An image's declared size in pixels, read from its header: the one size
 * every rule about pixels reads, whatever the format.
 *
 * @param type - The declared MIME type; only PNG, WebP and JPEG are read.
 * @param bytes - The file, or at least its header (for an extended WebP,
 *   through its first image data chunk's header).
 * @returns The width and height the header states; an extended WebP's is
 *   its image data's, and only when its canvas agrees. Null for another
 *   type, bytes that are not that type, or a header that is short,
 *   malformed or names a zero side.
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
 *   "The photo must be 1280 × 500 pixels." Before the size rules, a file
 *   declaring more than the kind's `*_MAX_PIXELS` gets "This image is too
 *   large to open safely." and what to choose instead, and a PNG whose image
 *   data inflates past what its declared size needs gets the type refusal.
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
  assertSafeToDecode("logo", files[0], size, NOT_PNG);
  if (Math.max(size.width, size.height) > LOGO_MAX_EDGE)
    throw new Rejection(
      "The logo must be at most 1024 pixels on its longest side.",
    );
  return [size];
}

function assertIcons(files: BrandImageFile[]): CheckedBrandImage[] {
  const sizes = files.map(assertPng);
  if (files.length !== ICON_SET.length) throw new Rejection(ICONS_REFUSAL);
  files.forEach((file, i) =>
    assertSafeToDecode("icons", file, sizes[i], NOT_PNG),
  );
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
  assertSafeToDecode("aircraftPhoto", files[0], photo, NOT_PHOTO);
  const { width, height } = AIRCRAFT_PHOTO_SIZE;
  if (photo.width !== width || photo.height !== height)
    throw new Rejection("The photo must be 1280 × 500 pixels.");
  return [photo];
}

// A PNG whose image data inflates past its declared size says one thing in
// its header and holds another, so it is refused as not that type.
function assertSafeToDecode(
  kind: BrandImageKind,
  file: BrandImageFile,
  image: CheckedBrandImage,
  notThisType: string,
): void {
  if (image.width * image.height > MAX_PIXELS[kind])
    throw new Rejection(TOO_MANY_PIXELS[kind]);
  const bytes = new Uint8Array(file.bytes);
  if (image.contentType === PNG && !inflatesWithin(bytes, image))
    throw new Rejection(notThisType);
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
// one IDAT before IEND, which must end the file. An empty IDAT needs no rule
// of its own: it holds no zlib stream, so the bounded inflate refuses it
// (assertSafeToDecode). CRCs are left to the decoder: a wrong one shows a
// broken image, never a different one.
function hasPngImageData(view: DataView): boolean {
  let at = PNG_SIGNATURE_BYTES;
  let imageData = false;
  while (at + CHUNK_OVERHEAD <= view.byteLength) {
    const length = view.getUint32(at);
    const type = fourCc(view, at + 4);
    const next = at + CHUNK_OVERHEAD + length;
    if (type === "IEND") return imageData && next === view.byteLength;
    imageData ||= type === "IDAT";
    at = next;
  }
  return false;
}

// As for a PNG, image data must be present and the container must end the
// file: the RIFF size names the file's length, and the chunks fill it
// exactly. Image data is a VP8 or VP8L chunk at the top level long enough
// for its frame header. An animation is refused however it says so: by the
// VP8X flag or by ANIM and ANMF chunks, even beside a top-level frame.
function hasWebpImageData(view: DataView): boolean {
  if (view.getUint32(4, true) !== view.byteLength - RIFF_CHUNK_HEADER)
    return false;
  const { chunks, end } = riffChunks(view);
  if (end !== view.byteLength || isAnimated(view, chunks)) return false;
  return chunks.some((chunk) => holdsImageHeader(view, chunk));
}

function isAnimated(view: DataView, chunks: RiffChunk[]): boolean {
  const flagged =
    fourCc(view, RIFF_HEADER_BYTES) === "VP8X" &&
    (view.getUint8(WEBP_FIRST_DATA) & VP8X_ANIMATION_FLAG) !== 0;
  return flagged || chunks.some((c) => WEBP_ANIMATION_CHUNKS.includes(c.name));
}

// Each chunk's data is padded to an even length (RFC 9649, section 2). The
// walk stops at the first chunk header the file cannot hold; `end` is the
// file's length only when the chunks fill it exactly.
function riffChunks(view: DataView): { chunks: RiffChunk[]; end: number } {
  const chunks: RiffChunk[] = [];
  let at = RIFF_HEADER_BYTES;
  while (at + RIFF_CHUNK_HEADER <= view.byteLength) {
    const length = view.getUint32(at + 4, true);
    chunks.push({
      name: fourCc(view, at),
      data: at + RIFF_CHUNK_HEADER,
      length,
    });
    at += RIFF_CHUNK_HEADER + length + (length % 2);
  }
  return { chunks, end: at };
}

function holdsImageHeader(view: DataView, chunk: RiffChunk): boolean {
  const header = WEBP_IMAGE_HEADER.get(chunk.name);
  if (header === undefined || chunk.length < header) return false;
  return chunk.data + header <= view.byteLength;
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
// stores the size its own way (RFC 9649, sections 2.5 to 2.7). A simple
// file's size is its first chunk's frame header, read only when that chunk
// holds the whole header, so a later chunk's bytes never stand in for it.
function webpSize(view: DataView): Size {
  if (view.byteLength < 30) return null;
  if (fourCc(view, RIFF_HEADER_BYTES) === "VP8X") return extendedWebpSize(view);
  const first: RiffChunk = {
    name: fourCc(view, RIFF_HEADER_BYTES),
    data: WEBP_FIRST_DATA,
    length: view.getUint32(RIFF_HEADER_BYTES + 4, true),
  };
  return holdsImageHeader(view, first) ? frameSize(view, first) : null;
}

// An extended file's canvas (24 bits a side) is only a claim: a decoder
// draws the image data at its own size, so the size is the first VP8 or
// VP8L chunk's, and a canvas that disagrees with it makes no size at all.
function extendedWebpSize(view: DataView): Size {
  const image = riffChunks(view).chunks.find((c) =>
    WEBP_IMAGE_HEADER.has(c.name),
  );
  if (!image || !holdsImageHeader(view, image)) return null;
  const size = frameSize(view, image);
  const width = uint24(view, 24) + 1;
  const height = uint24(view, 27) + 1;
  return size?.width === width && size.height === height ? size : null;
}

function frameSize(view: DataView, image: RiffChunk): Size {
  return (image.name === "VP8L" ? vp8lSize : vp8Size)(view, image.data);
}

// A key frame's tag, its start code, then 14-bit width and height, each
// with 2 scaling bits above it.
function vp8Size(view: DataView, data: number): Size {
  const startCode = VP8_START_CODE.every(
    (b, i) => view.getUint8(data + 3 + i) === b,
  );
  if (!startCode) return null;
  return {
    width: view.getUint16(data + 6, true) & FOURTEEN_BITS,
    height: view.getUint16(data + 8, true) & FOURTEEN_BITS,
  };
}

// The signature byte, then width - 1 and height - 1 in 14 bits each.
function vp8lSize(view: DataView, data: number): Size {
  if (view.getUint8(data) !== VP8L_SIGNATURE) return null;
  const bits = view.getUint32(data + 1, true);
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
