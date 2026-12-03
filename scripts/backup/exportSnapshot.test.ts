/**
 * Responsibility: Pins how an export is decoded for the records copy: damaged
 *   payload rows are left out of the snapshot and listed in order, a
 *   damaged label row still gets its label, the organization is read
 *   from its newest row without its contact person, the records time zone
 *   is read with its changes, and sealed or setup tables are never read.
 * Layer: Test. Vitest suite (Node); never shipped in the build.
 * Dependencies: scripts/backup/exportSnapshot.ts, ./exportFixture, fflate.
 */
// @vitest-environment node
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { afterAll, beforeAll, expect, it } from "vitest";
import { fixtureExport } from "./exportFixture";
import {
  readExportRecordsSettings,
  readExportSnapshot,
} from "./exportSnapshot";

const now = Date.now();
const files = unzipSync(fixtureExport(now).zip);
let dir: string;

beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "export-snapshot-"));
});
afterAll(() => rm(dir, { recursive: true, force: true }));

function documents(table: string): Record<string, unknown>[] {
  return strFromU8(files[`${table}/documents.jsonl`])
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
}

type Tables = Record<string, Record<string, unknown>[]>;

async function exportWith(tables: Tables, raw: Record<string, string> = {}) {
  const zip = path.join(dir, `${crypto.randomUUID()}.zip`);
  const edited = { ...files };
  for (const [table, docs] of Object.entries(tables))
    edited[`${table}/documents.jsonl`] = strToU8(
      docs.map((d) => JSON.stringify(d)).join("\n") + "\n",
    );
  for (const [table, text] of Object.entries(raw))
    edited[`${table}/documents.jsonl`] = strToU8(text);
  await writeFile(zip, zipSync(edited));
  return zip;
}

async function read(tables: Tables) {
  return readExportSnapshot(await exportWith(tables), now);
}

async function readZone(tables: Tables) {
  return readExportRecordsSettings(await exportWith(tables));
}

it("leaves damaged rows out and lists them in collection, then row, order", async () => {
  const stock = documents("management");
  const ads = documents("airworthiness");
  const uuid = (d: Record<string, unknown>) =>
    (JSON.parse(String(d.payload)) as { uuid: string }).uuid;
  const lost = [uuid(stock[1]), uuid(stock[2])];
  stock[1].payload = "{";
  stock[2].payload = JSON.stringify({ kind: "stock" });
  delete ads[0].payload;
  const { snapshot, damaged } = await read({
    airworthiness: ads,
    management: stock,
  });
  expect(damaged).toEqual([
    {
      collection: "management",
      payload: { kind: "text", text: "{" },
      issues: [],
    },
    {
      collection: "management",
      payload: { kind: "json", value: { kind: "stock" } },
      issues: expect.arrayContaining([
        { path: ["uuid"], message: expect.any(String) },
      ]),
    },
    { collection: "airworthiness", payload: { kind: "missing" }, issues: [] },
  ]);
  expect(snapshot.management).toHaveLength(stock.length - 2);
  expect(snapshot.management!.map((r) => r.uuid)).not.toContain(lost[0]);
  expect(snapshot.management!.map((r) => r.uuid)).not.toContain(lost[1]);
  expect(snapshot.airworthiness).toHaveLength(ads.length - 1);
});

it("names a checklist whose payload is not JSON without its name", async () => {
  const { labels, damaged } = await read({
    checklists: [{ uuid: "list-1", payload: "{" }],
  });
  expect(labels).toContainEqual(["list-1", "Checklist: "]);
  expect(damaged).toEqual([]);
});

const CONTACT = {
  contactName: "Dana Contact-Sentinel",
  email: "contact-sentinel@example.com",
  phone: "+1 555 010 9999",
};
const organizationRow = (version: number, name: string) => ({
  version,
  savedAt: 1,
  savedBy: "saver-sentinel",
  reason: "reason-sentinel",
  payload: JSON.stringify({
    name,
    certificateNumber: "SKY123",
    address: { street: "1 Hangar Way", city: "Denver", ...CONTACT },
  }),
});

it("reads the organization row with the highest version, as its public identity", async () => {
  const result = await read({
    organizationVersions: [
      organizationRow(1, "First"),
      organizationRow(3, "Skyline"),
      organizationRow(2, "Second"),
    ],
    setupCode: [{ codeHash: "setup-sentinel", openedAt: 1, expiresAt: 2 }],
  });
  expect(result.snapshot.installProfile?.organization).toMatchObject({
    name: "Skyline",
    certificateNumber: "SKY123",
    address: { street: "1 Hangar Way", city: "Denver" },
  });
  expect(result.damagedSettings).toEqual([]);
  const text = JSON.stringify(result.snapshot);
  for (const secret of [
    ...Object.values(CONTACT),
    "saver-sentinel",
    "reason-sentinel",
    "setup-sentinel",
  ])
    expect(text).not.toContain(secret);
});

it("reads no organization from an export without one", async () => {
  const { snapshot, damagedSettings } = await read({});
  expect(snapshot.installProfile?.organization).toBeNull();
  expect(damagedSettings).toEqual([]);
});

it("lists a damaged newest organization row by key and version, without throwing", async () => {
  const { snapshot, damagedSettings } = await read({
    organizationVersions: [
      organizationRow(1, "Skyline"),
      { version: 2, payload: "{" },
    ],
  });
  expect(snapshot.installProfile?.organization).toBeNull();
  expect(damagedSettings).toEqual([{ key: "organization", version: 2 }]);
});

it("skips an organization row whose version is not a number", async () => {
  const { snapshot, damagedSettings } = await read({
    organizationVersions: [
      organizationRow(1, "Skyline"),
      { ...organizationRow(2, "Garbled"), version: "two" },
    ],
  });
  expect(snapshot.installProfile?.organization?.name).toBe("Skyline");
  expect(damagedSettings).toEqual([]);
});

const zoneRow = (
  version: number,
  savedBy: string,
  payload: Record<string, unknown> | string,
  reason = "",
) => ({
  version,
  savedAt: Date.UTC(2026, 10, version),
  savedBy,
  reason,
  payload: typeof payload === "string" ? payload : JSON.stringify(payload),
});
const adopted = zoneRow(
  1,
  "system",
  { timeZone: "America/New_York", confirmed: false },
  "Adopted the default; RECORDS_TIME_ZONE was not set.",
);

it("reads the records time zone and its changes newest first, naming each saver", async () => {
  const [admin] = documents("users");
  const changed = zoneRow(
    2,
    String(admin._id),
    {
      timeZone: "America/Chicago",
      confirmed: true,
      previousTimeZone: "America/New_York",
    },
    "Base moved to Texas",
  );
  const records = await readZone({
    recordsTimeZoneVersions: [changed, adopted],
  });
  expect(records?.timeZone).toEqual({
    zone: "America/Chicago",
    source: "stored",
    confirmed: true,
    damaged: false,
    moreChanges: false,
    changes: [
      {
        kind: "changed",
        from: "America/New_York",
        to: "America/Chicago",
        at: changed.savedAt,
        by: admin.name,
        reason: "Base moved to Texas",
      },
      {
        kind: "adopted",
        to: "America/New_York",
        at: adopted.savedAt,
        by: "the system",
        reason: adopted.reason,
      },
    ],
  });
});

it("reads no records settings from an export without a zone row", async () => {
  expect(await readZone({ recordsTimeZoneVersions: [] })).toBeUndefined();
});

it("reads a damaged newest zone row as the default and lists it by version", async () => {
  const tables = {
    recordsTimeZoneVersions: [adopted, zoneRow(2, "system", "{zone-sentinel")],
  };
  const records = await readZone(tables);
  expect(records?.timeZone).toMatchObject({
    zone: "America/New_York",
    source: "default",
    confirmed: false,
    damaged: true,
  });
  expect(JSON.stringify(records)).not.toContain("zone-sentinel");
  const { damagedSettings } = await read(tables);
  expect(damagedSettings).toEqual([{ key: "recordsTimeZone", version: 2 }]);
});

it("never reads sealed, setup or other settings tables", async () => {
  // A table the readers decompressed would throw on its broken JSON.
  const unreadable = Object.fromEntries(
    [
      "faaCredentials",
      "emailSettings",
      "setupCode",
      "authAccounts",
      "defaultCurrencyVersions",
      "brandingVersions",
      "privacyNoticeVersions",
    ].map((table) => [table, "{not json\n"]),
  );
  const zip = await exportWith({}, unreadable);
  const { snapshot } = await readExportSnapshot(zip, now);
  expect(snapshot.members.length).toBeGreaterThan(0);
  expect((await readExportRecordsSettings(zip))?.timeZone.zone).toBe(
    "America/New_York",
  );
});
