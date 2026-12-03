/**
 * Responsibility: Pins how the browser prepares branding images: the logo
 *   fitted to 1024 px as a PNG, the four icons at their sizes with the
 *   maskable one inside its safe zone, SVG refused, and the logo bytes a PDF
 *   gets, or none: never a decompression bomb, never after a stalled read.
 * Layer: Test. Vitest suite under Node; @napi-rs/canvas stands in for the
 *   browser's canvas and image decoder.
 * Dependencies: @napi-rs/canvas, fflate (counted), src/data/brandingImages.ts,
 *   src/domain/brandingImages.ts, tests/fixtures (brandImages, pdfImages).
 *
 * @vitest-environment node
 */
import { createCanvas, loadImage, type Image } from "@napi-rs/canvas";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  brandImageForPdf,
  prepareAircraftPhoto,
  prepareIcons,
  prepareLogo,
} from "./brandingImages";
import {
  AIRCRAFT_PHOTO_SIZE,
  assertBrandImages,
  ICON_SET,
  imageDimensions,
} from "../domain/brandingImages";
import { pngOf } from "../../tests/fixtures/brandImages";
import {
  drawablePngOf,
  interlacedPngOf,
  pngBombOf,
} from "../../tests/fixtures/pdfImages";

// Counts the compressed bytes the logo check feeds its inflater, to pin that
// it stops early. Chromium's DecompressionStream inflated each write in full,
// so only a bounded feed keeps a bomb from allocating a gigabyte there.
const fed = vi.hoisted(() => ({ bytes: 0 }));
vi.mock("fflate", async (importOriginal) => {
  const fflate = await importOriginal<typeof import("fflate")>();
  class CountedUnzlib extends fflate.Unzlib {
    push(chunk: Uint8Array, final?: boolean) {
      fed.bytes += chunk.length;
      super.push(chunk, final);
    }
  }
  return { ...fflate, Unzlib: CountedUnzlib };
});

const MIB = 1_048_576;

const RED = "#ff0000";
const ACCENT = "#7c3aed";
const MASKABLE = 2;

beforeEach(() => {
  fed.bytes = 0;
  vi.stubGlobal("createImageBitmap", async (blob: Blob) => {
    const image = await loadImage(Buffer.from(await blob.arrayBuffer()));
    return Object.assign(image, { close: () => undefined });
  });
  vi.stubGlobal("document", {
    createElement: () => createCanvas(1, 1),
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function solidPng(width: number, height: number): Promise<File> {
  const canvas = createCanvas(width, height);
  const context = canvas.getContext("2d");
  context.fillStyle = RED;
  context.fillRect(0, 0, width, height);
  return new File(
    [new Uint8Array(canvas.toBuffer("image/png"))],
    "source.png",
    {
      type: "image/png",
    },
  );
}

async function decoded(file: File): Promise<Image> {
  return loadImage(Buffer.from(await file.arrayBuffer()));
}

// The pixel at (x, y) as "#rrggbb".
async function pixel(file: File, x: number, y: number): Promise<string> {
  const image = await decoded(file);
  const canvas = createCanvas(image.width, image.height);
  const context = canvas.getContext("2d");
  context.drawImage(image, 0, 0);
  const [r, g, b] = context.getImageData(x, y, 1, 1).data;
  return "#" + [r, g, b].map((c) => c.toString(16).padStart(2, "0")).join("");
}

it("fits a 3000×1000 logo into 1024×341, as a PNG", async () => {
  const logo = await prepareLogo(await solidPng(3000, 1000));
  expect(logo.type).toBe("image/png");
  expect(imageDimensions("image/png", await logo.arrayBuffer())).toEqual({
    width: 1024,
    height: 341,
  });
});

it("keeps a small logo at its size, re-encoded as a PNG", async () => {
  const jpeg = new File(
    [new Uint8Array(createCanvas(200, 80).toBuffer("image/jpeg"))],
    "logo.jpg",
    { type: "image/jpeg" },
  );
  const logo = await prepareLogo(jpeg);
  expect(logo.type).toBe("image/png");
  expect(imageDimensions("image/png", await logo.arrayBuffer())).toEqual({
    width: 200,
    height: 80,
  });
});

it("makes four icons of 192, 512, 512 and 180 px, in the set's order", async () => {
  const icons = await prepareIcons(await solidPng(300, 200), "white", ACCENT);
  expect(icons.map((icon) => icon.name)).toEqual(
    ICON_SET.map(({ file }) => file),
  );
  const sizes = await Promise.all(
    icons.map(async (icon) =>
      imageDimensions(icon.type, await icon.arrayBuffer()),
    ),
  );
  expect(sizes).toEqual(
    ICON_SET.map(({ size }) => ({ width: size, height: size })),
  );
});

it("keeps the maskable source inside the central 80%", async () => {
  for (const mode of ["white", "accent", "square"] as const) {
    const maskable = (
      await prepareIcons(await solidPng(400, 400), mode, ACCENT)
    )[MASKABLE];
    // 10% of 512 is 51.2 px: the margin stays background, the box is source.
    expect(await pixel(maskable, 45, 256)).not.toBe(RED);
    expect(await pixel(maskable, 256, 45)).not.toBe(RED);
    expect(await pixel(maskable, 58, 256)).toBe(RED);
    expect(await pixel(maskable, 256, 256)).toBe(RED);
  }
});

it("paints the background white, in the accent, or fills the square with the source", async () => {
  const source = await solidPng(400, 200);
  const [white] = await prepareIcons(source, "white", ACCENT);
  const [accent] = await prepareIcons(source, "accent", ACCENT);
  const [square] = await prepareIcons(source, "square", ACCENT);
  expect(await pixel(white, 2, 2)).toBe("#ffffff");
  expect(await pixel(accent, 2, 2)).toBe(ACCENT);
  expect(await pixel(square, 2, 2)).toBe(RED);
});

// The pixel at (x, y) as [red, green, blue, alpha].
async function rgba(file: File, x: number, y: number): Promise<number[]> {
  const image = await decoded(file);
  const canvas = createCanvas(image.width, image.height);
  canvas.getContext("2d").drawImage(image, 0, 0);
  return [...canvas.getContext("2d").getImageData(x, y, 1, 1).data];
}

it("makes a 1280×500 WebP of the whole photo on a transparent ground", async () => {
  const photo = await prepareAircraftPhoto(await solidPng(1000, 1000));
  const bytes = await photo.arrayBuffer();
  expect(photo.type).toBe("image/webp");
  expect(photo.name).toBe("aircraft.webp");
  expect(imageDimensions(photo.type, bytes)).toEqual(AIRCRAFT_PHOTO_SIZE);
  expect(
    assertBrandImages("aircraftPhoto", [{ type: photo.type, bytes }]),
  ).toHaveLength(1);
  // A square photo fits the height: 500 px across the middle, clear beside.
  expect((await rgba(photo, 20, 250))[3]).toBe(0);
  expect((await rgba(photo, 1260, 250))[3]).toBe(0);
  const [red, green, , alpha] = await rgba(photo, 640, 250);
  expect(red).toBeGreaterThan(200);
  expect(green).toBeLessThan(50);
  expect(alpha).toBe(255);
});

// Safari's canvas makes a PNG when asked for WebP.
it("keeps the PNG a browser makes when it cannot make WebP", async () => {
  vi.stubGlobal("document", {
    createElement: () => {
      const canvas = createCanvas(1, 1);
      const toBlob = canvas.toBlob.bind(canvas);
      return Object.assign(canvas, {
        toBlob: (done: (blob: Blob | null) => void) =>
          toBlob(done, "image/png"),
      });
    },
  });
  const photo = await prepareAircraftPhoto(await solidPng(300, 100));
  expect(photo.type).toBe("image/png");
  expect(photo.name).toBe("aircraft.png");
  expect(imageDimensions(photo.type, await photo.arrayBuffer())).toEqual(
    AIRCRAFT_PHOTO_SIZE,
  );
});

it("refuses an SVG file, for the logo and the icons", async () => {
  const svg = new File(["<svg xmlns='http://www.w3.org/2000/svg'/>"], "x.svg", {
    type: "image/svg+xml",
  });
  const refusal = "Choose a PNG, JPEG or WebP image.";
  await expect(prepareLogo(svg)).rejects.toThrow(refusal);
  await expect(prepareIcons(svg, "white", ACCENT)).rejects.toThrow(refusal);
  await expect(prepareAircraftPhoto(svg)).rejects.toThrow(refusal);
});

it("says so when the browser cannot read the image", async () => {
  const broken = new File([new Uint8Array([1, 2, 3])], "x.png", {
    type: "image/png",
  });
  await expect(prepareLogo(broken)).rejects.toThrow(
    "Unable to read this image. Choose a PNG, JPEG or WebP image.",
  );
});

it("gives a PDF the logo's bytes and size from a PNG answer", async () => {
  const bytes = drawablePngOf(300, 100);
  vi.stubGlobal("fetch", async () => new Response(bytes));
  expect(await brandImageForPdf("/brand/logo?v=0123456789abcdef")).toEqual({
    data: new Uint8Array(bytes),
    width: 300,
    height: 100,
  });
});

it("brandImageForPdf gives null for a 404, a non-PNG answer or no network", async () => {
  vi.stubGlobal(
    "fetch",
    async () => new Response(pngOf(10, 10), { status: 404 }),
  );
  expect(await brandImageForPdf("/brand/logo")).toBeNull();
  vi.stubGlobal("fetch", async () => new Response("<html></html>"));
  expect(await brandImageForPdf("/brand/logo")).toBeNull();
  vi.stubGlobal("fetch", async () => {
    throw new TypeError("Failed to fetch");
  });
  expect(await brandImageForPdf("/brand/logo")).toBeNull();
});

// The pinned CSP's connect-src has no data:, so fetching the demo's logo
// fails in the production build; the bytes are in the address itself.
it("reads the demo's data URL logo without fetching it", async () => {
  const bytes = drawablePngOf(300, 100);
  const fetched = vi.fn();
  vi.stubGlobal("fetch", fetched);
  const src = `data:image/png;base64,${Buffer.from(bytes).toString("base64")}`;
  expect(await brandImageForPdf(src)).toEqual({
    data: new Uint8Array(bytes),
    width: 300,
    height: 100,
  });
  expect(await brandImageForPdf("data:image/png;base64,%%%")).toBeNull();
  expect(await brandImageForPdf("data:text/plain,hello")).toBeNull();
  expect(fetched).not.toHaveBeenCalled();
});

// The upload check reads only the header and the file's size, so a stored
// 1 MiB logo can still inflate to a gigabyte inside the PDF writer.
it("gives no logo for a 1 MiB PNG declaring more pixels than a logo has", async () => {
  const bomb = pngBombOf(20_000, 20_000, 16 * MIB);
  expect(bomb.length).toBe(MIB);
  vi.stubGlobal("fetch", async () => new Response(bomb));
  expect(await brandImageForPdf("/brand/logo")).toBeNull();
});

it("gives no logo when the image data inflates past what its size needs", async () => {
  const bomb = pngBombOf(1024, 1024, 64 * MIB, 16);
  vi.stubGlobal("fetch", async () => new Response(bomb));
  expect(await brandImageForPdf("/brand/logo")).toBeNull();
});

it("stops inflating a bomb once it passes what the declared size needs", async () => {
  const bomb = pngBombOf(1024, 1024, 64 * MIB);
  vi.stubGlobal("fetch", async () => new Response(bomb));
  expect(await brandImageForPdf("/brand/logo")).toBeNull();
  // 4 MiB of zeros needs about 4 KiB of deflate; the bomb holds about 64.
  expect(fed.bytes).toBeGreaterThan(0);
  expect(fed.bytes).toBeLessThan(EARLY_STOP_BYTES);
});

// Adam7 adds a filter byte per row of each pass, which outgrew a guessed
// allowance for these; the size needed is now exact.
it("gives a PDF tiny interlaced grey and palette logos of 1, 2 and 4 bits", async () => {
  for (const kind of ["grey", "palette"] as const)
    for (const depth of [1, 2, 4] as const)
      for (const [width, height] of [
        [8, 1],
        [5, 5],
        [7, 9],
        [16, 3],
      ]) {
        const png = interlacedPngOf(width, height, depth, kind);
        vi.stubGlobal("fetch", async () => new Response(png));
        const logo = await brandImageForPdf("/brand/logo");
        expect(logo, `${kind} ${depth}-bit ${width}x${height}`).not.toBeNull();
        // Skia decodes it, so the fixture is a valid PNG.
        const decoded = await loadImage(Buffer.from(png));
        expect([decoded.width, decoded.height]).toEqual([width, height]);
      }
});

it("gives a PDF the largest logo the browser prepares", async () => {
  vi.stubGlobal("fetch", async () => new Response(drawablePngOf(1024, 1024)));
  expect(await brandImageForPdf("/brand/logo")).toMatchObject({
    width: 1024,
    height: 1024,
  });
});

it("gives up on a logo read that stalls, so the PDF prints without it", async () => {
  vi.useFakeTimers();
  vi.stubGlobal(
    "fetch",
    (_: string, init?: RequestInit) =>
      new Promise((_resolve, reject) =>
        init?.signal?.addEventListener("abort", () =>
          reject(new DOMException("Aborted", "AbortError")),
        ),
      ),
  );
  const logo = brandImageForPdf("/brand/logo");
  await vi.advanceTimersByTimeAsync(LOGO_READ_TIMEOUT_MS);
  const waiting = Promise.resolve("still waiting");
  expect(await Promise.race([logo, waiting])).toBeNull();
});

const EARLY_STOP_BYTES = 16 * 1024;
// A print waits this long for the logo before going on without it.
const LOGO_READ_TIMEOUT_MS = 5_000;
