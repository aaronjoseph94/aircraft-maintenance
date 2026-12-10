/**
 * Responsibility: Pins the demo's branding images and administrators'
 *   record against the server's rules: who may, the byte checks, the
 *   versions by content, one change-log row per real change, the images
 *   kept as data URLs every view can show, and the damaged flag.
 * Layer: Test. Vitest suite with fake IndexedDB; never shipped in the build.
 * Dependencies: src/data/store.ts (the demo workspace), ./local, ./demo,
 *   src/domain (branding, brandingImages, model, rejection),
 *   tests/fixtures/brandImages.ts, tests/fixtures/retiredBoardGroups.ts.
 */
import "fake-indexeddb/auto";
import { expect, it, vi } from "vitest";
import { readSnapshot, saveSnapshot } from "./local";
import { demoSnapshot, withDemoRole } from "./demo";
import { DEFAULT_BRANDING } from "../domain/branding";
import {
  assetVersionOf,
  ICON_SET,
  iconSetVersion,
  sha256Hex,
} from "../domain/brandingImages";
import type { Snapshot } from "../domain/model";
import { STALE_RECORD_MESSAGE } from "../domain/rejection";
import { pngOf, textFile, webpFileOf } from "../../tests/fixtures/brandImages";
import { withRetiredBoardMember } from "../../tests/fixtures/retiredBoardGroups";

const ADMIN_ONLY = "Administrator permission required.";

// A demo workspace over its own copy of the seed, online.
async function demo(namespace: string, edit: (s: Snapshot) => void = () => {}) {
  vi.stubGlobal("navigator", { onLine: true });
  const seed = demoSnapshot();
  edit(seed);
  await saveSnapshot(namespace + ":all", seed);
  const { useWorkspace } = await import("./store");
  await useWorkspace.getState().initialize(namespace, true);
  useWorkspace.setState({ online: true });
  return {
    backend: useWorkspace.getState().backend!,
    stored: async () => (await readSnapshot(namespace + ":all"))!,
    view: () => useWorkspace.getState().snapshot!,
  };
}

function png(bytes: ArrayBuffer, name = "logo.png") {
  return new File([bytes], name, { type: "image/png" });
}

const icons = () =>
  ICON_SET.map(({ file, size }) => png(pngOf(size, size, 64 + size), file));

it("uploads a logo in the demo by the server's rules, kept as a data URL", async () => {
  const { backend, stored, view } = await demo("demo-logo");
  const bytes = pngOf(300, 100);
  const logo = assetVersionOf(await sha256Hex(bytes));
  expect(
    await backend.uploadBrandingImages({
      kind: "logo",
      files: [png(bytes)],
      version: 0,
    }),
  ).toEqual({ version: 1 });
  const s = await stored();
  expect(s.settingVersions?.branding?.[0].payload).toBe(
    JSON.stringify({ accent: "cobalt", logo }),
  );
  expect(s.audit[0]).toMatchObject({
    action: "branding.logo_updated",
    entityUuid: "branding",
    actorId: s.user.id,
  });
  expect(JSON.parse(s.audit[0].after!)).toEqual({
    logo,
    images: [
      {
        sha256: await sha256Hex(bytes),
        contentType: "image/png",
        bytes: bytes.byteLength,
        width: 300,
        height: 100,
      },
    ],
  });
  const url = `data:image/png;base64,${Buffer.from(bytes).toString("base64")}`;
  expect(s.brandingFiles).toEqual([{ kind: "logo", assetVersion: logo, url }]);
  expect(view().brandingFiles).toEqual(s.brandingFiles);
  expect(view().installProfile?.branding).toEqual({ accent: "cobalt", logo });
});

it("writes nothing for the logo already in place, and refuses a stale form", async () => {
  const { backend, stored } = await demo("demo-logo-again");
  const file = png(pngOf(300, 100));
  await backend.uploadBrandingImages({
    kind: "logo",
    files: [file],
    version: 0,
  });
  const before = await stored();
  expect(
    await backend.uploadBrandingImages({
      kind: "logo",
      files: [file],
      version: 1,
    }),
  ).toEqual({ version: 1 });
  // The version is checked first, so even the image already in place is
  // refused from a stale form.
  for (const files of [[file], [png(pngOf(200, 100))]])
    await expect(
      backend.uploadBrandingImages({ kind: "logo", files, version: 0 }),
    ).rejects.toThrow(STALE_RECORD_MESSAGE);
  const after = await stored();
  expect(after.settingVersions).toEqual(before.settingVersions);
  expect(after.brandingFiles).toEqual(before.brandingFiles);
});

// Every view carries the snapshot and every change rewrites it, so a
// replaced image is dropped; the change log keeps its SHA-256.
it("keeps one copy of the current images of each kind", async () => {
  const { backend, stored } = await demo("demo-logo-replaced");
  const second = pngOf(200, 100);
  await backend.uploadBrandingImages({
    kind: "logo",
    files: [png(pngOf(300, 100))],
    version: 0,
  });
  await backend.uploadBrandingImages({
    kind: "icons",
    files: icons(),
    version: 1,
    source: "white",
  });
  await backend.uploadBrandingImages({
    kind: "logo",
    files: [png(second)],
    version: 2,
  });
  const logo = assetVersionOf(await sha256Hex(second));
  const kept = (await stored()).brandingFiles ?? [];
  expect(kept.filter((f) => f.kind === "logo")).toEqual([
    {
      kind: "logo",
      assetVersion: logo,
      url: `data:image/png;base64,${Buffer.from(second).toString("base64")}`,
    },
  ]);
  expect(kept.filter((f) => f.kind === "icons")).toHaveLength(ICON_SET.length);
});

it("uploads an icon set by its set version and background", async () => {
  const { backend, stored } = await demo("demo-icons");
  const files = icons();
  const shas = await Promise.all(
    files.map(async (f) => sha256Hex(await f.arrayBuffer())),
  );
  const version = await iconSetVersion(shas);
  await expect(
    backend.uploadBrandingImages({ kind: "icons", files, version: 0 }),
  ).rejects.toThrow("Choose a background for the icons.");
  await backend.uploadBrandingImages({
    kind: "icons",
    files,
    version: 0,
    source: "accent",
  });
  const s = await stored();
  expect(s.audit[0].action).toBe("branding.icons_updated");
  expect(JSON.parse(s.settingVersions!.branding![0].payload)).toEqual({
    accent: "cobalt",
    icons: { version, source: "accent" },
  });
  expect(s.brandingFiles?.map((f) => [f.kind, f.assetVersion, f.file])).toEqual(
    ICON_SET.map(({ file }) => ["icons", version, file]),
  );
});

it("puts a WebP default aircraft photo in place by the server's rules, and returns to the bundled one", async () => {
  const { backend, stored, view } = await demo("demo-photo");
  const bytes = webpFileOf("VP8 ", 1280, 500);
  const photo = assetVersionOf(await sha256Hex(bytes));
  const file = new File([bytes], "aircraft.webp", { type: "image/webp" });
  await expect(
    backend.uploadBrandingImages({
      kind: "aircraftPhoto",
      files: [new File([webpFileOf("VP8 ", 1280, 501)], "x.webp", file)],
      version: 0,
    }),
  ).rejects.toThrow("The photo must be 1280 × 500 pixels.");
  expect(
    await backend.uploadBrandingImages({
      kind: "aircraftPhoto",
      files: [file],
      version: 0,
    }),
  ).toEqual({ version: 1 });
  const s = await stored();
  expect(JSON.parse(s.audit[0].after!)).toEqual({
    aircraftPhoto: photo,
    images: [
      {
        sha256: await sha256Hex(bytes),
        contentType: "image/webp",
        bytes: bytes.byteLength,
        width: 1280,
        height: 500,
      },
    ],
  });
  const url = `data:image/webp;base64,${Buffer.from(bytes).toString("base64")}`;
  expect(s.brandingFiles).toEqual([
    { kind: "aircraftPhoto", assetVersion: photo, url },
  ]);
  expect(view().installProfile?.branding).toEqual({
    accent: "cobalt",
    aircraftPhoto: photo,
  });
  await backend.branding({
    command: { kind: "defaultAircraftPhoto" },
    version: 1,
  });
  expect((await stored()).audit.map((row) => row.action).sort()).toEqual([
    "branding.aircraft_photo_reset",
    "branding.aircraft_photo_updated",
  ]);
  expect(view().installProfile?.branding).toEqual(DEFAULT_BRANDING);
});

it("refuses what the server refuses, storing nothing", async () => {
  const { backend, stored } = await demo("demo-logo-refused");
  const before = await stored();
  const refusals: [File[], string][] = [
    [
      [png(textFile("<svg xmlns='http://www.w3.org/2000/svg'/>"))],
      "This file's contents do not match its type. Choose a PNG file.",
    ],
    [[png(pngOf(2000, 10))], "The logo must be at most 1024 pixels"],
    [[png(pngOf(10, 10, 1_048_577))], "Choose a logo of 1 MiB or less."],
  ];
  for (const [files, message] of refusals)
    await expect(
      backend.uploadBrandingImages({ kind: "logo", files, version: 0 }),
    ).rejects.toThrow(message);
  const after = await stored();
  expect(after.settingVersions).toEqual(before.settingVersions);
  expect(after.brandingFiles).toBeUndefined();
});

it.each([
  [
    "a member who is not an administrator",
    (seed: Snapshot) => {
      seed.user = { ...seed.user, isAdmin: false };
    },
  ],
  [
    "the owner view",
    (seed: Snapshot) => Object.assign(seed, withDemoRole(seed, "owner")),
  ],
  [
    "a member whose only group is a retired board group that stores administrator rights",
    (seed: Snapshot) => Object.assign(seed, withRetiredBoardMember(seed, "B2")),
  ],
])(
  "refuses the demo's branding upload and record to %s",
  async (label, edit) => {
    const { backend, stored } = await demo(`demo-logo-${label}`, edit);
    const before = await stored();
    await expect(
      backend.uploadBrandingImages({
        kind: "logo",
        files: [png(textFile("not checked first"))],
        version: 0,
      }),
    ).rejects.toThrow(ADMIN_ONLY);
    await expect(backend.brandingRecord()).rejects.toThrow(ADMIN_ONLY);
    expect(await stored()).toEqual(before);
  },
);

it("reads the demo's branding record, damaged or not, as the server does", async () => {
  const { backend } = await demo("demo-branding-record");
  expect(await backend.brandingRecord()).toEqual({
    value: DEFAULT_BRANDING,
    version: 0,
    damaged: false,
  });
  const damaged = await demo("demo-branding-record-damaged", (seed) => {
    seed.settingVersions = {
      branding: [
        { version: 2, savedAt: 1, savedBy: "x", payload: '{"RAW-SENTINEL"' },
      ],
    };
  });
  const record = await damaged.backend.brandingRecord();
  expect(record).toEqual({
    value: DEFAULT_BRANDING,
    version: 2,
    damaged: true,
  });
  expect(JSON.stringify(record)).not.toContain("SENTINEL");
});

const REASON = "Shows a person who asked to be taken out";

// Two logos, the first replaced by the second: versions 1 and 2.
async function replacedLogo(
  backend: Awaited<ReturnType<typeof demo>>["backend"],
) {
  const first = pngOf(300, 100);
  await backend.uploadBrandingImages({
    kind: "logo",
    files: [png(first)],
    version: 0,
  });
  await backend.uploadBrandingImages({
    kind: "logo",
    files: [png(pngOf(400, 100))],
    version: 1,
  });
  const listed = await backend.brandingImages();
  return { old: assetVersionOf(await sha256Hex(first)), listed };
}

it("lists a replaced logo and removes it as the server does, keeping a marker", async () => {
  const { backend, stored, view } = await demo("demo-remove");
  const { old, listed } = await replacedLogo(backend);
  const s0 = await stored();
  const name = s0.members.find((m) => m.id === s0.user.id)!.name;
  expect(listed.replaced).toEqual([
    {
      assetId: expect.any(String),
      kind: "logo",
      assetVersion: old,
      uploadedAt: expect.any(Number),
      uploadedBy: name,
    },
  ]);
  const { assetId } = listed.replaced[0];

  expect(
    await backend.removeBrandingImage({
      assetId,
      reason: ` ${REASON} `,
      version: 2,
    }),
  ).toEqual({ version: 3 });

  const s = await stored();
  const marker = {
    assetId,
    kind: "logo",
    assetVersion: old,
    sha256: [expect.any(String)],
  };
  const [removal, replacing] = s.settingVersions!.branding!;
  expect(removal).toMatchObject({ version: 3, reason: REASON });
  expect(JSON.parse(removal.payload)).toEqual({
    ...JSON.parse(replacing.payload),
    removed: marker,
  });
  expect(s.audit[0]).toMatchObject({
    action: "branding.image_removed",
    entityUuid: "branding",
    actorId: s.user.id,
    reason: REASON,
  });
  expect(JSON.parse(s.audit[0].after!)).toEqual({ removed: marker });
  expect(view().installProfile?.branding).not.toHaveProperty("removed");
  // Uploaders are named only to system administrators, never in a view.
  expect(view()).not.toHaveProperty("brandingAssets");
  const after = await backend.brandingImages();
  expect(after.replaced).toEqual([]);
  expect(after.removed).toEqual([
    {
      kind: "logo",
      assetVersion: old,
      at: expect.any(Number),
      by: name,
      reason: REASON,
    },
  ]);
});

it("refuses what the server refuses when removing, writing nothing", async () => {
  const { backend, stored } = await demo("demo-remove-refused");
  const { listed } = await replacedLogo(backend);
  const { assetId } = listed.replaced[0];
  const before = await stored();
  await expect(
    backend.removeBrandingImage({ assetId, reason: "  ", version: 2 }),
  ).rejects.toThrow("Enter a reason.");
  await expect(
    backend.removeBrandingImage({ assetId, reason: REASON, version: 1 }),
  ).rejects.toThrow(STALE_RECORD_MESSAGE);
  await expect(
    backend.removeBrandingImage({
      assetId: "nothing",
      reason: REASON,
      version: 2,
    }),
  ).rejects.toThrow("This image was already removed.");
  expect(await stored()).toEqual(before);
});

it("refuses the current logo, and a second removal of the same image", async () => {
  const { backend, stored } = await demo("demo-remove-in-use");
  const { listed } = await replacedLogo(backend);
  const current = (await stored()).brandingAssets!.find(
    (a) => a.id !== listed.replaced[0].assetId,
  )!;
  await expect(
    backend.removeBrandingImage({
      assetId: current.id,
      reason: REASON,
      version: 2,
    }),
  ).rejects.toThrow(
    "This image is in use. Replace it or return to the standard one first.",
  );
  const { assetId } = listed.replaced[0];
  await backend.removeBrandingImage({ assetId, reason: REASON, version: 2 });
  await expect(
    backend.removeBrandingImage({ assetId, reason: REASON, version: 3 }),
  ).rejects.toThrow("This image was already removed.");
});

// The server checks the version before the image, so a stale form names
// itself rather than the image it no longer describes.
it("refuses a stale removal as stale before checking the image is in use", async () => {
  const { backend, stored } = await demo("demo-remove-stale-first");
  const { listed } = await replacedLogo(backend);
  expect(listed.version).toBe(2);
  const current = (await stored()).brandingAssets!.find(
    (a) => a.id !== listed.replaced[0].assetId,
  )!;
  const before = await stored();
  await expect(
    backend.removeBrandingImage({
      assetId: current.id,
      reason: REASON,
      version: 1,
    }),
  ).rejects.toThrow(STALE_RECORD_MESSAGE);
  expect(await stored()).toEqual(before);
});

it("lets only system administrators list or remove images", async () => {
  const { backend } = await demo("demo-remove-admin", (s) =>
    Object.assign(s, withDemoRole(s, "owner")),
  );
  await expect(backend.brandingImages()).rejects.toThrow(ADMIN_ONLY);
  await expect(
    backend.removeBrandingImage({ assetId: "a", reason: REASON, version: 0 }),
  ).rejects.toThrow(ADMIN_ONLY);
});
