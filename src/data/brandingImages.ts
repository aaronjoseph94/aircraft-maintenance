/**
 * Responsibility: Prepares branding images in the browser (the logo fitted
 *   and re-encoded as a PNG, the four icons drawn from one source, the
 *   default aircraft photo fitted to its size as a WebP) and reads the
 *   logo's bytes for PDFs.
 * Layer: Data. Browser canvas, fetch, base64 decoding and inflating; no
 *   React.
 * Dependencies: fflate (Unzlib), src/domain/brandingImages.ts (sizes and the
 *   PNG reader), src/domain/brandingImageSizes.ts (LOGO_MAX_PIXELS).
 *
 * Drawing every image again through a canvas leaves only pixels: no text
 * chunks or other payloads travel with it. The server checks every upload
 * again by its bytes, so these steps are for the user, never the guard.
 */
import { Unzlib } from "fflate";
import {
  AIRCRAFT_PHOTO_SIZE,
  ICON_SET,
  imageDimensions,
  LOGO_MAX_EDGE,
} from "../domain/brandingImages";
import { LOGO_MAX_PIXELS } from "../domain/brandingImageSizes";

/** A PNG ready to embed in a PDF. */
export interface PdfImage {
  /** The PNG file's bytes. */
  data: Uint8Array;
  width: number;
  height: number;
}

/** How an icon's background is made: white, the accent, or the source. */
export type IconMode = "white" | "accent" | "square";

const PNG = "image/png";
const WEBP = "image/webp";
// Lossy WebP at this quality keeps a 1280 × 500 photo far under its 1 MiB
// limit; a lossless PNG of the same photo is usually over it.
const PHOTO_QUALITY = 0.85;
const DATA_URL = "data:";
const BASE64_MARK = ";base64";
// SVG can carry script and is refused everywhere; these the canvas decodes.
const SOURCE_TYPES = [PNG, "image/jpeg", "image/webp"];
const NOT_AN_IMAGE = "Choose a PNG, JPEG or WebP image.";
const UNREADABLE = `Unable to read this image. ${NOT_AN_IMAGE}`;
const UNPREPARED = "Unable to prepare this image. Try again.";
const WHITE = "#ffffff";
// Android crops a maskable icon to a shape inside its central 80%
// (the W3C manifest's safe zone), so the source stays within it.
const SAFE_ZONE_INSET = 0.1;
const MASKABLE_FILE = "maskable-512.png";
// A print waits this long for the logo, then goes on without it.
const LOGO_READ_TIMEOUT_MS = 5_000;
const PNG_SIGNATURE_BYTES = 8;
// A chunk's length and type before its data, and its CRC after.
const CHUNK_LENGTH_BYTES = 4;
const CHUNK_HEAD_BYTES = 8;
const CHUNK_CRC_BYTES = 4;
const IHDR_BIT_DEPTH = 24;
const IHDR_COLOR_TYPE = 25;
const IHDR_INTERLACE = 28;
const BITS_PER_BYTE = 8;
// Samples per pixel by PNG colour type: grey, RGB, palette, grey with alpha,
// RGBA.
const CHANNELS = new Map([
  [0, 1],
  [2, 3],
  [3, 1],
  [4, 2],
  [6, 4],
]);
// Each Adam7 pass's first column and row, then its column and row steps;
// a plain image is one pass over every pixel.
const ADAM7_PASSES = [
  [0, 0, 8, 8],
  [4, 0, 8, 8],
  [0, 4, 4, 8],
  [2, 0, 4, 4],
  [0, 2, 2, 4],
  [1, 0, 2, 2],
  [0, 1, 1, 2],
];
const NO_INTERLACE = [[0, 0, 1, 1]];
// Deflate turns one input byte into at most about 1 KiB, so feeding 1 KiB
// at a time bounds the output past the limit to about 1 MiB.
const INFLATE_SLICE_BYTES = 1024;

/** A rectangle on the canvas, in pixels. */
interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * The logo as uploaded: drawn again as a PNG, scaled down to at most
 * {@link LOGO_MAX_EDGE} pixels on its longest side, transparency kept.
 *
 * @param file - The chosen image: PNG, JPEG or WebP.
 * @returns A PNG named "logo.png".
 * @throws {Error} "Choose a PNG, JPEG or WebP image." for any other type,
 *   SVG included; "Unable to read this image. …" when it does not decode.
 */
export async function prepareLogo(file: File): Promise<File> {
  const image = await openImage(file);
  const scale = Math.min(
    1,
    LOGO_MAX_EDGE / Math.max(image.width, image.height),
  );
  const width = Math.max(1, Math.round(image.width * scale));
  const height = Math.max(1, Math.round(image.height * scale));
  const canvas = canvasOf(width, height);
  context2d(canvas).drawImage(image, 0, 0, width, height);
  image.close();
  return encodePng(canvas, "logo.png");
}

/**
 * The install's four icons, drawn from one source image. A white or accent
 * background shows the whole source inside the central 80%; "square" fills
 * each icon with the source, cropped to a square, except that the maskable
 * one keeps it inside its central 80% on white.
 *
 * @param source - The chosen image: PNG, JPEG or WebP.
 * @param mode - The background.
 * @param accentFill - The accent's fill color, as CSS, for "accent".
 * @returns PNGs in `ICON_SET` order, each named by its file and sized
 *   exactly.
 * @throws {Error} As {@link prepareLogo}.
 */
export async function prepareIcons(
  source: File,
  mode: IconMode,
  accentFill: string,
): Promise<File[]> {
  const image = await openImage(source);
  const background = mode === "accent" ? accentFill : WHITE;
  const icons = await Promise.all(
    ICON_SET.map(({ file, size }) => {
      const canvas = canvasOf(size, size);
      const context = context2d(canvas);
      context.fillStyle = background;
      context.fillRect(0, 0, size, size);
      const inset =
        mode === "square" && file !== MASKABLE_FILE
          ? 0
          : size * SAFE_ZONE_INSET;
      const box = {
        x: inset,
        y: inset,
        width: size - 2 * inset,
        height: size - 2 * inset,
      };
      drawFitted(context, image, box, mode === "square");
      return encodePng(canvas, file);
    }),
  );
  image.close();
  return icons;
}

/**
 * The default aircraft photo as uploaded: the whole photo fitted inside
 * `AIRCRAFT_PHOTO_SIZE` and centred, the rest left transparent, encoded as
 * WebP.
 *
 * @param file - The chosen image: PNG, JPEG or WebP.
 * @returns "aircraft.webp"; "aircraft.png" from a browser that cannot encode
 *   WebP (Safari), which is often too large to upload.
 * @throws {Error} As {@link prepareLogo}.
 */
export async function prepareAircraftPhoto(file: File): Promise<File> {
  const image = await openImage(file);
  const { width, height } = AIRCRAFT_PHOTO_SIZE;
  const canvas = canvasOf(width, height);
  drawFitted(context2d(canvas), image, { x: 0, y: 0, width, height }, false);
  image.close();
  const blob = await encode(canvas, WEBP, PHOTO_QUALITY);
  const name = blob.type === WEBP ? "aircraft.webp" : "aircraft.png";
  return new File([blob], name, { type: blob.type });
}

/**
 * The logo's PNG for a PDF, read from where the page shows it.
 *
 * @param src - The image's address: `/brand/logo?v=…` live, a data URL in
 *   the demo.
 * @returns Its bytes and size; null, so the PDF prints without the logo,
 *   for a failed read or one still unanswered after 5 s, an answer that is
 *   not a PNG, one declaring more than `LOGO_MAX_PIXELS`, or one whose image
 *   data inflates to more than its size needs or not at all.
 */
export async function brandImageForPdf(src: string): Promise<PdfImage | null> {
  const bytes = src.startsWith(DATA_URL)
    ? decodeDataUrl(src)
    : await fetchBytes(src);
  const size = bytes && imageDimensions(PNG, bytes.buffer);
  if (!size || size.width * size.height > LOGO_MAX_PIXELS) return null;
  return inflatesWithin(bytes, size) ? { data: bytes, ...size } : null;
}

async function fetchBytes(
  src: string,
): Promise<Uint8Array<ArrayBuffer> | null> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), LOGO_READ_TIMEOUT_MS);
  try {
    const answer = await fetch(src, { signal: stop.signal });
    if (!answer.ok) return null;
    return new Uint8Array(await answer.arrayBuffer());
  } catch {
    // Offline, the network failed or the read stalled: the export still
    // works, without the logo.
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// The PDF writer inflates the whole image data with no limit, so a small
// file can hold gigabytes. Inflate it here first in small slices, stopping
// once it passes what an image of the declared size needs. fflate runs
// synchronously; the browser's DecompressionStream inflates each write in
// full before a reader can stop it.
function inflatesWithin(
  bytes: Uint8Array<ArrayBuffer>,
  size: { width: number; height: number },
): boolean {
  const limit = imageDataBytes(bytes, size);
  let total = 0;
  const inflater = new Unzlib((part) => (total += part.length));
  try {
    for (const part of imageData(bytes))
      for (
        let at = 0;
        at < part.length && total <= limit;
        at += INFLATE_SLICE_BYTES
      )
        inflater.push(part.subarray(at, at + INFLATE_SLICE_BYTES));
    if (total <= limit) inflater.push(new Uint8Array(0), true);
  } catch {
    // Not a zlib stream: the PDF writer would refuse it too.
    return false;
  }
  return total <= limit;
}

// What a valid PNG's image data inflates to: per pass, each row is a filter
// byte and the row's pixels packed to whole bytes; a pass with no columns
// or rows adds nothing.
function imageDataBytes(
  bytes: Uint8Array<ArrayBuffer>,
  { width, height }: { width: number; height: number },
): number {
  const channels = CHANNELS.get(bytes[IHDR_COLOR_TYPE]) ?? 0;
  const bits = channels * bytes[IHDR_BIT_DEPTH];
  const passes = bytes[IHDR_INTERLACE] ? ADAM7_PASSES : NO_INTERLACE;
  return passes.reduce((total, [x0, y0, dx, dy]) => {
    const columns = Math.max(0, Math.ceil((width - x0) / dx));
    const rows = Math.max(0, Math.ceil((height - y0) / dy));
    if (!columns) return total;
    return total + rows * (1 + Math.ceil((columns * bits) / BITS_PER_BYTE));
  }, 0);
}

// The IDAT chunks' data, in order; a chunk running past the file ends it.
function imageData(bytes: Uint8Array<ArrayBuffer>): Uint8Array<ArrayBuffer>[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let at = PNG_SIGNATURE_BYTES;
  while (at + CHUNK_HEAD_BYTES <= bytes.length) {
    const length = view.getUint32(at);
    const start = at + CHUNK_HEAD_BYTES;
    const type = String.fromCharCode(
      ...bytes.subarray(at + CHUNK_LENGTH_BYTES, start),
    );
    if (type === "IDAT") parts.push(bytes.subarray(start, start + length));
    at = start + length + CHUNK_CRC_BYTES;
  }
  return parts;
}

// The pinned CSP's connect-src has no data:, so fetch() refuses the demo's
// data URL in the production build; its bytes are in the address itself.
function decodeDataUrl(src: string): Uint8Array<ArrayBuffer> | null {
  const comma = src.indexOf(",");
  if (!src.slice(0, comma).endsWith(BASE64_MARK)) return null;
  try {
    return Uint8Array.from(atob(src.slice(comma + 1)), (c) => c.charCodeAt(0));
  } catch {
    // Not base64: no logo, as for a failed read.
    return null;
  }
}

async function openImage(file: File): Promise<ImageBitmap> {
  if (!SOURCE_TYPES.includes(file.type)) throw new Error(NOT_AN_IMAGE);
  try {
    return await createImageBitmap(file);
  } catch {
    // The browser could not decode it; say so in the user's terms.
    throw new Error(UNREADABLE);
  }
}

// Contain shows the whole source in the box; cover fills the box with the
// source's central square or rectangle.
function drawFitted(
  context: CanvasRenderingContext2D,
  image: ImageBitmap,
  box: Box,
  cover: boolean,
): void {
  const fit = cover ? Math.max : Math.min;
  const scale = fit(box.width / image.width, box.height / image.height);
  const width = image.width * scale;
  const height = image.height * scale;
  context.save();
  context.beginPath();
  context.rect(box.x, box.y, box.width, box.height);
  context.clip();
  context.drawImage(
    image,
    box.x + (box.width - width) / 2,
    box.y + (box.height - height) / 2,
    width,
    height,
  );
  context.restore();
}

function canvasOf(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function context2d(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const context = canvas.getContext("2d");
  if (!context) throw new Error(UNPREPARED);
  return context;
}

async function encodePng(
  canvas: HTMLCanvasElement,
  name: string,
): Promise<File> {
  return new File([await encode(canvas, PNG)], name, { type: PNG });
}

// The blob's type is what the browser made, which may differ from the type
// asked for: a browser that cannot encode one makes a PNG.
function encode(
  canvas: HTMLCanvasElement,
  type: string,
  quality?: number,
): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error(UNPREPARED))),
      type,
      quality,
    ),
  );
}
