/**
 * Responsibility: Pins the branding rules: the accent presets and how an
 *   unknown id reads (and is replaced by the next real change), the stored
 *   state's field rules, the accent command and its change-log action, the
 *   reset that repairs a damaged row, the administrators' record, the reader
 *   of the cached profile, and what the page before sign-in may be told.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/domain/branding.ts, ./settingVersions.
 */
import { expect, it } from "vitest";
import {
  accentOf,
  ACCENT_PRESETS,
  applyBrandingCommand,
  brandingChangeFor,
  brandingCommandSchema,
  brandingOf,
  brandingRecordOf,
  brandingStateSchema,
  changesBranding,
  DEFAULT_ACCENT,
  DEFAULT_BRANDING,
  publicBrandingOf,
  publicBrandingSchema,
  type BrandingState,
} from "./branding";
import { SettingPayloadError, type SettingVersion } from "./settingVersions";

const LOGO = "0123456789abcdef";
const STATE: BrandingState = {
  accent: "navy",
  logo: LOGO,
  icons: { version: "fedcba9876543210", source: "accent" },
  aircraftPhoto: "00112233445566ff",
};

it("offers six presets, cobalt first and the default", () => {
  expect(ACCENT_PRESETS).toEqual([
    "cobalt",
    "navy",
    "indigo",
    "violet",
    "plum",
    "slate",
  ]);
  expect(DEFAULT_ACCENT).toBe("cobalt");
  expect(DEFAULT_BRANDING).toEqual({ accent: "cobalt" });
});

// A newer release may store a preset this one lacks; it must still read.
it("applies an unknown accent id as cobalt", () => {
  expect(accentOf("plum")).toBe("plum");
  expect(accentOf("teal")).toBe("cobalt");
  expect(accentOf("")).toBe("cobalt");
  expect(brandingStateSchema.parse({ accent: "teal" })).toEqual({
    accent: "cobalt",
  });
});

it("stores accents and asset versions only, each by its pattern", () => {
  expect(brandingStateSchema.parse(STATE)).toEqual(STATE);
  const extra = { ...STATE, savedBy: "user-1", logoUrl: "https://x.example" };
  expect(brandingStateSchema.parse(extra)).toEqual(STATE);
  for (const bad of [
    { accent: "Plum" },
    { accent: "a".repeat(33) },
    { accent: "x\u202E" },
    { accent: "cobalt", logo: "javascript:alert(1)" },
    { accent: "cobalt", logo: LOGO.toUpperCase() },
    { accent: "cobalt", logo: `${LOGO}0` },
    { accent: "cobalt", aircraftPhoto: "data:image/png;base64,AA==" },
    { accent: "cobalt", icons: { version: LOGO, source: "svg" } },
    { accent: "cobalt", icons: { version: "../../etc", source: "white" } },
  ])
    expect(
      brandingStateSchema.safeParse(bad).success,
      JSON.stringify(bad),
    ).toBe(false);
});

it("refuses an accent outside the presets", () => {
  for (const accent of ["teal", "Cobalt", "", 3]) {
    const parsed = brandingCommandSchema.safeParse({ kind: "accent", accent });
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues[0].message).toBe(
      "Choose one of the accent colors.",
    );
  }
  expect(brandingCommandSchema.safeParse({ kind: "logo" }).success).toBe(false);
  expect(
    brandingCommandSchema.parse({ kind: "accent", accent: "slate" }),
  ).toEqual({ kind: "accent", accent: "slate" });
});

it("names the audit action per command and lists only what changed", () => {
  const change = applyBrandingCommand(STATE, {
    kind: "accent",
    accent: "plum",
  });
  expect(change).toEqual({
    next: { ...STATE, accent: "plum" },
    action: "branding.accent_updated",
    before: { accent: "navy" },
    after: { accent: "plum" },
  });
  expect(changesBranding(change)).toBe(true);
  expect(STATE.accent).toBe("navy");
});

it("reports a command that keeps the accent as no change", () => {
  const change = applyBrandingCommand(STATE, {
    kind: "accent",
    accent: "navy",
  });
  expect(change.next).toEqual(STATE);
  expect(changesBranding(change)).toBe(false);
});

it("removes the logo and returns to the standard icons, naming each action", () => {
  expect(applyBrandingCommand(STATE, { kind: "removeLogo" })).toEqual({
    next: {
      accent: "navy",
      icons: STATE.icons,
      aircraftPhoto: "00112233445566ff",
    },
    action: "branding.logo_removed",
    before: { logo: LOGO },
    after: {},
  });
  expect(applyBrandingCommand(STATE, { kind: "defaultIcons" })).toEqual({
    next: { accent: "navy", logo: LOGO, aircraftPhoto: "00112233445566ff" },
    action: "branding.icons_reset",
    before: { icons: STATE.icons },
    after: {},
  });
  for (const kind of ["removeLogo", "defaultIcons"] as const) {
    expect(brandingCommandSchema.parse({ kind })).toEqual({ kind });
    const none = applyBrandingCommand(DEFAULT_BRANDING, { kind });
    expect(changesBranding(none)).toBe(false);
  }
});

it("puts an uploaded logo or icon set in place by its version", () => {
  const logo = "1111222233334444";
  expect(applyBrandingCommand(STATE, { kind: "logo", logo })).toEqual({
    next: { ...STATE, logo },
    action: "branding.logo_updated",
    before: { logo: LOGO },
    after: { logo },
  });
  const icons = { version: "aaaabbbbccccdddd", source: "white" } as const;
  expect(applyBrandingCommand(STATE, { kind: "icons", icons })).toEqual({
    next: { ...STATE, icons },
    action: "branding.icons_updated",
    before: { icons: STATE.icons },
    after: { icons },
  });
});

it("puts an uploaded default aircraft photo in place, and returns to the bundled one", () => {
  const aircraftPhoto = "1111222233334444";
  expect(
    applyBrandingCommand(STATE, { kind: "aircraftPhoto", aircraftPhoto }),
  ).toEqual({
    next: { ...STATE, aircraftPhoto },
    action: "branding.aircraft_photo_updated",
    before: { aircraftPhoto: STATE.aircraftPhoto },
    after: { aircraftPhoto },
  });
  expect(applyBrandingCommand(STATE, { kind: "defaultAircraftPhoto" })).toEqual(
    {
      next: { accent: "navy", logo: LOGO, icons: STATE.icons },
      action: "branding.aircraft_photo_reset",
      before: { aircraftPhoto: STATE.aircraftPhoto },
      after: {},
    },
  );
  const command = { kind: "defaultAircraftPhoto" } as const;
  expect(brandingCommandSchema.parse(command)).toEqual(command);
  expect(changesBranding(applyBrandingCommand(DEFAULT_BRANDING, command))).toBe(
    false,
  );
});

// Only the server's upload, after checking and storing the files, may name
// an image version: a browser command naming one could point the public
// branding at a file that was never checked.
it("refuses a command from the browser that names an image version", () => {
  for (const command of [
    { kind: "logo", logo: "1111222233334444" },
    { kind: "icons", icons: { version: "1111222233334444", source: "white" } },
    { kind: "aircraftPhoto", aircraftPhoto: "1111222233334444" },
  ])
    expect(brandingCommandSchema.safeParse(command).success).toBe(false);
});

function stored(payload: string): SettingVersion {
  return { version: 3, savedAt: 1, savedBy: "user-1", payload };
}

// A deliberate "back to the defaults": it works on a readable row too.
it("resets readable branding to the defaults, listing what changed", () => {
  const change = applyBrandingCommand(STATE, { kind: "reset" });
  expect(change).toEqual({
    next: DEFAULT_BRANDING,
    action: "branding.reset",
    before: STATE,
    after: { accent: "cobalt" },
  });
  expect(change.next).not.toBe(DEFAULT_BRANDING);
  const unchanged = applyBrandingCommand(DEFAULT_BRANDING, { kind: "reset" });
  expect(changesBranding(unchanged)).toBe(false);
  expect(brandingCommandSchema.parse({ kind: "reset" })).toEqual({
    kind: "reset",
  });
});

it("applies a command to the stored row, or to the defaults when none", () => {
  const row = stored(JSON.stringify(STATE));
  const plum = { kind: "accent", accent: "plum" } as const;
  expect(brandingChangeFor(row, plum)).toEqual(
    applyBrandingCommand(STATE, plum),
  );
  expect(brandingChangeFor(undefined, plum)).toEqual(
    applyBrandingCommand(DEFAULT_BRANDING, plum),
  );
});

// A newer release's id shows as cobalt, so choosing cobalt changes nothing
// the administrator can see and writes nothing; any other preset replaces
// the stored id.
it("replaces a stored accent id this release lacks on the next real change", () => {
  const row = stored('{"accent":"teal"}');
  const plum = brandingChangeFor(row, { kind: "accent", accent: "plum" });
  expect(plum.next).toEqual({ accent: "plum" });
  expect(changesBranding(plum)).toBe(true);
  const cobalt = brandingChangeFor(row, { kind: "accent", accent: "cobalt" });
  expect(changesBranding(cobalt)).toBe(false);
});

// Only a reset may replace a row that cannot be read: an accent change keeps
// the stored images, so it must not guess at them.
it("repairs a damaged row only by a reset, marking before as damaged", () => {
  const damaged = stored('{"accent":"RAW-SENTINEL"');
  expect(() =>
    brandingChangeFor(damaged, { kind: "accent", accent: "plum" }),
  ).toThrow(SettingPayloadError);
  const change = brandingChangeFor(damaged, { kind: "reset" });
  expect(change).toEqual({
    next: DEFAULT_BRANDING,
    action: "branding.reset",
    before: { damaged: true },
    after: { accent: "cobalt" },
  });
  expect(changesBranding(change)).toBe(true);
  expect(JSON.stringify(change)).not.toContain("RAW-SENTINEL");
});

it("reads the cached branding, or a fresh default when absent or invalid", () => {
  expect(brandingOf({ installProfile: { branding: STATE } })).toEqual(STATE);
  for (const holder of [
    {},
    { installProfile: {} },
    { installProfile: { branding: { accent: "cobalt", logo: "nope" } } },
  ] as const) {
    const read = brandingOf(holder);
    expect(read).toEqual(DEFAULT_BRANDING);
    expect(read).not.toBe(DEFAULT_BRANDING);
  }
});

const PUBLIC_KEYS = [
  "schemaVersion",
  "name",
  "shortName",
  "accent",
  "logo",
  "icons",
  "aircraftPhoto",
];

it("tells the public the names, the accent and image versions only", () => {
  const organization = {
    name: "Skyline Aviation",
    shortName: "Skyline",
    website: "https://skyline.example",
    certificateNumber: "SKY123",
  };
  const shown = publicBrandingOf(organization, STATE);
  expect(shown).toEqual({
    schemaVersion: 1,
    name: "Skyline Aviation",
    shortName: "Skyline",
    accent: "navy",
    logo: { version: LOGO },
    icons: { version: "fedcba9876543210" },
    aircraftPhoto: { version: "00112233445566ff" },
  });
  expect(Object.keys(shown).sort()).toEqual(PUBLIC_KEYS.sort());
  expect(publicBrandingSchema.parse(shown)).toEqual(shown);
});

it("tells the public only the schema version and accent before any save", () => {
  const shown = publicBrandingOf(null, DEFAULT_BRANDING);
  expect(shown).toEqual({ schemaVersion: 1, accent: "cobalt" });
  expect(Object.keys(shown).sort()).toEqual(["accent", "schemaVersion"]);
  expect(publicBrandingOf({ name: "Skyline" }, DEFAULT_BRANDING)).toEqual({
    schemaVersion: 1,
    name: "Skyline",
    accent: "cobalt",
  });
});

// The Worker trusts nothing it fetches: a body with any field outside the
// allow-list, or a value outside its rule, is refused whole.
it("refuses a public branding with an extra field or a value off its rule", () => {
  const good = { schemaVersion: 1, name: "Skyline", accent: "teal" };
  expect(publicBrandingSchema.parse(good)).toEqual(good);
  for (const bad of [
    { ...good, certificateNumber: "SKY123" },
    { ...good, logo: { version: LOGO, source: "accent" } },
    { ...good, icons: { version: LOGO, source: "white" } },
    { ...good, schemaVersion: 2 },
    { ...good, accent: "Teal" },
    { ...good, accent: "url(evil)" },
    { ...good, name: "" },
    { ...good, name: "x".repeat(61) },
    { ...good, name: "Sky\nline" },
    { ...good, shortName: "x".repeat(21) },
    { ...good, shortName: "" },
    { ...good, logo: { version: "javascript:x" } },
    { ...good, aircraftPhoto: { version: "0123456789ABCDEF" } },
    { name: "Skyline", accent: "teal" },
    { schemaVersion: 1, name: "Skyline" },
  ])
    expect(
      publicBrandingSchema.safeParse(bad).success,
      JSON.stringify(bad),
    ).toBe(false);
});

it("gives the administrators' record: defaults at version 0 before any save", () => {
  expect(brandingRecordOf(null)).toEqual({
    value: DEFAULT_BRANDING,
    version: 0,
    damaged: false,
  });
});

it("gives the stored branding with its version, or the defaults when damaged", () => {
  const row = (payload: string): SettingVersion => ({
    version: 3,
    savedAt: 1,
    savedBy: "u",
    payload,
  });
  expect(brandingRecordOf(row(JSON.stringify(STATE)))).toEqual({
    value: STATE,
    version: 3,
    damaged: false,
  });
  const damaged = brandingRecordOf(row('{"accent":"RAW-SENTINEL"'));
  expect(damaged).toEqual({
    value: DEFAULT_BRANDING,
    version: 3,
    damaged: true,
  });
  expect(JSON.stringify(damaged)).not.toContain("SENTINEL");
});
