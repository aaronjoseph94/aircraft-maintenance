/**
 * Responsibility: Pins which characters count as hidden: the reading-
 *   direction controls and marks, zero-width and byte-order characters, the
 *   line and paragraph separators, C0 and C1 controls, a lone CR, lone
 *   surrogates, the soft hyphen, Hangul fillers, invisible operators and tag
 *   characters; that ZWJ, ZWNJ, CGJ, the Mongolian vowel separator, the
 *   blank Braille pattern, emoji, tab and line breaks are not; and the
 *   file-name part made from record text.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/domain/hiddenCharacters.ts.
 */
import { describe, expect, it } from "vitest";
import {
  fileNamePart,
  hasHiddenCharacter,
  withoutHiddenCharacters,
} from "./hiddenCharacters";

// Escapes only: the source guard refuses raw bidi characters.
const HIDDEN = [
  "\u202A",
  "\u202E",
  "\u2066",
  "\u2069",
  "\u200E",
  "\u200F",
  "\u061C",
  "\u200B",
  "\u2060",
  "\uFEFF",
  "\u2028",
  "\u2029",
  "\u0000",
  "\u001F",
  "\u007F",
  "\u009F",
  "\uD800",
  "\uDC00",
  "a\rb",
  "\u00AD",
  "\u115F",
  "\u1160",
  "\u3164",
  "\uFFA0",
  "\u2061",
  "\u2064",
  "\u{E0000}",
  "\u{E0041}",
  "\u{E007F}",
];
const KEPT = [
  "Acme Air",
  "\u0645\u200C\u06CC",
  "\u{1F469}\u200D\u2708\uFE0F",
  "tab\there",
  "line\r\nbreak\n",
  // Mongolian and other scripts need CGJ and the vowel separator, and the
  // blank Braille pattern is Braille text; a name of them alone still shows
  // the product's name (installBranding.test.ts).
  "a\u034Fb",
  "\u1820\u180E\u1821",
  "\u2800\u2801",
];

describe("hidden characters", () => {
  it.each(HIDDEN)("finds and drops %j", (text) => {
    expect(hasHiddenCharacter(`x${text}y`)).toBe(true);
    expect(withoutHiddenCharacters(`x${text}y`)).toBe(
      text === "a\rb" ? "xaby" : "xy",
    );
  });

  it.each(KEPT)("keeps %j", (text) => {
    expect(hasHiddenCharacter(text)).toBe(false);
    expect(withoutHiddenCharacters(text)).toBe(text);
  });

  it("drops every hidden character and keeps the rest", () => {
    expect(withoutHiddenCharacters("Acme \u202Eriaper\u202C Air")).toBe(
      "Acme riaper Air",
    );
  });
});

describe("fileNamePart", () => {
  it("drops hidden characters, so an override cannot fake an extension", () => {
    expect(fileNamePart("N1\u202E23AB", "aircraft")).toBe("N123AB");
  });

  it("keeps letters, digits and hyphens, and makes the rest an underscore", () => {
    expect(fileNamePart("C-GABC/1 \\x.pdf", "aircraft")).toBe(
      "C-GABC_1__x_pdf",
    );
  });

  it("falls back when nothing printable is left", () => {
    expect(fileNamePart("\u202E\u200B", "aircraft")).toBe("aircraft");
  });
});
