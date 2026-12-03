/**
 * Responsibility: Builds the headers of PNG and WebP images, and hostile
 *   look-alikes, for the branding image tests.
 * Layer: Test. Fixture for Vitest and convex-test suites; never shipped.
 * Dependencies: none.
 *
 * Only the headers are real: the image rules read sizes from them and never
 * decode pixels, so the bytes after them are zeros.
 */

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const IHDR_LENGTH = 13;
// The signature, the IHDR chunk's length, type and data, and its CRC.
const PNG_HEADER_BYTES = 33;
const WEBP_HEADER_BYTES = 30;

/**
 * A PNG whose IHDR names `width` × `height`.
 *
 * @param width - Pixels across, as the header claims them.
 * @param height - Pixels down, as the header claims them.
 * @param size - The file's length in bytes; at least the header's.
 * @returns The file's bytes.
 */
export function pngOf(width: number, height: number, size = 64): ArrayBuffer {
  const bytes = new Uint8Array(Math.max(size, PNG_HEADER_BYTES));
  const view = new DataView(bytes.buffer);
  bytes.set(PNG_SIGNATURE);
  view.setUint32(8, IHDR_LENGTH);
  bytes.set(ascii("IHDR"), 12);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes.buffer;
}

/**
 * A WebP in one of its three formats, naming `width` × `height`.
 *
 * @param format - Lossy (`VP8 `), lossless (`VP8L`) or extended (`VP8X`).
 * @param width - Pixels across, 1 to 16383 (VP8, VP8L) or 2^24 (VP8X).
 * @param height - Pixels down, in the same range.
 * @returns The file's bytes.
 */
export function webpOf(
  format: "VP8 " | "VP8L" | "VP8X",
  width: number,
  height: number,
): ArrayBuffer {
  const bytes = new Uint8Array(WEBP_HEADER_BYTES);
  const view = new DataView(bytes.buffer);
  bytes.set(ascii("RIFF"));
  view.setUint32(4, WEBP_HEADER_BYTES - 8, true);
  bytes.set(ascii(`WEBP${format}`), 8);
  if (format === "VP8 ") {
    bytes.set([0x9d, 0x01, 0x2a], 23);
    view.setUint16(26, width, true);
    view.setUint16(28, height, true);
  } else if (format === "VP8L") {
    bytes[20] = 0x2f;
    view.setUint32(21, (width - 1) | ((height - 1) << 14), true);
  } else {
    setUint24(view, 24, width - 1);
    setUint24(view, 27, height - 1);
  }
  return bytes.buffer;
}

/**
 * Text as bytes, for an SVG or a web page passed off as an image.
 *
 * @param text - The file's text.
 * @returns Its UTF-8 bytes.
 */
export function textFile(text: string): ArrayBuffer {
  return new TextEncoder().encode(text).buffer as ArrayBuffer;
}

/**
 * A PNG header followed by a web page, so the file is both.
 *
 * @param width - Pixels across, as the header claims them.
 * @param height - Pixels down, as the header claims them.
 * @returns The file's bytes.
 */
export function pngHtmlPolyglot(width: number, height: number): ArrayBuffer {
  const page = ascii("<html><script>alert(document.cookie)</script></html>");
  const bytes = new Uint8Array(PNG_HEADER_BYTES + page.length);
  bytes.set(new Uint8Array(pngOf(width, height, PNG_HEADER_BYTES)));
  bytes.set(page, PNG_HEADER_BYTES);
  return bytes.buffer;
}

function ascii(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

function setUint24(view: DataView, at: number, value: number): void {
  view.setUint16(at, value & 0xffff, true);
  view.setUint8(at + 2, value >> 16);
}
