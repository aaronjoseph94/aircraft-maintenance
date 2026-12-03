/**
 * Responsibility: Pins the public branding route: only the allow-list, for
 *   anyone, whatever is stored, with deliberate headers, and no other path
 *   served under the public prefix (the image routes have their own suite).
 * Layer: Test. convex-test suite; never shipped in the build.
 * Dependencies: convex/publicHttp.ts, convex/_generated, src/domain
 *   (settingVersions), tests/fixtures/sampleRoles.ts.
 */
import { afterEach, expect, it, vi } from "vitest";
import { api } from "./_generated/api";
import { PUBLIC_BRANDING_PATH } from "./publicHttp";
import { publicBrandingSchema } from "../src/domain/branding";
import { settingTable } from "../src/domain/settingVersions";
import {
  seedSampleRoles,
  type SampleRoles,
} from "../tests/fixtures/sampleRoles";

const ALLOW_LIST = [
  "schemaVersion",
  "name",
  "shortName",
  "accent",
  "logo",
  "icons",
  "aircraftPhoto",
];
const LOGO = "0123456789abcdef";
const ICONS = "fedcba9876543210";
const PHOTO = "00112233445566ff";
const REASON = "Rebrand REASON-SENTINEL";
// Every stored field but the names carries text the body must never hold.
const ADDRESS = {
  addressName: "Main ADDRESSNAME-SENTINEL",
  organization: "Skyline COMPANY-SENTINEL LLC",
  street: "1 STREET-SENTINEL Way",
  street2: "Hangar STREET2-SENTINEL",
  city: "CITY-SENTINEL",
  region: "REGION-SENTINEL",
  postalCode: "POSTCODE-SENTINEL",
  country: "COUNTRY-SENTINEL",
  contactName: "Pat CONTACT-SENTINEL",
  email: "pat@email-sentinel.example",
  phone: "+1 316 555 0199",
};
const ORGANIZATION = {
  name: "Skyline Aviation",
  shortName: "Skyline",
  website: "https://website-sentinel.example",
  certificateNumber: "CERT-SENTINEL",
  address: ADDRESS,
};
const PRIVATE_TEXT = [
  ...Object.values(ADDRESS),
  ORGANIZATION.website,
  "website-sentinel",
  ORGANIZATION.certificateNumber,
  REASON,
  "REASON-SENTINEL",
  "0199",
];

afterEach(() => {
  vi.restoreAllMocks();
});

function insertRow(
  { t, ids }: SampleRoles,
  key: "branding" | "organization",
  payload: string,
  savedAt = Date.now(),
) {
  return t.run((ctx) =>
    ctx.db.insert(settingTable(key), {
      version: 1,
      savedAt,
      savedBy: ids.root,
      reason: REASON,
      payload,
    }),
  );
}

async function readPublic(t: SampleRoles["t"], path = PUBLIC_BRANDING_PATH) {
  const response = await t.fetch(path, { method: "GET" });
  return { response, text: await response.text() };
}

it("GET /public/v1/branding answers only the allow-list", async () => {
  const roles = await seedSampleRoles();
  await roles.root.mutation(api.organization.save, {
    organization: JSON.stringify(ORGANIZATION),
    version: 0,
    reason: REASON,
  });
  await insertRow(
    roles,
    "branding",
    JSON.stringify({
      accent: "plum",
      logo: LOGO,
      icons: { version: ICONS, source: "accent" },
      aircraftPhoto: PHOTO,
    }),
  );
  const { response, text } = await readPublic(roles.t);
  expect(response.status).toBe(200);
  const body: unknown = JSON.parse(text);
  expect(body).toEqual({
    schemaVersion: 1,
    name: "Skyline Aviation",
    shortName: "Skyline",
    accent: "plum",
    logo: { version: LOGO },
    icons: { version: ICONS },
    aircraftPhoto: { version: PHOTO },
  });
  expect(ALLOW_LIST).toEqual(expect.arrayContaining(Object.keys(body!)));
  const savedAt = await roles.t.run(async (ctx) =>
    (await ctx.db.query(settingTable("organization")).collect()).map((row) =>
      String(row.savedAt),
    ),
  );
  for (const secret of [
    ...PRIVATE_TEXT,
    ...savedAt,
    "source",
    "savedAt",
    roles.ids.root,
  ])
    expect(text, secret).not.toContain(secret);
});

it("answers the defaults with no rows", async () => {
  const roles = await seedSampleRoles();
  const { response, text } = await readPublic(roles.t);
  expect(response.status).toBe(200);
  expect(JSON.parse(text)).toEqual({ schemaVersion: 1, accent: "cobalt" });
});

it("answers the defaults for damaged rows, never their payloads", async () => {
  const roles = await seedSampleRoles();
  vi.spyOn(console, "error").mockImplementation(() => {});
  await insertRow(roles, "branding", '{"accent":"RAW-SENTINEL"');
  await insertRow(roles, "organization", '{"name":"ORG-SENTINEL"');
  const { response, text } = await readPublic(roles.t);
  expect(response.status).toBe(200);
  expect(JSON.parse(text)).toEqual({ schemaVersion: 1, accent: "cobalt" });
});

// The Worker's edge cache is the only cache, so a change shows within its
// minute, and the body is never sniffed or framed as a page.
it("answers JSON that no browser or proxy keeps, sniffs or shares", async () => {
  const roles = await seedSampleRoles();
  const { response } = await readPublic(roles.t);
  expect(Object.fromEntries(response.headers)).toEqual({
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "content-security-policy": "default-src 'none'",
  });
});

it("gives a signed-in caller the same answer as anyone", async () => {
  const roles = await seedSampleRoles();
  await roles.root.mutation(api.organization.save, {
    organization: JSON.stringify(ORGANIZATION),
    version: 0,
  });
  const anyone = await readPublic(roles.t);
  const signedIn = await roles.root.fetch(PUBLIC_BRANDING_PATH, {
    method: "GET",
  });
  expect(await signedIn.text()).toBe(anyone.text);
});

it("serves no other path under the public prefix, and the branding to GET only", async () => {
  const roles = await seedSampleRoles();
  for (const path of [
    `${PUBLIC_BRANDING_PATH}/`,
    `${PUBLIC_BRANDING_PATH}/logo/${LOGO}`,
    `${PUBLIC_BRANDING_PATH}.json`,
    "/public/v1/organization",
    "/public/v1/",
  ])
    expect((await readPublic(roles.t, path)).response.status, path).toBe(404);
  for (const method of ["POST", "PUT", "DELETE", "PATCH"]) {
    const response = await roles.t.fetch(PUBLIC_BRANDING_PATH, { method });
    expect(response.status, method).not.toBe(200);
  }
});

// Nothing the caller sends changes the answer: the route reads no query,
// header or body.
it("ignores a query string and request headers", async () => {
  const roles = await seedSampleRoles();
  const plain = await readPublic(roles.t);
  const probed = await roles.t.fetch(
    `${PUBLIC_BRANDING_PATH}?fields=address&debug=1`,
    { method: "GET", headers: { Accept: "text/html", Cookie: "x=1" } },
  );
  expect(probed.status).toBe(200);
  expect(await probed.text()).toBe(plain.text);
});

// A broken allow-list fails the route rather than answering: whatever the
// failure says about stored values stays in the server's log.
it("fails with a body that holds nothing stored when the allow-list breaks", async () => {
  const roles = await seedSampleRoles();
  await roles.root.mutation(api.organization.save, {
    organization: JSON.stringify(ORGANIZATION),
    version: 0,
    reason: REASON,
  });
  vi.spyOn(publicBrandingSchema, "parse").mockImplementation(() => {
    throw new Error(`Unexpected field: ${JSON.stringify(ORGANIZATION)}`);
  });
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const { response, text } = await readPublic(roles.t);
  expect(response.status).toBe(500);
  expect(JSON.parse(text)).toEqual({ error: "Branding is unavailable." });
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(response.headers.get("x-content-type-options")).toBe("nosniff");
  expect(log).toHaveBeenCalledWith("Public branding could not be built.");
  const logged = JSON.stringify(log.mock.calls);
  for (const secret of PRIVATE_TEXT) {
    expect(text, secret).not.toContain(secret);
    expect(logged, secret).not.toContain(secret);
  }
});

// Anyone can call the route directly, past the Worker's cache, so a damaged
// row must not write a log line per request.
it("logs each damaged row once however often anyone asks", async () => {
  const roles = await seedSampleRoles();
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const savedAt = Date.now() + 1;
  await insertRow(roles, "branding", '{"accent":', savedAt);
  await insertRow(roles, "organization", '{"name":', savedAt);
  for (let request = 0; request < 3; request++) await readPublic(roles.t);
  expect(log.mock.calls).toEqual([
    ["Stored setting cannot be read.", { key: "organization", version: 1 }],
    ["Stored setting cannot be read.", { key: "branding", version: 1 }],
  ]);
});
