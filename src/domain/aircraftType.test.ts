/**
 * Responsibility: Pins the short aircraft type label.
 * Layer: Test. Vitest unit tests for src/domain/aircraftType.ts.
 * Dependencies: vitest, src/domain/aircraftType.ts.
 */
import { describe, expect, it } from "vitest";
import { aircraftType, shortMake } from "./aircraftType";

describe("shortMake", () => {
  it.each([
    ["Cessna Aircraft Company", "Cessna"],
    ["Robinson Helicopter Company", "Robinson"],
    ["Piper Aircraft, Inc.", "Piper"],
    ["CESSNA AIRCRAFT CO", "CESSNA"],
    ["Textron Aviation Inc", "Textron"],
    ["Cirrus Design Corp", "Cirrus Design"],
  ])("drops the trailing corporate words of %s", (make, short) => {
    expect(shortMake(make)).toBe(short);
  });

  it("keeps words that only appear before the maker's name ends", () => {
    expect(shortMake("Bell Helicopter Textron")).toBe(
      "Bell Helicopter Textron",
    );
    expect(shortMake("de Havilland Aircraft of Canada")).toBe(
      "de Havilland Aircraft of Canada",
    );
  });

  it("keeps the name when every word is corporate", () => {
    expect(shortMake("Aircraft Company")).toBe("Aircraft");
  });
});

describe("aircraftType", () => {
  it("joins the short maker and the model", () => {
    expect(
      aircraftType({ make: "Cessna Aircraft Company", model: "182Q" }),
    ).toBe("Cessna 182Q");
  });

  it("shows the model alone when no maker is recorded", () => {
    expect(aircraftType({ make: "", model: "R66" })).toBe("R66");
  });
});
