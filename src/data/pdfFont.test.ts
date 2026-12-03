/**
 * Responsibility: Pins how the PDF font loads, and the message a failed load
 *   gives whether the server or the network failed.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/data/pdfFont.ts, tests/fixtures/pdfText.ts (the font).
 */
// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
import { loadDejaVuFont } from "./pdfFont";
import { dejaVuFont, serveDejaVuFont } from "../../tests/fixtures/pdfText";

const FONT_ERROR = "Unable to load the PDF font. Reconnect and try again.";

afterEach(() => {
  vi.unstubAllGlobals();
});

it("encodes the bundled font for jsPDF", async () => {
  serveDejaVuFont();
  expect(await loadDejaVuFont()).toEqual(dejaVuFont());
});

it("says to reconnect when the server refuses the font", async () => {
  vi.stubGlobal("fetch", async () => new Response(null, { status: 503 }));
  await expect(loadDejaVuFont()).rejects.toThrow(FONT_ERROR);
});

it("says to reconnect, not fetch's own words, when the network fails", async () => {
  vi.stubGlobal("fetch", async () => {
    throw new TypeError("Failed to fetch");
  });
  await expect(loadDejaVuFont()).rejects.toThrow(FONT_ERROR);
});
