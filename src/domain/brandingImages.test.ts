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
  pngOf,
  textFile,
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
    for (const format of ["VP8 ", "VP8L", "VP8X"] as const)
      expect(imageDimensions("image/webp", webpOf(format, 1280, 500))).toEqual({
        width: 1280,
        height: 500,
      });
  });

  it("reads a header's full range, past 16 bits", () => {
    expect(imageDimensions(PNG, pngOf(30_000, 70_000))).toEqual({
      width: 30_000,
      height: 70_000,
    });
    expect(imageDimensions("image/webp", webpOf("VP8X", 20_000, 3))).toEqual({
      width: 20_000,
      height: 3,
    });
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
    const brokenVp8 = new Uint8Array(webpOf("VP8 ", 10, 10));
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
      [30_000, 30_000],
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

  it("refuses a PNG with no image data: a header alone, no IDAT, or no IEND at the end", () => {
    const header = new Uint8Array(pngHeaderOnly(64, 64));
    const noIdat = new Uint8Array(pngOf(64, 64));
    noIdat.set(new TextEncoder().encode("tEXt"), 37);
    const trailing = new Uint8Array(pngOf(64, 64).byteLength + 1);
    trailing.set(new Uint8Array(pngOf(64, 64)));
    const truncated = pngOf(64, 64).slice(0, -1);
    for (const bytes of [
      header.buffer,
      noIdat.buffer,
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
          { type: PNG, bytes: pngHtmlPolyglot(30_000, 30_000) },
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
