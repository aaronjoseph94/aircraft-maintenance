/**
 * Responsibility: Builds PNGs that a PDF writer can decode, and
 *   decompression bombs that it must never be given, and reads where a
 *   generated PDF draws its images, for tests that pin a logo's place.
 * Layer: Test. Fixture for node-environment vitest suites.
 * Dependencies: node:zlib, jspdf (types).
 *
 * jsPDF inflates a PNG's image data when it embeds it, so these files carry
 * real compressed pixels and chunk CRCs, unlike the header-only fixtures in
 * brandImages.ts.
 */
import { crc32, deflateSync } from "node:zlib";
import type { jsPDF } from "jspdf";

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const IHDR_LENGTH = 13;
const BIT_DEPTH = 8;
const TRUECOLOR = 2;
const TRUECOLOR_ALPHA = 6;
// The largest stored logo file, as the upload check allows it.
const BOMB_FILE_BYTES = 1_048_576;
const RGB_BYTES = 3;
const GREY = 0x80;
// A chunk's length, type and CRC around its data.
const CHUNK_OVERHEAD = 12;
const MM_PER_PT = 25.4 / 72;
const A4_HEIGHT_MM = 297;

/** Where an image is drawn on a page, in millimetres from its top left. */
export interface ImageBox {
  x: number;
  top: number;
  width: number;
  height: number;
}

/**
 * A grey RGB PNG of `width` × `height` pixels that decodes.
 *
 * @param width - Pixels across.
 * @param height - Pixels down.
 * @returns The file's bytes.
 */
export function drawablePngOf(
  width: number,
  height: number,
): Uint8Array<ArrayBuffer> {
  const ihdr = Buffer.alloc(IHDR_LENGTH);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = BIT_DEPTH;
  ihdr[9] = TRUECOLOR;
  const row = width * RGB_BYTES + 1;
  const pixels = Buffer.alloc(row * height, GREY);
  // Each row starts with its filter type; 0 is none.
  for (let y = 0; y < height; y++) pixels[y * row] = 0;
  return new Uint8Array(
    Buffer.concat([
      Buffer.from(PNG_SIGNATURE),
      chunk("IHDR", ihdr),
      chunk("IDAT", deflateSync(pixels)),
      chunk("IEND", Buffer.alloc(0)),
    ]),
  );
}

/**
 * A 1 MiB RGBA PNG declaring `width` × `height`, whose image data inflates
 * to `inflated` zero bytes; a private chunk pads the file to 1 MiB.
 *
 * @param width - Pixels across, as the header claims them.
 * @param height - Pixels down, as the header claims them.
 * @param inflated - The image data's size once inflated, in bytes.
 * @param bitDepth - Bits per channel: 8 or 16.
 * @returns The file's bytes.
 */
export function pngBombOf(
  width: number,
  height: number,
  inflated: number,
  bitDepth = BIT_DEPTH,
): Uint8Array<ArrayBuffer> {
  const ihdr = Buffer.alloc(IHDR_LENGTH);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = bitDepth;
  ihdr[9] = TRUECOLOR_ALPHA;
  const head = [
    Buffer.from(PNG_SIGNATURE),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(Buffer.alloc(inflated))),
  ];
  const used = head.reduce((n, part) => n + part.length, 0);
  const padding = BOMB_FILE_BYTES - used - 2 * CHUNK_OVERHEAD;
  return new Uint8Array(
    Buffer.concat([
      ...head,
      chunk("prVt", Buffer.alloc(padding)),
      chunk("IEND", Buffer.alloc(0)),
    ]),
  );
}

/**
 * Every image a jsPDF document draws, in drawing order across its pages.
 *
 * @param pdf - The generated document, A4 portrait.
 * @returns Each image's box; none when it draws no image.
 */
export function imageBoxes(pdf: jsPDF): ImageBox[] {
  const draws = pdf
    .output()
    .matchAll(/q\n([\d.]+) 0 0 ([\d.]+) ([\d.]+) ([\d.]+) cm\n\/I\d+ Do\nQ/g);
  return [...draws].map((m) => {
    const [width, height, x, y] = m.slice(1).map((n) => Number(n) * MM_PER_PT);
    return { x, top: A4_HEIGHT_MM - y - height, width, height };
  });
}

function chunk(type: string, data: Buffer): Buffer {
  const bytes = Buffer.alloc(CHUNK_OVERHEAD + data.length);
  bytes.writeUInt32BE(data.length, 0);
  bytes.write(type, 4, "ascii");
  data.copy(bytes, 8);
  const crc = crc32(bytes.subarray(4, 8 + data.length));
  bytes.writeUInt32BE(crc, 8 + data.length);
  return bytes;
}
