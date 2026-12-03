/**
 * Responsibility: Pins the branding image rules: the sizes read from PNG and
 *   WebP headers, the refusals for a logo or icon set that breaks a rule, and
 *   how an image's version is made from its SHA-256.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/domain/brandingImages.ts, ./rejection,
 *   tests/fixtures/brandImages.ts.
 */
import { describe, expect, it } from "vitest";
import {
  AIRCRAFT_PHOTO_MAX_BYTES,
  AIRCRAFT_PHOTO_SIZE,
  assertBrandImages,
  assetVersionOf,
  ICON_MAX_BYTES,
  ICON_SET,
  iconSetVersion,
  imageDimensions,
  LOGO_MAX_BYTES,
  LOGO_MAX_EDGE,
  sha256Hex,
} from "./brandingImages";
import { ASSET_VERSION_PATTERN } from "./branding";
import { assertFileContents } from "./inventoryAttachments";
import { Rejection } from "./rejection";
import {
  jpegOf,
  pngHeaderOnly,
  pngHtmlPolyglot,
  pngInflatingTo,
  pngOf,
  textFile,
  vp8Data,
  vp8lData,
  vp8xData,
  webpChunksOf,
  webpFileOf,
  webpOf,
} from "../../tests/fixtures/brandImages";

const PNG = "image/png";
const LOGO_TOO_BIG = "Choose a logo of 1 MiB or less.";
const LOGO_TOO_WIDE =
  "The logo must be at most 1024 pixels on its longest side.";
const ICONS_WRONG =
  "Icons must be PNGs of 192, 512, 512 and 180 pixels square, each 256 KiB or less.";
const NOT_PNG =
  "This file's contents do not match its type. Choose a PNG file.";
const SVG = textFile('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
// The SHA-256 of the empty input, from FIPS 180-4's examples.
const EMPTY_SHA256 =
  "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

const png = (width: number, height: number, size?: number) => ({
  type: PNG,
  bytes: pngOf(width, height, size),
});
const icons = () => ICON_SET.map(({ size }) => png(size, size));

function refusal(work: () => void): string {
  try {
    work();
  } catch (error) {
    expect(error).toBeInstanceOf(Rejection);
    return (error as Rejection).message;
  }
  throw new Error("Expected a refusal.");
}

describe("imageDimensions", () => {
  it("reads PNG and WebP dimensions from their headers", () => {
    expect(imageDimensions(PNG, pngOf(640, 200))).toEqual({
      width: 640,
      height: 200,
    });
    for (const bytes of [
      webpFileOf("VP8 ", 1280, 500),
      webpFileOf("VP8L", 1280, 500),
      webpFileOf("VP8X", 1280, 500),
    ])
      expect(imageDimensions("image/webp", bytes)).toEqual({
        width: 1280,
        height: 500,
      });
  });

  it("reads a header's full range: past 16 bits for a PNG, 14 for a WebP", () => {
    expect(imageDimensions(PNG, pngOf(30_000, 70_000))).toEqual({
      width: 30_000,
      height: 70_000,
    });
    expect(
      imageDimensions("image/webp", webpFileOf("VP8 ", 16_383, 3)),
    ).toEqual({
      width: 16_383,
      height: 3,
    });
    expect(
      imageDimensions("image/webp", webpFileOf("VP8X", 16_384, 16_384)),
    ).toEqual({ width: 16_384, height: 16_384 });
  });

  // An extended file's canvas is only a claim: the image data's own size is
  // what a decoder draws, so a canvas that disagrees with it is refused.
  it("reads an extended WebP's size from its image data, matching its canvas", () => {
    const extended = (canvas: Uint8Array, image: [string, Uint8Array]) =>
      imageDimensions("image/webp", webpChunksOf([["VP8X", canvas], image]));
    expect(extended(vp8xData(1280, 500), ["VP8 ", vp8Data(1280, 500)])).toEqual(
      { width: 1280, height: 500 },
    );
    for (const image of [
      ["VP8 ", vp8Data(16_383, 16_383)],
      ["VP8L", vp8lData(16_384, 16_384)],
      ["VP8L", vp8lData(1280, 501)],
      ["VP8L", vp8lData(1280, 500, 4)],
      ["VP8 ", vp8Data(1280, 500, 9)],
    ] as [string, Uint8Array][])
      expect(extended(vp8xData(1280, 500), image)).toBeNull();
    expect(imageDimensions("image/webp", webpOf("VP8X", 1280, 500))).toBeNull();
    // Cut inside the lossless header: nothing is read past the file's end.
    const cut = webpFileOf("VP8X", 1280, 500).slice(0, 40);
    expect(imageDimensions("image/webp", cut)).toBeNull();
  });

  it("reads a JPEG's size from its frame header, past other segments", () => {
    expect(imageDimensions("image/jpeg", jpegOf(1280, 500))).toEqual({
      width: 1280,
      height: 500,
    });
  });

  // A JPEG signature followed by a WebP's extended header: read as a JPEG it
  // has no frame header, so it has no size.
  it("never reads a JPEG with another format's reader", () => {
    const crafted = new Uint8Array(30);
    crafted.set([0xff, 0xd8, 0xff]);
    crafted.set(new TextEncoder().encode("VP8X"), 12);
    crafted[24] = 9;
    crafted[27] = 9;
    expect(imageDimensions("image/jpeg", crafted.buffer)).toBeNull();
    expect(imageDimensions("application/pdf", pngOf(10, 10))).toBeNull();
  });

  it("gives null for anything else", () => {
    const truncated = pngOf(10, 10).slice(0, 20);
    const noIhdr = new Uint8Array(pngOf(10, 10));
    noIhdr.set([0x49, 0x44, 0x41, 0x54], 12);
    const brokenVp8 = new Uint8Array(webpFileOf("VP8 ", 10, 10));
    brokenVp8[23] = 0;
    for (const [type, bytes] of [
      [PNG, SVG],
      [PNG, webpOf("VP8L", 10, 10)],
      ["image/webp", pngOf(10, 10)],
      ["image/svg+xml", SVG],
      ["image/jpeg", pngOf(10, 10)],
      [PNG, truncated],
      [PNG, noIhdr.buffer],
      [PNG, pngOf(0, 10)],
      ["image/webp", brokenVp8.buffer],
    ] as const)
      expect(imageDimensions(type, bytes)).toBeNull();
  });
});

describe("assertBrandImages", () => {
  it("accepts a PNG logo up to 1 MiB and 1024 pixels on its longest side", () => {
    expect(() =>
      assertBrandImages("logo", [png(LOGO_MAX_EDGE, 40, LOGO_MAX_BYTES)]),
    ).not.toThrow();
    expect(() =>
      assertBrandImages("logo", [png(1, LOGO_MAX_EDGE)]),
    ).not.toThrow();
  });

  it("refuses an oversized logo, by its bytes", () => {
    expect(
      refusal(() =>
        assertBrandImages("logo", [png(100, 100, LOGO_MAX_BYTES + 1)]),
      ),
    ).toBe(LOGO_TOO_BIG);
  });

  it("refuses a logo over 1024 pixels, as its header claims", () => {
    for (const [width, height] of [
      [LOGO_MAX_EDGE + 1, 10],
      [10, LOGO_MAX_EDGE + 1],
      // Exactly LOGO_MAX_PIXELS: the pixel limit lets it through.
      [2 * LOGO_MAX_EDGE, 2 * LOGO_MAX_EDGE],
    ])
      expect(
        refusal(() => assertBrandImages("logo", [png(width, height)])),
      ).toBe(LOGO_TOO_WIDE);
  });

  it("refuses SVG, a web page or a WebP sent as a PNG, and any type but PNG", () => {
    for (const file of [
      { type: "image/svg+xml", bytes: SVG },
      { type: PNG, bytes: SVG },
      { type: PNG, bytes: textFile("<!doctype html><p>hi</p>") },
      { type: PNG, bytes: webpOf("VP8L", 10, 10) },
      { type: "image/webp", bytes: webpOf("VP8L", 10, 10) },
      { type: "image/jpeg", bytes: new Uint8Array([0xff, 0xd8, 0xff]).buffer },
      { type: PNG, bytes: new ArrayBuffer(0) },
    ]) {
      expect(refusal(() => assertBrandImages("logo", [file]))).toBe(NOT_PNG);
      expect(
        refusal(() => assertBrandImages("icons", [file, ...icons().slice(1)])),
      ).toBe(NOT_PNG);
    }
  });

  it("words a non-PNG as every other upload's first-bytes check does", () => {
    expect(refusal(() => assertFileContents("", SVG, [PNG]))).toBe(NOT_PNG);
  });

  it("refuses a PNG whose header cannot be read as one", () => {
    expect(
      refusal(() =>
        assertBrandImages("logo", [
          { type: PNG, bytes: pngOf(10, 10).slice(0, 12) },
        ]),
      ),
    ).toBe(NOT_PNG);
  });

  it("refuses a PNG with no image data: a header alone, no IDAT, an empty IDAT, or no IEND at the end", () => {
    const header = new Uint8Array(pngHeaderOnly(64, 64));
    const noIdat = new Uint8Array(pngOf(64, 64));
    noIdat.set(new TextEncoder().encode("tEXt"), 37);
    const trailing = new Uint8Array(pngOf(64, 64).byteLength + 1);
    trailing.set(new Uint8Array(pngOf(64, 64)));
    const truncated = pngOf(64, 64).slice(0, -1);
    // The smallest PNG fixture, its 8-byte IDAT emptied: the header, an
    // IDAT chunk of length 0 with its CRC, then the IEND chunk.
    const smallest = new Uint8Array(pngOf(64, 64, 65));
    const emptyIdat = new Uint8Array(57);
    emptyIdat.set(smallest.subarray(0, 41));
    new DataView(emptyIdat.buffer).setUint32(33, 0);
    emptyIdat.set(smallest.subarray(53), 45);
    expect(imageDimensions(PNG, emptyIdat.buffer)).not.toBeNull();
    for (const bytes of [
      header.buffer,
      noIdat.buffer,
      emptyIdat.buffer,
      trailing.buffer,
      truncated,
    ])
      expect(
        refusal(() => assertBrandImages("logo", [{ type: PNG, bytes }])),
      ).toBe(NOT_PNG);
    const icons = ICON_SET.map(({ size }) => png(size, size));
    icons[2] = { type: PNG, bytes: pngHeaderOnly(512, 512) };
    expect(refusal(() => assertBrandImages("icons", icons))).toBe(NOT_PNG);
  });

  it("refuses a PNG/HTML polyglot whose header breaks the rule", () => {
    expect(
      refusal(() =>
        assertBrandImages("logo", [
          { type: PNG, bytes: pngHtmlPolyglot(LOGO_MAX_EDGE + 1, 10) },
        ]),
      ),
    ).toBe(LOGO_TOO_WIDE);
  });

  it("refuses anything but one logo file", () => {
    for (const files of [[], [png(10, 10), png(10, 10)]])
      expect(refusal(() => assertBrandImages("logo", files))).toBe(
        "Choose one logo file.",
      );
  });

  it("accepts the four icons of 192, 512, 512 and 180 pixels square, each up to 256 KiB", () => {
    const set = ICON_SET.map(({ size }) => png(size, size, ICON_MAX_BYTES));
    expect(() => assertBrandImages("icons", set)).not.toThrow();
  });

  it("refuses icons of the wrong sizes, order or count, or over 256 KiB", () => {
    const [i192, i512, mask, apple] = icons();
    for (const set of [
      [i512, i192, mask, apple],
      [i192, i512, mask],
      [i192, i512, mask, apple, apple],
      [i192, i512, mask, png(180, 181)],
      [i192, i512, png(512, 512, ICON_MAX_BYTES + 1), apple],
    ])
      expect(refusal(() => assertBrandImages("icons", set))).toBe(ICONS_WRONG);
  });

  it("names each icon file in order, by its pixel size", () => {
    expect(ICON_SET).toEqual([
      { file: "192.png", size: 192 },
      { file: "512.png", size: 512 },
      { file: "maskable-512.png", size: 512 },
      { file: "apple-touch.png", size: 180 },
    ]);
  });
});

describe("assertBrandImages for the default aircraft photo", () => {
  const WEBP = "image/webp";
  const { width, height } = AIRCRAFT_PHOTO_SIZE;
  const NOT_PHOTO =
    "This file's contents do not match its type. Choose a WebP or PNG file.";
  const WRONG_SIZE = "The photo must be 1280 × 500 pixels.";
  const webp = (
    format: "VP8 " | "VP8L" | "VP8X",
    w: number = width,
    h: number = height,
    size?: number,
  ) => ({ type: WEBP, bytes: webpFileOf(format, w, h, size) });
  const photo = (file: { type: string; bytes: ArrayBuffer }) =>
    refusal(() => assertBrandImages("aircraftPhoto", [file]));

  it("accepts a WebP or PNG of exactly 1280×500 and 1 MiB or less", () => {
    expect(AIRCRAFT_PHOTO_SIZE).toEqual({ width: 1280, height: 500 });
    for (const file of [
      webp("VP8 "),
      webp("VP8L"),
      webp("VP8X", width, height, AIRCRAFT_PHOTO_MAX_BYTES),
      png(width, height, AIRCRAFT_PHOTO_MAX_BYTES),
    ])
      expect(assertBrandImages("aircraftPhoto", [file])).toEqual([
        { contentType: file.type, width, height },
      ]);
  });

  it("refuses 1280×501 with 'The photo must be 1280 × 500 pixels.'", () => {
    expect(photo(webp("VP8L", width, height + 1))).toBe(WRONG_SIZE);
    expect(photo(png(width - 1, height))).toBe(WRONG_SIZE);
  });

  it("refuses a photo over 1 MiB, and anything but one file", () => {
    expect(
      photo(webp("VP8 ", width, height, AIRCRAFT_PHOTO_MAX_BYTES + 2)),
    ).toBe("Choose a photo of 1 MiB or less.");
    for (const files of [[], [webp("VP8L"), webp("VP8L")]])
      expect(refusal(() => assertBrandImages("aircraftPhoto", files))).toBe(
        "Choose one photo file.",
      );
  });

  it("refuses SVG, JPEG and a file whose bytes are not its declared type", () => {
    for (const file of [
      { type: "image/svg+xml", bytes: SVG },
      { type: WEBP, bytes: SVG },
      { type: "image/jpeg", bytes: jpegOf(width, height) },
      { type: PNG, bytes: webpFileOf("VP8L", width, height) },
      { type: WEBP, bytes: pngOf(width, height) },
    ])
      expect(photo(file)).toBe(NOT_PHOTO);
  });

  // The same rule as a PNG's IDAT and IEND: a header alone promises an image
  // it does not carry, and nothing may follow the image.
  it("refuses a WebP with no image data, or with bytes past its RIFF size", () => {
    const vp8x = new Uint8Array(webpFileOf("VP8X", width, height));
    vp8x.set(new TextEncoder().encode("EXIF"), 30);
    // An extended header, then a lossless chunk that holds no data.
    const empty = webpChunksOf([
      ["VP8X", vp8xData(width, height)],
      ["VP8L", new Uint8Array(0)],
    ]);
    const trailing = new Uint8Array(66);
    trailing.set(new Uint8Array(webpFileOf("VP8 ", width, height)));
    // A whole chunk past the size the RIFF header gives.
    const outside = new Uint8Array(72);
    outside.set(new Uint8Array(webpFileOf("VP8 ", width, height)));
    outside.set(new TextEncoder().encode("JUNK"), 64);
    const overrun = new Uint8Array(webpFileOf("VP8 ", width, height));
    new DataView(overrun.buffer).setUint32(16, 0xffffffff, true);
    for (const bytes of [
      webpOf("VP8L", width, height),
      vp8x.buffer,
      empty,
      trailing.buffer,
      outside.buffer,
      webpFileOf("VP8 ", width, height).slice(0, -2),
      overrun.buffer,
    ])
      expect(photo({ type: WEBP, bytes })).toBe(NOT_PHOTO);
    expect(photo({ type: PNG, bytes: pngHeaderOnly(width, height) })).toBe(
      NOT_PHOTO,
    );
  });

  // A frame header cut short would be read on into the next chunk's bytes.
  it("refuses image data too short to hold its own frame header", () => {
    for (const image of [
      ["VP8 ", vp8Data(width, height, 9)],
      ["VP8L", vp8lData(width, height, 4)],
    ] as [string, Uint8Array][])
      expect(
        photo({
          type: WEBP,
          bytes: webpChunksOf([image, ["JUNK", new Uint8Array(24)]]),
        }),
      ).toBe(NOT_PHOTO);
  });

  // A 1-byte first frame whose pad byte and the next chunk's FourCC spell
  // 1280 × 500 where a frame header would be, before a valid frame: the
  // size must come from the first frame's own bytes, so there is none.
  it("never reads a simple WebP's size past its first image data chunk", () => {
    const bytes = new Uint8Array(
      webpChunksOf([
        ["VP8L", new Uint8Array([0x2f])],
        ["XXXX", new Uint8Array(0)],
        ["VP8L", vp8lData(width, height, 20)],
      ]),
    );
    // (1280 - 1) | (500 - 1) << 14, little-endian, from byte 21.
    bytes.set([0xff, 0xc4, 0x7c, 0x00], 21);
    expect(imageDimensions(WEBP, bytes.buffer)).toBeNull();
    expect(photo({ type: WEBP, bytes: bytes.buffer })).toBe(NOT_PHOTO);
  });

  it("refuses an extended WebP whose canvas is not its image data's size", () => {
    for (const image of [
      ["VP8 ", vp8Data(16_383, 16_383, 20)],
      ["VP8L", vp8lData(width, height + 1, 20)],
    ] as [string, Uint8Array][])
      expect(
        photo({
          type: WEBP,
          bytes: webpChunksOf([["VP8X", vp8xData(width, height)], image]),
        }),
      ).toBe(NOT_PHOTO);
  });

  // An animation's frames live in ANMF chunks; a file that also carries a
  // top-level frame is still an animation, whichever way it says so.
  it("refuses an animated WebP, flagged or by its ANIM and ANMF chunks", () => {
    const frame: [string, Uint8Array] = ["VP8L", vp8lData(width, height, 20)];
    const anim: [string, Uint8Array] = ["ANIM", new Uint8Array(6)];
    const anmf: [string, Uint8Array] = ["ANMF", new Uint8Array(24)];
    const ANIMATED = 0x02;
    for (const chunks of [
      [["VP8X", vp8xData(width, height, ANIMATED)], anim, anmf],
      [["VP8X", vp8xData(width, height, ANIMATED)], anim, anmf, frame],
      [["VP8X", vp8xData(width, height, ANIMATED)], frame],
      [["VP8X", vp8xData(width, height)], anim, frame],
      [["VP8X", vp8xData(width, height)], frame, anmf],
    ] as [string, Uint8Array][][])
      expect(photo({ type: WEBP, bytes: webpChunksOf(chunks) })).toBe(
        NOT_PHOTO,
      );
    expect(
      assertBrandImages("aircraftPhoto", [
        {
          type: WEBP,
          bytes: webpChunksOf([["VP8X", vp8xData(width, height, 0x10)], frame]),
        },
      ]),
    ).toEqual([{ contentType: WEBP, width, height }]);
  });

  it("skips a chunk's pad byte when its size is odd", () => {
    const bytes = new Uint8Array(webpFileOf("VP8X", width, height, 64));
    const view = new DataView(bytes.buffer);
    view.setUint32(34, view.getUint32(34, true) - 1, true);
    expect(() =>
      assertBrandImages("aircraftPhoto", [{ type: WEBP, bytes: bytes.buffer }]),
    ).not.toThrow();
  });
});

// What decodes a stored image in full first reads how many pixels it
// declares, and a PNG's image data inflates to any size its header names:
// the rules bound both, so a small file cannot stand for gigabytes.
describe("assertBrandImages against decompression bombs", () => {
  const TOO_LARGE = "This image is too large to open safely.";
  const WEBP = "image/webp";
  const NOT_PHOTO =
    "This file's contents do not match its type. Choose a WebP or PNG file.";
  const { width, height } = AIRCRAFT_PHOTO_SIZE;
  // An 8-bit RGBA image needs a filter byte and 4 bytes a pixel, per row.
  const rgbaBytes = (w: number, h: number) => h * (1 + 4 * w);

  it("refuses a 1 MiB file declaring more pixels than its kind may have", () => {
    const huge = (size: number) => ({
      type: PNG,
      bytes: pngOf(30_000, 30_000, size),
    });
    expect(
      refusal(() => assertBrandImages("logo", [huge(LOGO_MAX_BYTES)])),
    ).toBe(
      `${TOO_LARGE} Choose a logo of at most 1024 pixels on its longest side.`,
    );
    const icons = ICON_SET.map(({ size }) => png(size, size));
    icons[1] = huge(ICON_MAX_BYTES);
    expect(refusal(() => assertBrandImages("icons", icons))).toBe(
      `${TOO_LARGE} Choose icons of 192, 512, 512 and 180 pixels square.`,
    );
    for (const file of [
      huge(AIRCRAFT_PHOTO_MAX_BYTES),
      {
        type: WEBP,
        bytes: webpFileOf("VP8L", 16_384, 16_384, AIRCRAFT_PHOTO_MAX_BYTES),
      },
    ])
      expect(refusal(() => assertBrandImages("aircraftPhoto", [file]))).toBe(
        `${TOO_LARGE} Choose a photo of 1280 × 500 pixels.`,
      );
  });

  it("refuses a PNG whose image data inflates past what its declared size needs", () => {
    const bomb = (w: number, h: number, inflated = rgbaBytes(w, h) + 1) => ({
      type: PNG,
      bytes: pngInflatingTo(w, h, inflated),
    });
    expect(refusal(() => assertBrandImages("logo", [bomb(300, 100)]))).toBe(
      NOT_PNG,
    );
    expect(
      refusal(() =>
        assertBrandImages("logo", [bomb(1024, 1024, 16 * 1_048_576)]),
      ),
    ).toBe(NOT_PNG);
    const icons = ICON_SET.map(({ size }) => png(size, size));
    icons[0] = bomb(192, 192);
    expect(refusal(() => assertBrandImages("icons", icons))).toBe(NOT_PNG);
    expect(
      refusal(() => assertBrandImages("aircraftPhoto", [bomb(width, height)])),
    ).toBe(NOT_PHOTO);
  });

  it("accepts image data that inflates to exactly what its size needs", () => {
    const exact = (w: number, h: number) => ({
      type: PNG,
      bytes: pngInflatingTo(w, h, rgbaBytes(w, h)),
    });
    expect(assertBrandImages("logo", [exact(300, 100)])).toHaveLength(1);
    expect(
      assertBrandImages(
        "icons",
        ICON_SET.map(({ size }) => exact(size, size)),
      ),
    ).toHaveLength(ICON_SET.length);
    expect(assertBrandImages("aircraftPhoto", [exact(width, height)])).toEqual([
      { contentType: PNG, width, height },
    ]);
  });
});

describe("assertBrandImages' result", () => {
  it("gives each checked file's type and size, in order", () => {
    expect(assertBrandImages("logo", [png(300, 100)])).toEqual([
      { contentType: PNG, width: 300, height: 100 },
    ]);
    expect(assertBrandImages("icons", icons())).toEqual(
      ICON_SET.map(({ size }) => ({
        contentType: PNG,
        width: size,
        height: size,
      })),
    );
  });
});

describe("versions", () => {
  it("hashes bytes as lower-case hex SHA-256", async () => {
    expect(await sha256Hex(new ArrayBuffer(0))).toBe(EMPTY_SHA256);
  });

  it("names an image by the first 16 hex digits of its SHA-256", () => {
    const version = assetVersionOf(EMPTY_SHA256);
    expect(version).toBe("e3b0c44298fc1c14");
    expect(version).toMatch(ASSET_VERSION_PATTERN);
    expect(() => assetVersionOf("E3B0")).toThrow(RangeError);
  });

  it("names an icon set by the SHA-256 of its four SHA-256s in upload order", async () => {
    const shas = ["a", "b", "c", "d"].map((c) => c.repeat(64));
    const joined = new TextEncoder().encode(shas.join(""));
    const expected = (await sha256Hex(joined.buffer)).slice(0, 16);
    expect(await iconSetVersion(shas)).toBe(expected);
    expect(await iconSetVersion([...shas].reverse())).not.toBe(expected);
  });
});
