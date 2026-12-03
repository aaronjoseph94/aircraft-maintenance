/**
 * Responsibility: Builds PNG, WebP and JPEG files, and hostile look-alikes,
 *   for the branding image tests.
 * Layer: Test. Fixture for Vitest and convex-test suites; never shipped.
 * Dependencies: fflate (zlibSync).
 *
 * Only the structure is real: the image rules read sizes from the headers,
 * check that image data is present and bound what a PNG's inflates to, but
 * never decode pixels. So a PNG's image data is an empty zlib stream padded
 * with zeros, and the chunk CRCs are not computed.
 */
import { zlibSync } from "fflate";

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const IHDR_LENGTH = 13;
// The signature, the IHDR chunk's length, type and data, and its CRC.
const PNG_HEADER_BYTES = 33;
// A chunk's length, type and CRC around its data.
const CHUNK_OVERHEAD = 12;
// A complete zlib stream of nothing; an inflater ignores what follows it.
const EMPTY_ZLIB = [0x78, 0x9c, 0x03, 0x00, 0x00, 0x00, 0x00, 0x01];
// The header, an IDAT chunk holding EMPTY_ZLIB, and the IEND chunk.
const PNG_MIN_BYTES = 65;
const RGBA = 6;
const BIT_DEPTH = 8;
const WEBP_HEADER_BYTES = 30;
// "RIFF" and its size, then "WEBP": what a chunk's offsets count from.
const RIFF_HEADER_BYTES = 12;
// A RIFF chunk's FourCC and little-endian size before its data.
const RIFF_CHUNK_HEADER = 8;
// The RIFF header, the canvas chunk and the image data chunk's own header.
const EXTENDED_WEBP_HEADER_BYTES = 38;
// Room after those for a lossless header's 5 bytes, rounded up to even.
const EXTENDED_WEBP_MIN_BYTES = 44;

/**
 * A PNG whose IHDR names `width` × `height`, followed by one IDAT chunk
 * filling the file and the IEND chunk. Its image data inflates to nothing.
 *
 * @param width - Pixels across, as the header claims them.
 * @param height - Pixels down, as the header claims them.
 * @param size - The file's length in bytes; at least 65, so the IDAT chunk
 *   holds an empty zlib stream.
 * @returns The file's bytes.
 */
export function pngOf(width: number, height: number, size = 72): ArrayBuffer {
  const data = new Uint8Array(size - PNG_HEADER_BYTES - 2 * CHUNK_OVERHEAD);
  if (size < PNG_MIN_BYTES)
    throw new RangeError(`A PNG fixture needs 65 bytes, not ${size}.`);
  data.set(EMPTY_ZLIB);
  return pngWith(width, height, [chunk("IDAT", data)]);
}

/**
 * An 8-bit RGBA PNG of `width` × `height` whose image data inflates to
 * `inflated` bytes of zeros; an image of that size needs exactly
 * `height × (1 + 4 × width)`, so any more is a decompression bomb.
 *
 * @param width - Pixels across, as the header claims them.
 * @param height - Pixels down, as the header claims them.
 * @param inflated - What the image data inflates to, in bytes.
 * @returns The file's bytes.
 */
export function pngInflatingTo(
  width: number,
  height: number,
  inflated: number,
): ArrayBuffer {
  const data = zlibSync(new Uint8Array(inflated), { level: 9 });
  return pngWith(width, height, [chunk("IDAT", data)], RGBA);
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
 * A whole WebP file of `size` bytes, its RIFF size matching the file. A
 * lossy or lossless file is its one image data chunk; an extended one
 * (`VP8X`) is a canvas chunk followed by a lossless image data chunk of the
 * same size, as an image with a canvas size and flags is.
 *
 * @param format - Lossy (`VP8 `), lossless (`VP8L`) or extended (`VP8X`).
 * @param width - Pixels across, as the headers claim them.
 * @param height - Pixels down, as the headers claim them.
 * @param size - The file's length in bytes: even, and at least 40 (44 for
 *   an extended file, so its image data holds the lossless header).
 * @returns The file's bytes.
 */
export function webpFileOf(
  format: "VP8 " | "VP8L" | "VP8X",
  width: number,
  height: number,
  size = 64,
): ArrayBuffer {
  const least = format === "VP8X" ? EXTENDED_WEBP_MIN_BYTES : 40;
  if (size % 2 !== 0 || size < least)
    throw new RangeError(
      `A ${format} fixture needs an even size from ${least}.`,
    );
  if (format === "VP8X")
    return webpChunksOf([
      ["VP8X", vp8xData(width, height)],
      ["VP8L", vp8lData(width, height, size - EXTENDED_WEBP_HEADER_BYTES)],
    ]);
  const data = size - RIFF_HEADER_BYTES - RIFF_CHUNK_HEADER;
  const image = format === "VP8 " ? vp8Data : vp8lData;
  return webpChunksOf([[format, image(width, height, data)]]);
}

/**
 * A WebP container holding the given top-level chunks in order, each sized
 * and padded to an even length, with the RIFF size matching the file.
 *
 * @param chunks - Each chunk's FourCC and data.
 * @returns The file's bytes.
 */
export function webpChunksOf(chunks: [string, Uint8Array][]): ArrayBuffer {
  const parts = chunks.map(([name, data]) => {
    const bytes = new Uint8Array(
      RIFF_CHUNK_HEADER + data.length + (data.length % 2),
    );
    bytes.set(ascii(name));
    new DataView(bytes.buffer).setUint32(4, data.length, true);
    bytes.set(data, RIFF_CHUNK_HEADER);
    return bytes;
  });
  const file = concat([
    ascii("RIFF"),
    new Uint8Array(4),
    ascii("WEBP"),
    ...parts,
  ]);
  new DataView(file.buffer).setUint32(4, file.length - RIFF_CHUNK_HEADER, true);
  return file.buffer;
}

/**
 * A lossy (`VP8 `) chunk's data: a key frame's tag, its start code and the
 * 14-bit width and height, then zeros.
 *
 * @param width - Pixels across, 0 to 16383.
 * @param height - Pixels down, 0 to 16383.
 * @param size - The data's length; at least 10 to hold the whole header.
 * @returns The data, cut to `size` bytes.
 */
export function vp8Data(width: number, height: number, size = 10): Uint8Array {
  const header = new Uint8Array(Math.max(size, 10));
  header.set([0x9d, 0x01, 0x2a], 3);
  new DataView(header.buffer).setUint16(6, width, true);
  new DataView(header.buffer).setUint16(8, height, true);
  return header.slice(0, size);
}

/**
 * A lossless (`VP8L`) chunk's data: the signature byte, then width - 1 and
 * height - 1 in 14 bits each, then zeros.
 *
 * @param width - Pixels across, 1 to 16384.
 * @param height - Pixels down, 1 to 16384.
 * @param size - The data's length; at least 5 to hold the whole header.
 * @returns The data, cut to `size` bytes.
 */
export function vp8lData(width: number, height: number, size = 5): Uint8Array {
  const header = new Uint8Array(Math.max(size, 5));
  header[0] = 0x2f;
  new DataView(header.buffer).setUint32(
    1,
    (width - 1) | ((height - 1) << 14),
    true,
  );
  return header.slice(0, size);
}

/**
 * An extended (`VP8X`) chunk's data: the flags byte, three reserved bytes,
 * then the canvas's width - 1 and height - 1 in 24 bits each.
 *
 * @param width - The canvas's pixels across, 1 to 2^24.
 * @param height - The canvas's pixels down, 1 to 2^24.
 * @param flags - The flags byte; 0x02 marks an animation.
 * @returns The chunk's 10 bytes.
 */
export function vp8xData(width: number, height: number, flags = 0): Uint8Array {
  const data = new Uint8Array(10);
  data[0] = flags;
  setUint24(new DataView(data.buffer), 4, width - 1);
  setUint24(new DataView(data.buffer), 7, height - 1);
  return data;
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
    chunk("IDAT", new Uint8Array(EMPTY_ZLIB)),
  ]);
}

// The signature, IHDR, the given chunks and IEND. Colour type 0 with a bit
// depth of 0 is no real PNG's, and makes the image data's bound one filter
// byte a row.
function pngWith(
  width: number,
  height: number,
  chunks: Uint8Array[],
  colourType = 0,
) {
  const ihdr = new Uint8Array(IHDR_LENGTH);
  const view = new DataView(ihdr.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  if (colourType) ihdr.set([BIT_DEPTH, colourType], 8);
  const parts = [
    new Uint8Array(PNG_SIGNATURE),
    chunk("IHDR", ihdr),
    ...chunks,
    ...(chunks.length > 0 ? [chunk("IEND", new Uint8Array(0))] : []),
  ];
  return concat(parts).buffer;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const bytes = new Uint8Array(CHUNK_OVERHEAD + data.length);
  new DataView(bytes.buffer).setUint32(0, data.length);
  bytes.set(ascii(type), 4);
  bytes.set(data, 8);
  return bytes;
}

function concat(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(parts.reduce((n, part) => n + part.length, 0));
  let at = 0;
  for (const part of parts) {
    bytes.set(part, at);
    at += part.length;
  }
  return bytes;
}

function ascii(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

function setUint24(view: DataView, at: number, value: number): void {
  view.setUint16(at, value & 0xffff, true);
  view.setUint8(at + 2, value >> 16);
}
