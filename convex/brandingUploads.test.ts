/**
 * Responsibility: Pins the branding image upload: system administrators
 *   only, checked by its bytes and refused before anything is stored, held
 *   to an hourly allowance, committed as image rows, a version and an audit
 *   row together, and never leaving a stored file behind when it fails.
 * Layer: Test. convex-test suite; never shipped in the build.
 * Dependencies: convex/values, convex/_generated, src/domain (branding,
 *   brandingImages, rejection, settingVersions), tests/fixtures
 *   (sampleRoles, brandImages).
 */
import { ConvexError } from "convex/values";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api } from "./_generated/api";
import type { BrandingState } from "../src/domain/branding";
import {
  assetVersionOf,
  ICON_SET,
  iconSetVersion,
  LOGO_MAX_BYTES,
  sha256Hex,
} from "../src/domain/brandingImages";
import { STALE_RECORD_MESSAGE } from "../src/domain/rejection";
import { settingTable } from "../src/domain/settingVersions";
import {
  pngHeaderOnly,
  pngHtmlPolyglot,
  pngOf,
  textFile,
} from "../tests/fixtures/brandImages";
import {
  seedSampleRoles,
  type SampleRoles,
} from "../tests/fixtures/sampleRoles";

const PNG = "image/png";
const ADMIN_ONLY = "Administrator permission required.";
const NO_SESSION = "An active account and session are required.";
const ALLOWANCE =
  "Branding uploads are limited to 20 an hour. Try again later.";
const NOT_PNG =
  "This file's contents do not match its type. Choose a PNG file.";
const NOT_ADMINS = [
  "observer",
  "pilot",
  "tech",
  "manager",
  "owner",
  "board",
] as const;
const HOUR = 3_600_000;
// Mid-hour, so the hourly window never rolls over during a test.
const NOW = Date.UTC(2026, 11, 3, 10, 30);
const SVG = textFile('<svg xmlns="http://www.w3.org/2000/svg"></svg>');

type Caller = SampleRoles["root"];
type UploadFile = { type: string; bytes: ArrayBuffer };

const logo = (bytes = pngOf(400, 100)): UploadFile[] => [{ type: PNG, bytes }];
const iconFiles = (): UploadFile[] =>
  ICON_SET.map(({ size }) => ({ type: PNG, bytes: pngOf(size, size, 80) }));

function upload(
  caller: Caller,
  kind: "logo" | "icons",
  files: UploadFile[],
  version: number,
  source?: "white" | "accent" | "square",
) {
  return caller.action(api.branding.upload, { kind, files, version, source });
}

async function expectRefusal(call: Promise<unknown>, message: string) {
  const error = await call.then(
    () => undefined,
    (thrown: unknown) => thrown,
  );
  expect(error).toBeInstanceOf(ConvexError);
  expect(error).toMatchObject({ data: message });
}

// Everything an upload may write; the sample program's own files included.
function written({ t }: SampleRoles) {
  return t.run(async (ctx) => ({
    files: (await ctx.db.system.query("_storage").collect()).map((f) => f._id),
    assets: await ctx.db.query("brandingAssets").collect(),
    versions: await ctx.db.query(settingTable("branding")).collect(),
    audit: (await ctx.db.query("audit").collect()).filter(
      (row) => row.entityUuid === "branding",
    ),
    allowances: (await ctx.db.query("rateLimits").collect()).filter((row) =>
      row.key.startsWith("branding-upload:"),
    ),
  }));
}

function payloadOf(row: { payload: string }): BrandingState {
  return JSON.parse(row.payload) as BrandingState;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
});

it("refuses anyone but a system administrator before checking or storing anything", async () => {
  const roles = await seedSampleRoles();
  const before = await written(roles);
  for (const name of NOT_ADMINS) {
    await expectRefusal(upload(roles[name], "logo", logo(), 0), ADMIN_ONLY);
    const svg = [{ type: PNG, bytes: SVG }];
    await expectRefusal(upload(roles[name], "logo", svg, 0), ADMIN_ONLY);
  }
  await expect(upload(roles.t, "logo", logo(), 0)).rejects.toThrow(NO_SESSION);
  expect(await written(roles)).toEqual(before);
});

it("refuses an oversized, huge, disguised or polyglot image, storing nothing and spending no allowance", async () => {
  const roles = await seedSampleRoles();
  const before = await written(roles);
  const hostile: [UploadFile[], string][] = [
    [
      logo(pngOf(100, 100, LOGO_MAX_BYTES + 1)),
      "Choose a logo of 1 MiB or less.",
    ],
    [
      logo(pngOf(30_000, 30_000)),
      "The logo must be at most 1024 pixels on its longest side.",
    ],
    [logo(SVG), NOT_PNG],
    [logo(pngHeaderOnly(64, 64)), NOT_PNG],
    [[{ type: "image/svg+xml", bytes: SVG }], NOT_PNG],
    [logo(textFile("<!doctype html><script>x()</script>")), NOT_PNG],
    [
      logo(pngHtmlPolyglot(30_000, 30_000)),
      "The logo must be at most 1024 pixels on its longest side.",
    ],
  ];
  for (const [files, message] of hostile)
    await expectRefusal(upload(roles.root, "logo", files, 0), message);
  const wrongIcons = iconFiles().reverse();
  await expectRefusal(
    upload(roles.root, "icons", wrongIcons, 0, "white"),
    "Icons must be PNGs of 192, 512, 512 and 180 pixels square, each 256 KiB or less.",
  );
  await expectRefusal(
    upload(roles.root, "icons", iconFiles(), 0),
    "Choose a background for the icons.",
  );
  expect(await written(roles)).toEqual(before);
});

it("refuses the 21st upload in an hour with the allowance message, and allows the next hour's", async () => {
  const roles = await seedSampleRoles();
  expect(await upload(roles.root, "logo", logo(), 0)).toEqual({ version: 1 });
  for (let i = 1; i < 20; i++)
    expect(await upload(roles.root, "logo", logo(), 1)).toEqual({
      version: 1,
    });
  const before = await written(roles);
  await expectRefusal(upload(roles.root, "logo", logo(), 1), ALLOWANCE);
  expect(await written(roles)).toEqual(before);
  vi.setSystemTime(NOW + HOUR);
  expect(await upload(roles.root, "logo", logo(), 1)).toEqual({ version: 1 });
});

it("commits a logo: one image row, a version naming it and its audit row, with the file's facts", async () => {
  const roles = await seedSampleRoles();
  const before = await written(roles);
  const bytes = pngOf(400, 100, 300);
  const sha256 = await sha256Hex(bytes);
  const version = assetVersionOf(sha256);
  expect(await upload(roles.root, "logo", logo(bytes), 0)).toEqual({
    version: 1,
  });
  const after = await written(roles);
  expect(after.files).toHaveLength(before.files.length + 1);
  expect(after.assets).toEqual([
    expect.objectContaining({
      kind: "logo",
      assetVersion: version,
      storageId: after.assets[0].storageId,
      sha256,
      contentType: PNG,
      bytes: 300,
      width: 400,
      height: 100,
      uploadedAt: expect.any(Number),
      uploadedBy: roles.ids.root,
    }),
  ]);
  expect(after.assets[0].file).toBeUndefined();
  expect(after.versions).toHaveLength(1);
  expect(payloadOf(after.versions[0])).toEqual({
    accent: "cobalt",
    logo: version,
  });
  expect(after.audit).toHaveLength(1);
  expect(after.audit[0]).toMatchObject({
    action: "branding.logo_updated",
    actorId: roles.ids.root,
  });
  expect(after.audit[0].programUuid).toBeUndefined();
  expect(JSON.parse(after.audit[0].after!)).toEqual({
    logo: version,
    images: [{ sha256, contentType: PNG, bytes: 300, width: 400, height: 100 }],
  });
});

it("commits an icon set as four rows sharing the set's version, in order", async () => {
  const roles = await seedSampleRoles();
  const files = iconFiles();
  const shas = await Promise.all(files.map((f) => sha256Hex(f.bytes)));
  const version = await iconSetVersion(shas);
  expect(await upload(roles.root, "icons", files, 0, "accent")).toEqual({
    version: 1,
  });
  const { assets, versions, audit } = await written(roles);
  expect(
    assets.map(({ kind, assetVersion, file, width, sha256 }) => ({
      kind,
      assetVersion,
      file,
      width,
      sha256,
    })),
  ).toEqual(
    ICON_SET.map(({ file, size }, i) => ({
      kind: "icons",
      assetVersion: version,
      file,
      width: size,
      sha256: shas[i],
    })),
  );
  expect(payloadOf(versions[0]).icons).toEqual({ version, source: "accent" });
  expect(audit.map((row) => row.action)).toEqual(["branding.icons_updated"]);
  expect(JSON.parse(audit[0].after!).images).toHaveLength(ICON_SET.length);
});

it("deletes every stored file when the commit fails, for a stale version or a damaged branding", async () => {
  const roles = await seedSampleRoles();
  const before = await written(roles);
  await expectRefusal(
    upload(roles.root, "logo", logo(), 3),
    STALE_RECORD_MESSAGE,
  );
  await expectRefusal(
    upload(roles.root, "icons", iconFiles(), 3, "white"),
    STALE_RECORD_MESSAGE,
  );
  const { allowances, ...unchanged } = await written(roles);
  const { allowances: none, ...was } = before;
  expect(unchanged).toEqual(was);
  expect(none).toEqual([]);
  expect(allowances).toHaveLength(1);
  await roles.t.run((ctx) =>
    ctx.db.insert(settingTable("branding"), {
      version: 1,
      savedAt: NOW,
      savedBy: roles.ids.root,
      payload: "{not json",
    }),
  );
  const files = (await written(roles)).files;
  await expect(upload(roles.root, "logo", logo(), 1)).rejects.toThrow(
    "The stored branding setting, version 1, cannot be read.",
  );
  expect((await written(roles)).files).toEqual(files);
});

it("keeps one file per image: uploading a known image again stores nothing new", async () => {
  const roles = await seedSampleRoles();
  const before = await written(roles);
  const first = logo(pngOf(10, 10));
  await upload(roles.root, "logo", first, 0);
  await upload(roles.root, "logo", logo(pngOf(20, 20)), 1);
  expect(await upload(roles.root, "logo", first, 2)).toEqual({ version: 3 });
  expect(await upload(roles.root, "logo", first, 3)).toEqual({ version: 3 });
  const after = await written(roles);
  expect(after.assets).toHaveLength(2);
  expect(after.files).toHaveLength(before.files.length + 2);
  expect(after.audit.map((row) => row.action)).toEqual([
    "branding.logo_updated",
    "branding.logo_updated",
    "branding.logo_updated",
  ]);
});

it("removeLogo and defaultIcons append versions and keep the files", async () => {
  const roles = await seedSampleRoles();
  await upload(roles.root, "logo", logo(), 0);
  await upload(roles.root, "icons", iconFiles(), 1, "square");
  const before = await written(roles);
  for (const [kind, version] of [
    ["removeLogo", 2],
    ["defaultIcons", 3],
  ] as const)
    expect(
      await roles.root.mutation(api.branding.command, {
        command: JSON.stringify({ kind }),
        version,
      }),
    ).toEqual({ version: version + 1 });
  const after = await written(roles);
  expect(after.files).toEqual(before.files);
  expect(after.assets).toEqual(before.assets);
  expect(payloadOf(after.versions[3])).toEqual({ accent: "cobalt" });
  expect(after.audit.slice(-2).map((row) => row.action)).toEqual([
    "branding.logo_removed",
    "branding.icons_reset",
  ]);
});
