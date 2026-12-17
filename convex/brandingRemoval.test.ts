/**
 * Responsibility: Pins the removal of a replaced branding image: system
 *   administrators only, with a reason and the current version; refused for
 *   an image in use or already gone; the file, its rows, a marker version
 *   and its audit row in one transaction; the public route's 404 after it;
 *   uploads that race it; and the administrators' list of images.
 * Layer: Test. convex-test suite; never shipped in the build.
 * Dependencies: convex/values, convex/_generated, src/domain (branding,
 *   brandingImages, brandingRemoval, rejection, settingVersions),
 *   tests/fixtures (brandImages, sampleRoles).
 */
import { ConvexError } from "convex/values";
import { afterEach, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { PUBLIC_BRANDING_PATH } from "../src/domain/branding";
import {
  assetVersionOf,
  ICON_SET,
  iconSetVersion,
  sha256Hex,
} from "../src/domain/brandingImages";
import { ASSET_ROWS_LISTED, IMAGE_IN_USE } from "../src/domain/brandingRemoval";
import { STALE_RECORD_MESSAGE } from "../src/domain/rejection";
import { settingTable } from "../src/domain/settingVersions";
import { pngOf } from "../tests/fixtures/brandImages";
import {
  seedSampleRoles,
  type SampleRoles,
} from "../tests/fixtures/sampleRoles";

const PNG = "image/png";
const ADMIN_ONLY = "Administrator permission required.";
const NO_SESSION = "An active account and session are required.";
const ALREADY_REMOVED = "This image was already removed.";
const NO_REASON = "Enter a reason.";
const REASON = "Shows a person who asked to be taken out";
const NOT_ADMINS = [
  "observer",
  "pilot",
  "tech",
  "manager",
  "owner",
  "retiredBoard",
] as const;

type Caller = SampleRoles["root"];

const OLD_LOGO = pngOf(400, 100, 300);
const NEW_LOGO = pngOf(500, 100, 300);
const iconFiles = (fill: number) =>
  ICON_SET.map(({ size }) => ({ type: PNG, bytes: pngOf(size, size, fill) }));

afterEach(() => {
  vi.restoreAllMocks();
});

async function uploadLogo(roles: SampleRoles, bytes: ArrayBuffer, v: number) {
  await roles.root.action(api.branding.upload, {
    kind: "logo",
    files: [{ type: PNG, bytes }],
    version: v,
  });
  return assetVersionOf(await sha256Hex(bytes));
}

// A logo uploaded, then replaced: versions 1 and 2.
async function replacedLogo(roles: SampleRoles) {
  const old = await uploadLogo(roles, OLD_LOGO, 0);
  const current = await uploadLogo(roles, NEW_LOGO, 1);
  return { old, current, oldId: await assetIdOf(roles, "logo", old) };
}

function assetIdOf(
  { t }: SampleRoles,
  kind: "logo" | "icons" | "aircraftPhoto",
  assetVersion: string,
): Promise<Id<"brandingAssets">> {
  return t.run(async (ctx) => {
    const row = await ctx.db
      .query("brandingAssets")
      .withIndex("asset", (q) =>
        q.eq("kind", kind).eq("assetVersion", assetVersion),
      )
      .first();
    return row!._id;
  });
}

function remove(
  caller: Caller,
  assetId: Id<"brandingAssets">,
  version: number,
  reason = REASON,
) {
  return caller.mutation(api.branding.removeImage, {
    assetId,
    reason,
    version,
  });
}

function written({ t }: SampleRoles) {
  return t.run(async (ctx) => ({
    files: (await ctx.db.system.query("_storage").collect()).map((f) => f._id),
    assets: await ctx.db.query("brandingAssets").collect(),
    versions: await ctx.db.query(settingTable("branding")).collect(),
    audit: (await ctx.db.query("audit").collect()).filter(
      (row) => row.entityUuid === "branding",
    ),
  }));
}

async function expectRefusal(call: Promise<unknown>, message: string) {
  const error = await call.then(
    () => undefined,
    (thrown: unknown) => thrown,
  );
  expect(error).toBeInstanceOf(ConvexError);
  expect(error).toMatchObject({ data: message });
}

function getLogo({ t }: SampleRoles, version: string) {
  return t.fetch(`${PUBLIC_BRANDING_PATH}/logo/${version}`, { method: "GET" });
}

it("lets only system administrators remove an image, writing nothing otherwise", async () => {
  const roles = await seedSampleRoles();
  const { oldId } = await replacedLogo(roles);
  const before = await written(roles);
  for (const name of NOT_ADMINS)
    await expectRefusal(remove(roles[name], oldId, 2), ADMIN_ONLY);
  await expect(remove(roles.t, oldId, 2)).rejects.toThrow(NO_SESSION);
  expect(await written(roles)).toEqual(before);
});

it("refuses without a reason, writing nothing", async () => {
  const roles = await seedSampleRoles();
  const { oldId } = await replacedLogo(roles);
  const before = await written(roles);
  for (const blank of ["", "   "])
    await expectRefusal(remove(roles.root, oldId, 2, blank), NO_REASON);
  expect(await written(roles)).toEqual(before);
});

it("refuses to remove the current logo, icons or photo, writing nothing", async () => {
  const roles = await seedSampleRoles();
  const logo = await uploadLogo(roles, OLD_LOGO, 0);
  const icons = iconFiles(80);
  await roles.root.action(api.branding.upload, {
    kind: "icons",
    files: icons,
    version: 1,
    source: "white",
  });
  const iconsVersion = await iconSetVersion(
    await Promise.all(icons.map((f) => sha256Hex(f.bytes))),
  );
  const photo = pngOf(1280, 500, 400);
  await roles.root.action(api.branding.upload, {
    kind: "aircraftPhoto",
    files: [{ type: PNG, bytes: photo }],
    version: 2,
  });
  const photoVersion = assetVersionOf(await sha256Hex(photo));
  const before = await written(roles);
  for (const [kind, assetVersion] of [
    ["logo", logo],
    ["icons", iconsVersion],
    ["aircraftPhoto", photoVersion],
  ] as const)
    await expectRefusal(
      remove(roles.root, await assetIdOf(roles, kind, assetVersion), 3),
      IMAGE_IN_USE,
    );
  expect(await written(roles)).toEqual(before);
  expect((await getLogo(roles, logo)).status).toBe(200);
});

it("refuses a stale form, writing nothing", async () => {
  const roles = await seedSampleRoles();
  const { oldId } = await replacedLogo(roles);
  const before = await written(roles);
  await expectRefusal(remove(roles.root, oldId, 1), STALE_RECORD_MESSAGE);
  expect(await written(roles)).toEqual(before);
});

it("refuses a removal sent with the version of a list read before another change", async () => {
  const roles = await seedSampleRoles();
  const { oldId } = await replacedLogo(roles);
  const listed = await roles.root.query(api.branding.images, {});
  expect(listed.version).toBe(2);
  await roles.root.mutation(api.branding.command, {
    command: JSON.stringify({ kind: "accent", accent: "navy" }),
    version: listed.version,
  });
  const before = await written(roles);
  await expectRefusal(
    remove(roles.root, oldId, listed.version),
    STALE_RECORD_MESSAGE,
  );
  expect(await written(roles)).toEqual(before);
});

it("in one transaction: appends a version with the marker and an unchanged payload, deletes the file and its row, and audits branding.image_removed with the reason", async () => {
  const roles = await seedSampleRoles();
  const { old, current, oldId } = await replacedLogo(roles);
  const before = await written(roles);
  const oldRow = before.assets.find((row) => row._id === oldId)!;

  expect(await remove(roles.root, oldId, 2, `  ${REASON} `)).toEqual({
    version: 3,
  });

  const after = await written(roles);
  expect(after.files).toEqual(
    before.files.filter((id) => id !== oldRow.storageId),
  );
  expect(after.assets.map((row) => row._id)).toEqual(
    before.assets.filter((row) => row._id !== oldId).map((row) => row._id),
  );
  const marker = {
    assetId: oldId,
    kind: "logo",
    assetVersion: old,
    sha256: [oldRow.sha256],
  };
  expect(after.versions).toHaveLength(3);
  const [, replacing, removal] = after.versions;
  expect(removal).toMatchObject({
    version: 3,
    savedBy: roles.ids.root,
    reason: REASON,
  });
  expect(JSON.parse(removal.payload)).toEqual({
    ...JSON.parse(replacing.payload),
    removed: marker,
  });
  expect(JSON.parse(removal.payload).logo).toBe(current);
  const audit = after.audit.at(-1)!;
  expect(audit).toMatchObject({
    action: "branding.image_removed",
    actorId: roles.ids.root,
    reason: REASON,
  });
  expect(audit.programUuid).toBeUndefined();
  expect(JSON.parse(audit.after!)).toEqual({ removed: marker });
});

it("removes all four files of a replaced icon set", async () => {
  const roles = await seedSampleRoles();
  const first = iconFiles(80);
  for (const [files, version] of [
    [first, 0],
    [iconFiles(81), 1],
  ] as const)
    await roles.root.action(api.branding.upload, {
      kind: "icons",
      files,
      version,
      source: "white",
    });
  const shas = await Promise.all(first.map((f) => sha256Hex(f.bytes)));
  const setVersion = await iconSetVersion(shas);
  const before = await written(roles);
  const setRows = before.assets.filter((r) => r.assetVersion === setVersion);
  expect(setRows).toHaveLength(4);

  await remove(roles.root, setRows[2]._id, 2);

  const after = await written(roles);
  expect(after.assets).toHaveLength(4);
  expect(after.assets.some((r) => r.assetVersion === setVersion)).toBe(false);
  for (const row of setRows) expect(after.files).not.toContain(row.storageId);
  expect(after.files).toHaveLength(before.files.length - 4);
  const marker = JSON.parse(after.audit.at(-1)!.after!).removed;
  expect(marker).toEqual({
    assetId: setRows[2]._id,
    kind: "icons",
    assetVersion: setVersion,
    sha256: setRows.map((r) => r.sha256),
  });
  const response = await roles.t.fetch(
    `${PUBLIC_BRANDING_PATH}/icons/${setVersion}/192.png`,
    { method: "GET" },
  );
  expect(response.status).toBe(404);
});

it("GET /public/v1/branding/logo/<removed> answers 404 at once, and the current logo still 200", async () => {
  const roles = await seedSampleRoles();
  const { old, current, oldId } = await replacedLogo(roles);
  expect((await getLogo(roles, old)).status).toBe(200);
  await remove(roles.root, oldId, 2);
  expect((await getLogo(roles, old)).status).toBe(404);
  expect((await getLogo(roles, current)).status).toBe(200);
});

it("refuses a second removal of the same image, writing nothing", async () => {
  const roles = await seedSampleRoles();
  const { oldId } = await replacedLogo(roles);
  await remove(roles.root, oldId, 2);
  const before = await written(roles);
  await expectRefusal(remove(roles.root, oldId, 3), ALREADY_REMOVED);
  await expectRefusal(remove(roles.root, oldId, 2), ALREADY_REMOVED);
  expect(await written(roles)).toEqual(before);
});

it("refuses while the stored branding cannot be read, deleting nothing", async () => {
  const roles = await seedSampleRoles();
  const { oldId } = await replacedLogo(roles);
  await roles.t.run((ctx) =>
    ctx.db.insert(settingTable("branding"), {
      version: 3,
      savedAt: Date.now(),
      savedBy: roles.ids.root,
      payload: "not json",
    }),
  );
  const before = await written(roles);
  await expect(remove(roles.root, oldId, 3)).rejects.toThrow(
    "The stored branding setting, version 3, cannot be read.",
  );
  expect(await written(roles)).toEqual(before);
});

// An upload of the replaced image commits before the removal: the image is
// current again, so the removal is refused and its file stays served.
it("never removes an image an upload made current while the form was open", async () => {
  const roles = await seedSampleRoles();
  const { old, oldId } = await replacedLogo(roles);
  await uploadLogo(roles, OLD_LOGO, 2);

  await expectRefusal(remove(roles.root, oldId, 2), STALE_RECORD_MESSAGE);
  await expectRefusal(remove(roles.root, oldId, 3), IMAGE_IN_USE);

  expect((await getLogo(roles, old)).status).toBe(200);
  expect(JSON.parse((await written(roles)).versions[2].payload).logo).toBe(old);
});

// The upload stored its file before the removal and commits after it: the
// commit files the image afresh, so the logo it makes current is served.
it("keeps an upload of the removed image that commits after the removal", async () => {
  const roles = await seedSampleRoles();
  const { old, oldId } = await replacedLogo(roles);
  const sha256 = await sha256Hex(OLD_LOGO);
  const storageId = await roles.t.run((ctx) =>
    ctx.storage.store(new Blob([OLD_LOGO], { type: PNG })),
  );
  await remove(roles.root, oldId, 2);

  await roles.root.mutation(internal.branding.commitUpload, {
    kind: "logo",
    version: 3,
    assetVersion: old,
    images: [
      {
        storageId,
        sha256,
        contentType: PNG,
        bytes: OLD_LOGO.byteLength,
        width: 400,
        height: 100,
      },
    ],
  });

  const response = await getLogo(roles, old);
  expect(response.status).toBe(200);
  expect(new Uint8Array(await response.arrayBuffer())).toEqual(
    new Uint8Array(OLD_LOGO),
  );
  const { assets } = await written(roles);
  expect(assets.find((r) => r.assetVersion === old)?.storageId).toBe(storageId);
});

it("images() lists replaced and removed images, with names from users", async () => {
  const roles = await seedSampleRoles();
  const empty = await roles.root.query(api.branding.images, {});
  expect(empty).toEqual({
    version: 0,
    current: { accent: "cobalt" },
    replaced: [],
    removed: [],
    damaged: [],
    truncated: false,
  });
  const { old, current, oldId } = await replacedLogo(roles);
  const listed = await roles.root.query(api.branding.images, {});
  expect(listed.current).toEqual({ accent: "cobalt", logo: current });
  expect(listed.replaced).toEqual([
    {
      assetId: oldId,
      kind: "logo",
      assetVersion: old,
      uploadedAt: expect.any(Number),
      uploadedBy: "Root",
    },
  ]);

  await remove(roles.root, oldId, 2);
  const after = await roles.root.query(api.branding.images, {});
  expect(after.replaced).toEqual([]);
  expect(after.removed).toEqual([
    {
      kind: "logo",
      assetVersion: old,
      at: expect.any(Number),
      by: "Root",
      reason: REASON,
    },
  ]);
});

it("images() shows a version that cannot be read as damaged, and still lists the rest", async () => {
  const roles = await seedSampleRoles();
  const { oldId } = await replacedLogo(roles);
  await remove(roles.root, oldId, 2);
  await roles.t.run((ctx) =>
    ctx.db.insert(settingTable("branding"), {
      version: 4,
      savedAt: Date.now(),
      savedBy: roles.ids.root,
      payload: '{"accent":"RAW-SENTINEL"',
    }),
  );
  const listed = await roles.root.query(api.branding.images, {});
  expect(listed.damaged).toEqual([
    { version: 4, at: expect.any(Number), by: "Root" },
  ]);
  expect(listed.removed).toHaveLength(1);
  expect(listed.replaced).toEqual([]);
  expect(JSON.stringify(listed)).not.toContain("RAW-SENTINEL");
});

it("images() says when it held back rows older than the newest ASSET_ROWS_LISTED", async () => {
  const roles = await seedSampleRoles();
  const { oldId } = await replacedLogo(roles);
  const listed = () => roles.root.query(api.branding.images, {});
  expect((await listed()).truncated).toBe(false);
  await roles.t.run(async (ctx) => {
    const row = await ctx.db.get(oldId);
    const { _id, _creationTime, ...facts } = row!;
    for (let i = 0; i < ASSET_ROWS_LISTED - 1; i++)
      await ctx.db.insert("brandingAssets", {
        ...facts,
        assetVersion: i.toString(16).padStart(16, "0"),
      });
  });
  const held = await listed();
  expect(held.truncated).toBe(true);
  expect(held.replaced).toHaveLength(ASSET_ROWS_LISTED - 1);
});

it("lets only system administrators list the images", async () => {
  const roles = await seedSampleRoles();
  for (const name of NOT_ADMINS)
    await expectRefusal(roles[name].query(api.branding.images, {}), ADMIN_ONLY);
  await expect(roles.t.query(api.branding.images, {})).rejects.toThrow(
    NO_SESSION,
  );
});
