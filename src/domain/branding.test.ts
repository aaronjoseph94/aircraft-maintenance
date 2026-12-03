/**
 * Responsibility: Pins the branding rules: the accent presets and how an
 *   unknown id reads, the stored state's field rules, the accent command and
 *   its change-log action, the reset that repairs a damaged row, and the
 *   reader of the cached profile.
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
  brandingStateSchema,
  changesBranding,
  DEFAULT_ACCENT,
  DEFAULT_BRANDING,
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
    { accent: "x‮" },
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
