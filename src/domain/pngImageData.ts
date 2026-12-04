/**
 * Responsibility: Bounds what a PNG's image data inflates to by the size its
 *   header declares, so a small file can never stand for gigabytes.
 * Layer: Domain. Pure functions shared by the browser and Convex; no I/O,
 *   no React.
 * Dependencies: fflate (Unzlib).
 *
 * Whatever decodes a stored PNG in full (the PDF writer) inflates the whole
 * image data with no limit. fflate runs synchronously, in slices, so the
 * check stops early; the browser's DecompressionStream inflates each write in
 * full before a reader can stop it.
 */
import { Unzlib } from "fflate";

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

/**
 * Whether a PNG's image data inflates to no more than an image of its
 * declared size needs, inflating in small slices and stopping as soon as it
 * passes that.
 *
 * @param bytes - The PNG file, its IHDR already read.
 * @param size - The width and height its IHDR declares.
 * @returns False for image data that inflates past the size (a
 *   decompression bomb) or is not a zlib stream; true otherwise, even when
 *   it inflates to less.
 */
export function inflatesWithin(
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
