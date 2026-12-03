/**
 * Responsibility: Builds PNG, WebP and JPEG files, and hostile look-alikes,
 *   for the branding image tests.
 * Layer: Test. Fixture for Vitest and convex-test suites; never shipped.
 * Dependencies: none.
 *
 * Only the structure is real: the image rules read sizes from the headers
 * and check that image data is present, but never decode pixels, so the data
 * is zeros and the chunk CRCs are not computed.
 */

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const IHDR_LENGTH = 13;
// The signature, the IHDR chunk's length, type and data, and its CRC.
const PNG_HEADER_BYTES = 33;
// A chunk's length, type and CRC around its data.
const CHUNK_OVERHEAD = 12;
const WEBP_HEADER_BYTES = 30;
// "RIFF" and its size, then "WEBP": what a chunk's offsets count from.
const RIFF_HEADER_BYTES = 12;
// A RIFF chunk's FourCC and little-endian size before its data.
const RIFF_CHUNK_HEADER = 8;

/**
 * A PNG whose IHDR names `width` × `height`, followed by one IDAT chunk
 * filling the file and the IEND chunk.
 *
 * @param width - Pixels across, as the header claims them.
 * @param height - Pixels down, as the header claims them.
 * @param size - The file's length in bytes; at least 58, so the IDAT chunk
 *   holds a byte.
 * @returns The file's bytes.
 */
export function pngOf(width: number, height: number, size = 64): ArrayBuffer {
  const data = size - PNG_HEADER_BYTES - 2 * CHUNK_OVERHEAD;
  if (data < 1)
    throw new RangeError(`A PNG fixture needs 58 bytes, not ${size}.`);
  return pngWith(width, height, [chunk("IDAT", new Uint8Array(data))]);
}

/**
 * The signature and IHDR of a PNG and nothing after them: a header that
 * promises an image and carries none.
 *
 * @param width - Pixels across, as the header claims them.
 * @param height - Pixels down, as the header claims them.
 * @returns The file's 33 bytes.
 */
export function pngHeaderOnly(width: number, height: number): ArrayBuffer {
  return pngWith(width, height, []);
}

/**
 * A minimal baseline JPEG's markers: SOI, a JFIF APP0 segment, a DHT
 * segment (which is not a frame header), then the SOF0 frame header naming
 * `width` × `height`.
 *
 * @param width - Pixels across, 1 to 65535.
 * @param height - Pixels down, 1 to 65535.
 * @returns The file's bytes.
 */
export function jpegOf(width: number, height: number): ArrayBuffer {
  const app0 = [
    0xff,
    0xe0,
    0x00,
    0x10,
    ...ascii("JFIF\0"),
    1,
    1,
    0,
    0,
    1,
    0,
    1,
    0,
    0,
  ];
  const dht = [0xff, 0xc4, 0x00, 0x04, 0x00, 0x00];
  const sof0 = [
    0xff,
    0xc0,
    0x00,
    0x0b,
    0x08,
    height >> 8,
    height & 0xff,
    width >> 8,
    width & 0xff,
    0x01,
    0x01,
    0x11,
    0x00,
  ];
  return new Uint8Array([0xff, 0xd8, ...app0, ...dht, ...sof0]).buffer;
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
 * A whole WebP file: the header {@link webpOf} gives, with its first chunk's
 * size set and the RIFF size matching the file. A lossy or lossless file's
 * first chunk is its image data; an extended one (`VP8X`) is followed by a
 * lossless image data chunk, as an image with a canvas size and flags is.
 *
 * @param format - Lossy (`VP8 `), lossless (`VP8L`) or extended (`VP8X`).
 * @param width - Pixels across, as the header claims them.
 * @param height - Pixels down, as the header claims them.
 * @param size - The file's length in bytes: even, and at least 40.
 * @returns The file's bytes.
 */
export function webpFileOf(
  format: "VP8 " | "VP8L" | "VP8X",
  width: number,
  height: number,
  size = 64,
): ArrayBuffer {
  if (size % 2 !== 0 || size < WEBP_HEADER_BYTES + 10)
    throw new RangeError(`A WebP fixture needs an even size from 40.`);
  const bytes = new Uint8Array(size);
  bytes.set(new Uint8Array(webpOf(format, width, height)));
  const view = new DataView(bytes.buffer);
  view.setUint32(4, size - RIFF_CHUNK_HEADER, true);
  const first = RIFF_HEADER_BYTES;
  if (format !== "VP8X") {
    view.setUint32(first + 4, size - first - RIFF_CHUNK_HEADER, true);
    return bytes.buffer;
  }
  view.setUint32(
    first + 4,
    WEBP_HEADER_BYTES - first - RIFF_CHUNK_HEADER,
    true,
  );
  bytes.set(ascii("VP8L"), WEBP_HEADER_BYTES);
  const data = size - WEBP_HEADER_BYTES - RIFF_CHUNK_HEADER;
  view.setUint32(WEBP_HEADER_BYTES + 4, data, true);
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
 * A well-formed PNG that is also a web page: the page sits in a text chunk
 * between the header and the image data.
 *
 * @param width - Pixels across, as the header claims them.
 * @param height - Pixels down, as the header claims them.
 * @returns The file's bytes.
 */
export function pngHtmlPolyglot(width: number, height: number): ArrayBuffer {
  const page = ascii("<html><script>alert(document.cookie)</script></html>");
  return pngWith(width, height, [
    chunk("tEXt", page),
    chunk("IDAT", new Uint8Array(1)),
  ]);
}

// The signature, IHDR, the given chunks and IEND.
function pngWith(width: number, height: number, chunks: Uint8Array[]) {
  const ihdr = new Uint8Array(IHDR_LENGTH);
  const view = new DataView(ihdr.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  const parts = [
    new Uint8Array(PNG_SIGNATURE),
    chunk("IHDR", ihdr),
    ...chunks,
    ...(chunks.length > 0 ? [chunk("IEND", new Uint8Array(0))] : []),
  ];
  const bytes = new Uint8Array(parts.reduce((n, part) => n + part.length, 0));
  let at = 0;
  for (const part of parts) {
    bytes.set(part, at);
    at += part.length;
  }
  return bytes.buffer;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const bytes = new Uint8Array(CHUNK_OVERHEAD + data.length);
  new DataView(bytes.buffer).setUint32(0, data.length);
  bytes.set(ascii(type), 4);
  bytes.set(data, 8);
  return bytes;
}

function ascii(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

function setUint24(view: DataView, at: number, value: number): void {
  view.setUint16(at, value & 0xffff, true);
  view.setUint8(at + 2, value >> 16);
}
