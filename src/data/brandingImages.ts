/**
 * Responsibility: Prepares branding images in the browser (the logo fitted
 *   and re-encoded as a PNG, the four icons drawn from one source) and reads
 *   the logo's bytes for PDFs.
 * Layer: Data. Browser canvas, fetch, base64 decoding and inflating; no
 *   React.
 * Dependencies: src/domain/brandingImages.ts (sizes and the PNG reader),
 *   src/domain/brandingImageSizes.ts (LOGO_MAX_PIXELS).
 *
 * Drawing every image again through a canvas leaves only pixels: no text
 * chunks or other payloads travel with it. The server checks every upload
 * again by its bytes, so these steps are for the user, never the guard.
 */
import {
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
// An interlaced image adds a filter byte per row of each of its 7 passes;
// twice the plain size covers that with room to spare.
const INTERLACE_ALLOWANCE = 2;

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
  return (await inflatesWithin(bytes, size)) ? { data: bytes, ...size } : null;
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
// file can hold gigabytes. Inflate it here first, stopping once it passes
// what an image of the declared size can need.
async function inflatesWithin(
  bytes: Uint8Array<ArrayBuffer>,
  size: { width: number; height: number },
): Promise<boolean> {
  const channels = CHANNELS.get(bytes[IHDR_COLOR_TYPE]) ?? 0;
  const rowBytes = Math.ceil(
    (size.width * channels * bytes[IHDR_BIT_DEPTH]) / BITS_PER_BYTE,
  );
  const limit = INTERLACE_ALLOWANCE * size.height * (1 + rowBytes);
  const inflated = new Blob(imageData(bytes))
    .stream()
    .pipeThrough(new DecompressionStream("deflate"));
  try {
    return (await streamedBytes(inflated, limit)) <= limit;
  } catch {
    // Not a deflate stream: the PDF writer would refuse it too.
    return false;
  }
}

// Reads until the end or just past `limit`, whichever comes first.
async function streamedBytes(
  stream: ReadableStream<Uint8Array>,
  limit: number,
): Promise<number> {
  const reader = stream.getReader();
  let total = 0;
  for (let part = await reader.read(); !part.done; part = await reader.read()) {
    total += part.value.length;
    if (total > limit) break;
  }
  await reader.cancel();
  return total;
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

function encodePng(canvas: HTMLCanvasElement, name: string): Promise<File> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => {
      if (!blob) return reject(new Error(UNPREPARED));
      resolve(new File([blob], name, { type: PNG }));
    }, PNG),
  );
}
