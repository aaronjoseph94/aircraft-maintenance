/**
 * Responsibility: Pins how a Flight Program's address and contact split
 *   into display lines.
 * Layer: Test. Vitest; pure inputs.
 * Dependencies: vitest, src/domain/programContact.ts, src/domain/fleet.ts.
 */
import { describe, expect, it } from "vitest";
import type { Program } from "./fleet";
import { programContactLines, programPostalLines } from "./programContact";

const LEGACY =
  "Riverside Farm Institute Farm 85A Chikankata, Kafue Southern Province " +
  "Zambia Contact: Beaver Eller Email: clinic@example.org Phone: +260 97 000";

function program(extra: Partial<Program> = {}): Program {
  return {
    uuid: "p",
    version: 1,
    name: "Riverside",
    address: "",
    email: "",
    contactName: "",
    website: "",
    ...extra,
  };
}

describe("programPostalLines", () => {
  it("splits a one-line legacy address and drops the typed contact", () => {
    expect(programPostalLines(program({ address: LEGACY }))).toEqual([
      "Riverside Farm Institute Farm 85A Chikankata",
      "Kafue Southern Province Zambia",
    ]);
  });

  it("keeps the line breaks of a multi-line legacy address", () => {
    const address = "Hangar 4\nLafayette\nUnited States";
    expect(programPostalLines(program({ address }))).toEqual([
      "Hangar 4",
      "Lafayette",
      "United States",
    ]);
  });

  it("prefers the structured address, city line joined", () => {
    const lines = programPostalLines(
      program({
        address: LEGACY,
        addressDetails: {
          organization: "Example Mission Aviation",
          street: "100 Example Way",
          street2: "",
          city: "Lafayette",
          region: "LA",
          postalCode: "70501",
          country: "United States",
          contactName: "",
          email: "",
          phone: "",
          confirmed: true,
        },
      }),
    );
    expect(lines).toEqual([
      "Example Mission Aviation",
      "100 Example Way",
      "Lafayette, LA, 70501",
      "United States",
    ]);
  });

  it("is empty when no address is recorded", () => {
    expect(programPostalLines(program())).toEqual([]);
  });
});

describe("programContactLines", () => {
  it("reads name, email and phone typed into a legacy address", () => {
    expect(programContactLines(program({ address: LEGACY }))).toEqual([
      "Beaver Eller",
      "clinic@example.org",
      "+260 97 000",
    ]);
  });

  it("prefers the program's own name and email, matching labels in any case", () => {
    const lines = programContactLines(
      program({
        address: "Farm 85A CONTACT: Old Name email: old@example.org",
        contactName: "New Name",
        email: "new@example.org",
      }),
    );
    expect(lines).toEqual(["New Name", "new@example.org"]);
  });
});
