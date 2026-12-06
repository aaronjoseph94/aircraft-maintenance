/**
 * Responsibility: Pins which built-in picture each aircraft type gets.
 * Layer: Test. Vitest unit tests for src/domain/aircraftArt.ts.
 * Dependencies: vitest, src/domain/aircraftArt.ts.
 */
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  AIRCRAFT_PICTURE_BOX,
  builtInArtFor,
  GENERIC_AIRCRAFT_ART,
  TYPE_ART,
  type AircraftArtType,
} from "./aircraftArt";

const CESSNA_182 = "/branding/aircraft-cessna-182.webp";
const CESSNA_206 = "/branding/aircraft-cessna-206.webp";
const CESSNA_185 = "/branding/aircraft-cessna-185.webp";
const CESSNA_441 = "/branding/aircraft-cessna-441.webp";
const ROBINSON = "/branding/aircraft-robinson.webp";
// An extended WebP header ("VP8X") holds the canvas width and height less
// one, as 24-bit little-endian numbers at these byte offsets.
const VP8X_TAG = { at: 12, text: "VP8X" };
const VP8X_WIDTH_AT = 24;
const VP8X_HEIGHT_AT = 27;

function srcFor(make: string, model: string, helicopter?: boolean) {
  return builtInArtFor({ make, model, helicopter }).src;
}

describe("builtInArtFor", () => {
  it.each([
    ["Cessna", "182"],
    ["Cessna", "182 Skylane"],
    ["Cessna", "182E"],
    ["Cessna", "182Q"],
    ["Cessna", "182T"],
    ["Cessna", "182-Q"],
    ["Cessna", "182p"],
    ["Cessna", " 182T "],
    ["Cessna", "T182T"],
    ["Cessna", "TR182"],
    ["Cessna", "R182"],
    ["CESSNA AIRCRAFT CO", "182P"],
    ["Cessna Aircraft Company", "182S"],
    ["Textron Aviation Inc", "182T"],
  ])("gives a %s %s the Cessna 182 picture", (make, model) => {
    expect(srcFor(make, model)).toBe(CESSNA_182);
  });

  it.each([
    ["Cessna", "1820"],
    ["Cessna", "172S"],
    ["Cessna", "208 Caravan"],
    ["Cessna", "A182"],
    ["Cessna", "Skylane 182"],
    ["Cessna", ""],
    ["Piper", "182"],
    ["", "182"],
  ])("gives a %s %s the stock picture", (make, model) => {
    expect(srcFor(make, model)).toBe(GENERIC_AIRCRAFT_ART.src);
  });

  it.each([
    ["Cessna", "206"],
    ["Cessna", "206 Stationair"],
    ["Cessna", "206H"],
    ["Cessna", "U206"],
    ["Cessna", "U206F"],
    ["Cessna", "u206g"],
    ["Cessna", "P206"],
    ["Cessna", "P206E"],
    ["Cessna", "TU206"],
    ["Cessna", "TU206G"],
    ["Cessna", "TP206"],
    ["Cessna", "T206"],
    ["Cessna", "T206H"],
    ["Cessna", " 206H "],
    ["CESSNA AIRCRAFT CO", "U206G"],
    ["Textron Aviation Inc", "T206H"],
  ])("gives a %s %s the Cessna 206 picture", (make, model) => {
    expect(srcFor(make, model)).toBe(CESSNA_206);
  });

  it.each([
    ["Cessna", "2060"],
    ["Cessna", "207"],
    ["Cessna", "T207A"],
    ["Cessna", "208 Caravan"],
    ["Cessna", "208B"],
    ["Cessna", "210"],
    ["Cessna", "T210N"],
    ["Cessna", "A206"],
    ["Cessna", "Stationair 206"],
    ["Piper", "206"],
    ["Bell", "206"],
  ])("does not give a %s %s the Cessna 206 picture", (make, model) => {
    expect(srcFor(make, model)).toBe(GENERIC_AIRCRAFT_ART.src);
  });

  it("never gives a helicopter the Cessna 206 picture", () => {
    expect(srcFor("Cessna", "206H", true)).toBe(GENERIC_AIRCRAFT_ART.src);
  });

  it.each([
    ["Cessna", "185"],
    ["Cessna", "185A"],
    ["Cessna", "185B"],
    ["Cessna", "185C"],
    ["Cessna", "185D"],
    ["Cessna", "185E"],
    ["Cessna", "A185E"],
    ["Cessna", "A185F"],
    ["Cessna", "a185f"],
    ["Cessna", "185 Skywagon"],
    ["Cessna", "A185F Skywagon"],
    ["CESSNA AIRCRAFT CO", "A185F"],
    ["Textron Aviation Inc", "185"],
  ])("gives a %s %s the Cessna 185 picture", (make, model) => {
    expect(srcFor(make, model)).toBe(CESSNA_185);
  });

  it.each([
    ["Cessna", "441"],
    ["Cessna", "441 Conquest"],
    ["Cessna", "441 Conquest II"],
    ["CESSNA AIRCRAFT CO", "441"],
    ["Textron Aviation Inc", "441 Conquest II"],
  ])("gives a %s %s the Cessna 441 picture", (make, model) => {
    expect(srcFor(make, model)).toBe(CESSNA_441);
  });

  it.each([
    ["Cessna", "180"],
    ["Cessna", "180K"],
    ["Cessna", "1850"],
    ["Cessna", "A1850"],
    ["Cessna", "188"],
    ["Cessna", "A188B"],
    ["Cessna", "4410"],
    ["Cessna", "414"],
    ["Cessna", "421C"],
    ["Cessna", "425 Conquest I"],
    ["Cessna", "Conquest 441"],
    ["Piper", "185"],
    ["Piper", "441"],
  ])("does not give a %s %s the 185 or 441 picture", (make, model) => {
    expect(srcFor(make, model)).toBe(GENERIC_AIRCRAFT_ART.src);
  });

  it("never gives a helicopter the 185 or 441 picture", () => {
    expect(srcFor("Cessna", "A185F", true)).toBe(GENERIC_AIRCRAFT_ART.src);
    expect(srcFor("Cessna", "441", true)).toBe(GENERIC_AIRCRAFT_ART.src);
  });

  it.each([
    ["Robinson", "R22 Beta II"],
    ["Robinson", "R44"],
    ["Robinson", "R66"],
    ["ROBINSON HELICOPTER CO", "R44 II"],
    ["Robinson Helicopter Company", "R66"],
    ["robinson", ""],
  ])("gives a %s %s the Robinson picture", (make, model) => {
    expect(srcFor(make, model, true)).toBe(ROBINSON);
    expect(srcFor(make, model)).toBe(ROBINSON);
  });

  it.each([
    ["Bell", "206B", true],
    ["Bell Helicopter Textron", "407", true],
    ["Cessna", "R44", false],
    ["Cessna", "182T", true],
    ["Robinsons Aviation", "R44", false],
  ])("gives a %s %s the stock picture", (make, model, helicopter) => {
    expect(srcFor(make, model, helicopter)).toBe(GENERIC_AIRCRAFT_ART.src);
  });

  it("never gives a helicopter the Cessna 182 picture", () => {
    expect(srcFor("Cessna", "182T", true)).toBe(GENERIC_AIRCRAFT_ART.src);
  });

  it("gives the stock picture when no aircraft is named", () => {
    expect(builtInArtFor()).toBe(GENERIC_AIRCRAFT_ART);
  });
});

describe("TYPE_ART", () => {
  it("names each picture once and ships its file", () => {
    const ids = TYPE_ART.map((art) => art.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const art of [GENERIC_AIRCRAFT_ART, ...TYPE_ART])
      expect(existsSync(`public${art.src}`), art.src).toBe(true);
  });

  it("draws every picture in the shared 640 x 250 box", () => {
    for (const art of [GENERIC_AIRCRAFT_ART, ...TYPE_ART])
      expect(webpSize(`public${art.src}`), art.src).toEqual(
        AIRCRAFT_PICTURE_BOX,
      );
  });

  it.each<AircraftArtType>([
    { make: "Cessna", model: "182T" },
    { make: "Cessna", model: "U206G" },
    { make: "Cessna", model: "A185F" },
    { make: "Cessna", model: "441 Conquest II" },
    { make: "Robinson", model: "R44", helicopter: true },
  ])("has exactly one picture for a $make $model", (sample) => {
    expect(TYPE_ART.filter((art) => art.matches(sample))).toHaveLength(1);
  });
});

function webpSize(path: string) {
  const bytes = readFileSync(path);
  const tag = bytes.toString("ascii", VP8X_TAG.at, VP8X_TAG.at + 4);
  if (tag !== VP8X_TAG.text) throw Error(`${path} has no VP8X header`);
  return {
    width: bytes.readUIntLE(VP8X_WIDTH_AT, 3) + 1,
    height: bytes.readUIntLE(VP8X_HEIGHT_AT, 3) + 1,
  };
}
