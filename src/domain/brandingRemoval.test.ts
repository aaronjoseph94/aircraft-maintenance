/**
 * Responsibility: Pins the rules for removing a replaced branding image:
 *   which images are in use, the reason it needs, the version it appends
 *   (the latest branding plus a removed marker), and the administrators'
 *   list of replaced, removed and unreadable versions.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/domain (branding, brandingRemoval, rejection,
 *   settingVersions).
 */
import { expect, it } from "vitest";
import { brandingStateSchema, type BrandingState } from "./branding";
import {
  ASSET_ROWS_LISTED,
  brandingImagesOf,
  brandingRemovalFor,
  brandingVersionSchema,
  IMAGE_IN_USE,
  isImageInUse,
  removalReason,
  type BrandingAssetFacts,
  type RemovedImageMarker,
} from "./brandingRemoval";
import { Rejection } from "./rejection";
import { SettingPayloadError, type SettingVersion } from "./settingVersions";

const LOGO = "0123456789abcdef";
const OLD_LOGO = "aaaaaaaaaaaaaaaa";
const ICONS = "fedcba9876543210";
const PHOTO = "00112233445566ff";
const SHA = "a".repeat(64);
const STATE: BrandingState = {
  accent: "navy",
  logo: LOGO,
  icons: { version: ICONS, source: "accent" },
  aircraftPhoto: PHOTO,
};
const MARKER: RemovedImageMarker = {
  assetId: "asset-1",
  kind: "logo",
  assetVersion: OLD_LOGO,
  sha256: [SHA],
};
const names = (id: string) => (id === "u1" ? "Ada Admin" : "Unknown user");

function row(version: number, payload: unknown, reason?: string) {
  return {
    version,
    savedAt: version * 1000,
    savedBy: "u1",
    reason,
    payload: typeof payload === "string" ? payload : JSON.stringify(payload),
  } satisfies SettingVersion;
}

function asset(
  assetId: string,
  kind: BrandingAssetFacts["kind"],
  assetVersion: string,
  uploadedAt: number,
): BrandingAssetFacts {
  return { assetId, kind, assetVersion, uploadedAt, uploadedBy: "u1" };
}

it("counts an image in use only when the branding names its kind and version", () => {
  expect(isImageInUse(STATE, { kind: "logo", assetVersion: LOGO })).toBe(true);
  expect(isImageInUse(STATE, { kind: "icons", assetVersion: ICONS })).toBe(
    true,
  );
  expect(
    isImageInUse(STATE, { kind: "aircraftPhoto", assetVersion: PHOTO }),
  ).toBe(true);
  expect(isImageInUse(STATE, { kind: "logo", assetVersion: OLD_LOGO })).toBe(
    false,
  );
  // A version is named per kind: the logo's version is not the photo's.
  expect(
    isImageInUse(STATE, { kind: "aircraftPhoto", assetVersion: LOGO }),
  ).toBe(false);
  expect(
    isImageInUse({ accent: "cobalt" }, { kind: "logo", assetVersion: LOGO }),
  ).toBe(false);
});

it("needs a reason, trimmed and at most 500 characters", () => {
  expect(removalReason("  A person in the photo  ")).toBe(
    "A person in the photo",
  );
  for (const blank of ["", "   "])
    expect(() => removalReason(blank)).toThrow(
      new Rejection("Enter a reason."),
    );
  expect(() => removalReason("x".repeat(501))).toThrow(
    "Keep the reason to 500 characters.",
  );
});

it("appends the latest branding unchanged with the removed marker", () => {
  const change = brandingRemovalFor(row(4, STATE), MARKER);
  expect(change.action).toBe("branding.image_removed");
  expect(change.next).toEqual({ ...STATE, removed: MARKER });
  expect(brandingVersionSchema.parse(change.next)).toEqual(change.next);
  expect(change.after).toEqual({ removed: MARKER });
  // Every reader of the branding drops the marker, so no later version or
  // profile carries it.
  expect(brandingStateSchema.parse(change.next)).toEqual(STATE);
});

it("never carries an earlier removal's marker into the next one", () => {
  const earlier = { ...STATE, removed: { ...MARKER, assetId: "asset-0" } };
  expect(brandingRemovalFor(row(5, earlier), MARKER).next.removed).toEqual(
    MARKER,
  );
});

it("removes from the defaults before any save", () => {
  expect(brandingRemovalFor(undefined, MARKER).next).toEqual({
    accent: "cobalt",
    removed: MARKER,
  });
});

// An accent id this release lacks reads as the default, and the next real
// change, this removal included, stores the default in its place.
it("stores an unknown accent as the default it renders as", () => {
  const next = brandingRemovalFor(row(2, { accent: "teal" }), MARKER).next;
  expect(next.accent).toBe("cobalt");
});

it("refuses to remove an image in use, of any kind", () => {
  for (const [kind, assetVersion] of [
    ["logo", LOGO],
    ["icons", ICONS],
    ["aircraftPhoto", PHOTO],
  ] as const)
    expect(() =>
      brandingRemovalFor(row(1, STATE), { ...MARKER, kind, assetVersion }),
    ).toThrow(new Rejection(IMAGE_IN_USE));
  expect(IMAGE_IN_USE).toBe(
    "This image is in use. Replace it or return to the standard one first.",
  );
});

it("refuses to guess while the stored branding cannot be read", () => {
  expect(() => brandingRemovalFor(row(3, "not json"), MARKER)).toThrow(
    SettingPayloadError,
  );
});

it("refuses a marker without a file's SHA-256 or with more than an icon set's", () => {
  const parse = (removed: unknown) =>
    brandingVersionSchema.safeParse({ ...STATE, removed }).success;
  expect(parse(MARKER)).toBe(true);
  expect(parse({ ...MARKER, sha256: [] })).toBe(false);
  expect(parse({ ...MARKER, sha256: Array(5).fill(SHA) })).toBe(false);
  expect(parse({ ...MARKER, sha256: ["xyz"] })).toBe(false);
  expect(parse({ ...MARKER, kind: "banner" })).toBe(false);
});

it("lists each replaced image once, newest first, never one in use", () => {
  const images = brandingImagesOf({
    versions: [row(3, STATE)],
    assets: [
      asset("i4", "icons", "1111111111111111", 40),
      asset("i3", "icons", "1111111111111111", 40),
      asset("l2", "logo", LOGO, 30),
      asset("l1", "logo", OLD_LOGO, 20),
      asset("p1", "aircraftPhoto", PHOTO, 10),
    ],
    nameOf: names,
  });
  expect(images.current).toEqual(STATE);
  expect(images.replaced).toEqual([
    {
      assetId: "i4",
      kind: "icons",
      assetVersion: "1111111111111111",
      uploadedAt: 40,
      uploadedBy: "Ada Admin",
    },
    {
      assetId: "l1",
      kind: "logo",
      assetVersion: OLD_LOGO,
      uploadedAt: 20,
      uploadedBy: "Ada Admin",
    },
  ]);
});

it("lists only an image's facts, never anything else its row holds", () => {
  const row = { ...asset("l1", "logo", OLD_LOGO, 20), storageId: "s1" };
  const images = brandingImagesOf({
    versions: [],
    assets: [row],
    nameOf: names,
  });
  expect(Object.keys(images.replaced[0]).sort()).toEqual([
    "assetId",
    "assetVersion",
    "kind",
    "uploadedAt",
    "uploadedBy",
  ]);
});

it("lists removals newest first with who, when and why, and a damaged row as damaged", () => {
  const images = brandingImagesOf({
    versions: [
      row(4, { ...STATE, removed: MARKER }, "A person in the photo"),
      row(3, '{"accent":'),
      row(2, STATE),
      row(1, { accent: "cobalt", removed: { ...MARKER, kind: "icons" } }),
    ],
    assets: [],
    nameOf: names,
  });
  expect(images.removed).toEqual([
    {
      kind: "logo",
      assetVersion: OLD_LOGO,
      at: 4000,
      by: "Ada Admin",
      reason: "A person in the photo",
    },
    {
      kind: "icons",
      assetVersion: OLD_LOGO,
      at: 1000,
      by: "Ada Admin",
      reason: "",
    },
  ]);
  expect(images.damaged).toEqual([{ version: 3, at: 3000, by: "Ada Admin" }]);
});

// Which images are in use is unknown, so none is offered for removal until a
// reset repairs the row.
it("offers nothing to remove while the newest version cannot be read", () => {
  const images = brandingImagesOf({
    versions: [row(2, "not json")],
    assets: [asset("l1", "logo", OLD_LOGO, 20)],
    nameOf: names,
  });
  expect(images.replaced).toEqual([]);
  expect(images.current).toEqual({ accent: "cobalt" });
  expect(images.damaged).toEqual([{ version: 2, at: 2000, by: "Ada Admin" }]);
});

// A removal sends this version, so a list read before another change is
// refused as stale rather than acted on.
it("gives the branding version the list was read at, 0 before any save", () => {
  const read = (versions: SettingVersion[]) =>
    brandingImagesOf({ versions, assets: [], nameOf: names }).version;
  expect(read([row(3, STATE), row(2, STATE)])).toBe(3);
  expect(read([row(2, "not json")])).toBe(2);
  expect(read([])).toBe(0);
});

it("lists only the newest ASSET_ROWS_LISTED rows, and says when it held back older ones", () => {
  const rows = (count: number) =>
    Array.from({ length: count }, (_, i) =>
      asset(`l${i}`, "logo", i.toString(16).padStart(16, "0"), count - i),
    );
  const list = (count: number) =>
    brandingImagesOf({ versions: [], assets: rows(count), nameOf: names });
  expect(list(ASSET_ROWS_LISTED).truncated).toBe(false);
  const held = list(ASSET_ROWS_LISTED + 1);
  expect(held.truncated).toBe(true);
  expect(held.replaced).toHaveLength(ASSET_ROWS_LISTED);
  expect(held.replaced.at(-1)?.assetId).toBe(`l${ASSET_ROWS_LISTED - 1}`);
});
