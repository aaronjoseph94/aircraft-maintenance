/**
 * Responsibility: Pins the organization record's rules: its field limits,
 *   the identity every role reads and its reader, the done rule, the change
 *   list, the administrators' read of a stored version, and the identity
 *   line and postal lines every view prints, and the identity exports
 *   name.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/domain/organization.ts, ./settingVersions (type).
 */
import { describe, expect, it } from "vitest";
import {
  exportIdentity,
  organizationAddressLines,
  organizationChange,
  organizationDone,
  organizationIdentity,
  organizationLine,
  organizationOf,
  organizationRecordOf,
  organizationInputSchema,
  organizationSchema,
  type Organization,
} from "./organization";
import type { SettingVersion } from "./settingVersions";

const ORG: Organization = organizationSchema.parse({
  name: "Skyline Aviation",
  shortName: "Skyline",
  website: "https://skyline.example",
  certificateNumber: "SKY123",
  address: {
    organization: "Skyline Aviation",
    street: "1 Hangar Way",
    city: "Wichita",
    region: "KS",
    postalCode: "67209",
    country: "US",
    contactName: "Pat Doe",
    email: "pat@skyline.example",
    phone: "316 555 0100",
  },
});

function row(version: number, payload: string): SettingVersion {
  return { version, savedAt: 1_000, savedBy: "user-1", payload };
}

describe("organizationSchema", () => {
  it("names an organization by the appName rule", () => {
    expect(organizationSchema.parse({ ...ORG, name: "  Skyline  " }).name).toBe(
      "Skyline",
    );
    for (const name of ["", "x".repeat(61), "Sky\nline"])
      expect(organizationSchema.safeParse({ ...ORG, name }).success).toBe(
        false,
      );
  });

  it("bounds the short name at 20 and the certificate number at 40, on one line", () => {
    const parse = (extra: Partial<Organization>) =>
      organizationSchema.safeParse({ ...ORG, ...extra }).success;
    expect(parse({ shortName: "x".repeat(20) })).toBe(true);
    expect(parse({ shortName: "x".repeat(21) })).toBe(false);
    expect(parse({ certificateNumber: "x".repeat(40) })).toBe(true);
    expect(parse({ certificateNumber: "x".repeat(41) })).toBe(false);
    expect(parse({ shortName: "Sky\tline" })).toBe(false);
    expect(parse({ certificateNumber: "SKY\n123" })).toBe(false);
  });

  it("drops a blank short name and certificate number", () => {
    const parsed = organizationSchema.parse({
      ...ORG,
      shortName: "  ",
      certificateNumber: "",
    });
    expect(parsed.shortName).toBeUndefined();
    expect(parsed.certificateNumber).toBeUndefined();
  });

  it("normalizes the website as a Flight Program's does", () => {
    expect(
      organizationSchema.parse({ ...ORG, website: "skyline.example" }).website,
    ).toBe("https://skyline.example");
    expect(organizationSchema.parse({ name: "Skyline" }).website).toBe("");
    for (const website of [
      "ftp://x.example",
      "javascript:alert(1)",
      "data:text/html,<b>x</b>",
      "https://user:pw@skyline.example",
    ])
      expect(organizationSchema.safeParse({ ...ORG, website }).success).toBe(
        false,
      );
  });
});

// Escapes only: the source guard refuses raw bidi characters.
const OVERRIDDEN = "Acme \u202Eriaper\u202C Air";

describe("organizationInputSchema", () => {
  // A name that reads differently from what is stored misleads every page's
  // shell; the stored rule stays tolerant so an older row still reads.
  it("refuses hidden reading-direction and control characters in a saved name", () => {
    const names = [
      OVERRIDDEN,
      "\u2067x",
      "Sky\u200Bline",
      "Sky\uFEFFline",
      "\uD800",
    ];
    for (const name of names) {
      expect(organizationSchema.safeParse({ ...ORG, name }).success).toBe(true);
      const saved = organizationInputSchema.safeParse({ ...ORG, name });
      expect(saved.error?.issues[0].message, name).toBe(
        "Remove the hidden characters, such as reading-direction marks.",
      );
    }
    expect(
      organizationInputSchema.safeParse({ ...ORG, shortName: "\u202Ex" })
        .success,
    ).toBe(false);
  });

  it("saves a name with the joiners scripts and emoji need, as stored", () => {
    for (const name of ["\u0645\u200C\u06CC", "\u{1F469}\u200D\u2708 Air"])
      expect(organizationInputSchema.parse({ ...ORG, name })).toEqual(
        organizationSchema.parse({ ...ORG, name }),
      );
  });
});

describe("organizationIdentity", () => {
  it("keeps the identity and postal lines, never the contact person", () => {
    const identity = organizationIdentity(ORG);
    expect(identity).toEqual({
      name: "Skyline Aviation",
      shortName: "Skyline",
      website: "https://skyline.example",
      certificateNumber: "SKY123",
      address: {
        organization: "Skyline Aviation",
        street: "1 Hangar Way",
        street2: "",
        city: "Wichita",
        region: "KS",
        postalCode: "67209",
        country: "US",
      },
    });
    const text = JSON.stringify(identity);
    for (const secret of ["Pat Doe", "pat@skyline.example", "316 555 0100"])
      expect(text).not.toContain(secret);
  });

  it("is null for no organization", () => {
    expect(organizationIdentity(null)).toBeNull();
  });
});

describe("organizationDone", () => {
  it("is done with a name and an email or a phone, not a name alone", () => {
    const contact = ORG.address!;
    expect(organizationDone(ORG)).toBe(true);
    expect(
      organizationDone({ ...ORG, address: { ...contact, email: "" } }),
    ).toBe(true);
    expect(
      organizationDone({ ...ORG, address: { ...contact, phone: "" } }),
    ).toBe(true);
    expect(
      organizationDone({
        ...ORG,
        address: { ...contact, email: "", phone: "" },
      }),
    ).toBe(false);
    expect(organizationDone({ name: "Skyline", website: "" })).toBe(false);
    expect(organizationDone(null)).toBe(false);
    expect(organizationDone(undefined)).toBe(false);
  });
});

describe("organizationChange", () => {
  it("lists only the fields that changed", () => {
    expect(organizationChange(ORG, { ...ORG, shortName: "Sky" })).toEqual({
      before: { shortName: "Skyline" },
      after: { shortName: "Sky" },
    });
    const moved = { ...ORG, address: { ...ORG.address!, city: "Tulsa" } };
    expect(organizationChange(ORG, moved)).toEqual({
      before: { address: ORG.address },
      after: { address: moved.address },
    });
  });

  it("lists every set field of a first save, and nothing for no change", () => {
    const first = organizationSchema.parse({ name: "Skyline" });
    expect(organizationChange(null, first)).toEqual({
      before: {},
      after: { name: "Skyline", website: "" },
    });
    expect(organizationChange(ORG, ORG)).toBeNull();
  });
});

describe("organizationRecordOf", () => {
  it("gives the full stored value with its version, time and saver", () => {
    const stored = row(3, JSON.stringify(ORG));
    expect(organizationRecordOf(stored, { "user-1": "Root" })).toEqual({
      organization: ORG,
      version: 3,
      savedAt: 1_000,
      savedBy: "Root",
      damaged: false,
    });
  });

  it("is empty at version 0 before any save", () => {
    expect(organizationRecordOf(undefined, {})).toEqual({
      organization: null,
      version: 0,
      damaged: false,
    });
  });

  it("reads a name stored before hidden characters were refused", () => {
    const stored = row(3, JSON.stringify({ ...ORG, name: OVERRIDDEN }));
    expect(organizationRecordOf(stored, {})).toMatchObject({
      organization: { name: OVERRIDDEN },
      damaged: false,
    });
  });

  it("reports a damaged row with its version, for a save to repair", () => {
    for (const payload of ["{", JSON.stringify({ name: "" })])
      expect(organizationRecordOf(row(2, payload), {})).toEqual({
        organization: null,
        version: 2,
        savedAt: 1_000,
        damaged: true,
      });
  });
});

describe("organizationOf", () => {
  it("reads no organization from a snapshot without a profile", () => {
    expect(organizationOf({})).toBeNull();
    expect(organizationOf({ installProfile: {} })).toBeNull();
    expect(
      organizationOf({ installProfile: { organization: null } }),
    ).toBeNull();
  });

  it("reads the cached identity", () => {
    const identity = organizationIdentity(ORG);
    expect(
      organizationOf({ installProfile: { organization: identity } }),
    ).toEqual(identity);
  });

  it("reads a cached copy that no longer fits as none", () => {
    const misfit = { ...organizationIdentity(ORG)!, name: "x".repeat(61) };
    expect(
      organizationOf({ installProfile: { organization: misfit } }),
    ).toBeNull();
  });

  it("never hands on a contact person, even from a widened copy", () => {
    const widened = { installProfile: { organization: ORG } };
    expect(JSON.stringify(organizationOf(widened))).not.toContain("Pat Doe");
  });
});

describe("organizationLine", () => {
  it("names the organization with its certificate number when it has one", () => {
    expect(
      organizationLine({ name: "Skyline", certificateNumber: "SKY123" }),
    ).toBe("Skyline, certificate number SKY123");
    expect(organizationLine({ name: "Skyline" })).toBe("Skyline");
  });
});

describe("exportIdentity", () => {
  it("names the saved organization with its certificate number", () => {
    const s = { installProfile: { organization: organizationIdentity(ORG) } };
    expect(exportIdentity(s, "Fleet Records")).toEqual({
      name: "Skyline Aviation",
      certificateNumber: "SKY123",
    });
  });

  it("leaves the certificate number out when none is saved", () => {
    const uncertified = { ...ORG, certificateNumber: undefined };
    const s = { installProfile: { organization: uncertified } };
    expect(exportIdentity(s, "Fleet Records")).toStrictEqual({
      name: "Skyline Aviation",
    });
  });

  it("names the config's appName before the profile arrives", () => {
    expect(exportIdentity({}, "Fleet Records")).toStrictEqual({
      name: "Fleet Records",
    });
    expect(
      exportIdentity({ installProfile: { organization: null } }, "Fleet"),
    ).toStrictEqual({ name: "Fleet" });
  });

  it("names the config's appName when the cached organization is damaged", () => {
    const damaged = { organization: { name: "", website: "" } };
    expect(exportIdentity({ installProfile: damaged }, "Fleet")).toStrictEqual({
      name: "Fleet",
    });
  });
});

describe("organizationAddressLines", () => {
  it("prints the postal lines in order, the city line joined by commas", () => {
    expect(organizationAddressLines(organizationIdentity(ORG)!)).toEqual([
      "1 Hangar Way",
      "Wichita, KS, 67209",
      "US",
    ]);
  });

  it("keeps the address's company line only when it differs from the name", () => {
    const other = organizationIdentity({
      ...ORG,
      address: { ...ORG.address!, organization: "Skyline Hangar 3" },
    })!;
    expect(organizationAddressLines(other)[0]).toBe("Skyline Hangar 3");
    const repeated = organizationIdentity({
      ...ORG,
      address: { ...ORG.address!, organization: " skyline aviation " },
    })!;
    expect(organizationAddressLines(repeated)[0]).toBe("1 Hangar Way");
  });

  it("prints no lines without an address, and never the contact person", () => {
    expect(
      organizationAddressLines(
        organizationIdentity({ ...ORG, address: undefined })!,
      ),
    ).toEqual([]);
    // Characterizes current behaviour: a widened copy's contact is ignored.
    const widened = { ...ORG } as unknown as Parameters<
      typeof organizationAddressLines
    >[0];
    expect(organizationAddressLines(widened).join("\n")).not.toMatch(
      /Pat Doe|pat@skyline|555/,
    );
  });
});
