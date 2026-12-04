/**
 * Responsibility: Pins the public branding image routes: a stored logo or
 *   icon served by its version, always typed as the image it was checked to
 *   be, with headers that keep it from being read as a page, and 404 for
 *   anything else.
 * Layer: Test. convex-test suite; never shipped in the build.
 * Dependencies: convex/publicHttp.ts, convex/_generated, src/domain
 *   (brandingImages), tests/fixtures (sampleRoles, brandImages).
 */
import { expect, it } from "vitest";
import { api } from "./_generated/api";
import { PUBLIC_BRANDING_PATH } from "./publicHttp";
import {
  assetVersionOf,
  ICON_SET,
  iconSetVersion,
  sha256Hex,
} from "../src/domain/brandingImages";
import {
  pngHtmlPolyglot,
  pngOf,
  webpFileOf,
} from "../tests/fixtures/brandImages";
import {
  seedSampleRoles,
  type SampleRoles,
} from "../tests/fixtures/sampleRoles";

const PNG = "image/png";
const IMAGE_HEADERS = {
  "content-type": PNG,
  "cache-control": "public, max-age=300",
  "x-content-type-options": "nosniff",
  "content-security-policy": "default-src 'none'",
};

async function uploadLogo(roles: SampleRoles, bytes: ArrayBuffer) {
  await roles.root.action(api.branding.upload, {
    kind: "logo",
    files: [{ type: PNG, bytes }],
    version: 0,
  });
  return assetVersionOf(await sha256Hex(bytes));
}

async function uploadIcons(roles: SampleRoles, version: number) {
  const files = ICON_SET.map(({ size }) => ({
    type: PNG,
    bytes: pngOf(size, size, 90),
  }));
  await roles.root.action(api.branding.upload, {
    kind: "icons",
    files,
    version,
    source: "white",
  });
  const shas = await Promise.all(files.map((f) => sha256Hex(f.bytes)));
  return { files, version: await iconSetVersion(shas) };
}

function get(roles: SampleRoles, path: string) {
  return roles.t.fetch(`${PUBLIC_BRANDING_PATH}/${path}`, { method: "GET" });
}

async function bytesOf(response: Response) {
  return new Uint8Array(await response.arrayBuffer());
}

it("serves a stored logo by its version with image/png, nosniff, default-src 'none' and max-age=300", async () => {
  const roles = await seedSampleRoles();
  const bytes = pngOf(300, 120, 200);
  const version = await uploadLogo(roles, bytes);
  const response = await get(roles, `logo/${version}`);
  expect(response.status).toBe(200);
  expect(Object.fromEntries(response.headers)).toMatchObject(IMAGE_HEADERS);
  expect(response.headers.get("set-cookie")).toBeNull();
  expect(await bytesOf(response)).toEqual(new Uint8Array(bytes));
});

it("serves each icon of a set by the set's version and its file name", async () => {
  const roles = await seedSampleRoles();
  const icons = await uploadIcons(roles, 0);
  for (const [i, { file }] of ICON_SET.entries()) {
    const response = await get(roles, `icons/${icons.version}/${file}`);
    expect(response.status, file).toBe(200);
    expect(Object.fromEntries(response.headers)).toMatchObject(IMAGE_HEADERS);
    expect(await bytesOf(response)).toEqual(
      new Uint8Array(icons.files[i].bytes),
    );
  }
});

it("serves the default aircraft photo by its version, typed as it was checked", async () => {
  const roles = await seedSampleRoles();
  const files = [
    { type: "image/webp", bytes: webpFileOf("VP8L", 1280, 500, 300) },
    { type: PNG, bytes: pngOf(1280, 500, 200) },
  ];
  for (const [version, file] of files.entries()) {
    await roles.root.action(api.branding.upload, {
      kind: "aircraftPhoto",
      files: [file],
      version,
    });
    const photo = assetVersionOf(await sha256Hex(file.bytes));
    const response = await get(roles, `aircraft-photo/${photo}`);
    expect(response.status).toBe(200);
    expect(Object.fromEntries(response.headers)).toMatchObject({
      ...IMAGE_HEADERS,
      "content-type": file.type,
    });
    expect(await bytesOf(response)).toEqual(new Uint8Array(file.bytes));
    expect((await get(roles, `logo/${photo}`)).status).toBe(404);
    expect((await get(roles, `aircraft-photo/${photo}/x`)).status).toBe(404);
  }
});

it("answers 404 for an unknown version or a mismatched kind or file", async () => {
  const roles = await seedSampleRoles();
  const logo = await uploadLogo(roles, pngOf(64, 64));
  const icons = await uploadIcons(roles, 1);
  for (const path of [
    "",
    "logo",
    `logo/${"0".repeat(16)}`,
    `logo/${icons.version}`,
    `logo/${logo}/192.png`,
    `logo/${logo.toUpperCase()}`,
    `logo/${logo}0`,
    `icons/${logo}/192.png`,
    `icons/${icons.version}`,
    `icons/${icons.version}/`,
    `icons/${icons.version}/favicon.png`,
    `icons/${icons.version}/192.png/x`,
    `logo/${logo}/x/y`,
    `icons/${icons.version}/..%2f192.png`,
    `aircraft-photo/${logo}`,
    `aircraftPhoto/${logo}`,
    `LOGO/${logo}`,
  ]) {
    const response = await get(roles, path);
    expect(response.status, path).toBe(404);
    expect(response.headers.get("content-type"), path).not.toBe(PNG);
    expect(response.headers.get("x-content-type-options"), path).toBe(
      "nosniff",
    );
  }
});

it("serves images to GET only", async () => {
  const roles = await seedSampleRoles();
  const logo = await uploadLogo(roles, pngOf(64, 64));
  for (const method of ["POST", "PUT", "DELETE", "PATCH"]) {
    const response = await roles.t.fetch(
      `${PUBLIC_BRANDING_PATH}/logo/${logo}`,
      { method },
    );
    expect(response.status, method).not.toBe(200);
  }
});

// The checks read only the header, so a page hidden after a valid one is
// stored; it must still reach the browser as an image it will not run.
it("serves a polyglot that passed the checks as image/png, never as a page", async () => {
  const roles = await seedSampleRoles();
  const version = await uploadLogo(roles, pngHtmlPolyglot(64, 64));
  const response = await get(roles, `logo/${version}`);
  expect(response.status).toBe(200);
  expect(Object.fromEntries(response.headers)).toMatchObject(IMAGE_HEADERS);
});

it("keeps serving a replaced logo, which old PDFs and devices still name", async () => {
  const roles = await seedSampleRoles();
  const first = await uploadLogo(roles, pngOf(64, 64));
  await roles.root.action(api.branding.upload, {
    kind: "logo",
    files: [{ type: PNG, bytes: pngOf(80, 80) }],
    version: 1,
  });
  expect((await get(roles, `logo/${first}`)).status).toBe(200);
});
