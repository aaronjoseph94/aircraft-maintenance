/**
 * Responsibility: Pins who the server tells of low stock in the daily digest
 *   (each program's administrators, for their own program's lots only), that
 *   a lot that stays low is listed once, and that restoring it ends the alert
 *   so a later fall is sent again.
 * Layer: Test. convex-test suite with a stubbed email provider; never
 *   shipped in the build.
 * Dependencies: convex/alerts.ts (sendDigests), convex/memberships.ts,
 *   convex/schema.ts, src/domain/management.ts (Stock), src/data/demo.ts.
 */
import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { internal } from "./_generated/api";
import schema from "./schema";
import { demoSnapshot } from "../src/data/demo";
import type { Stock } from "../src/domain/management";
import type { Permission } from "../src/domain/model";

const modules = import.meta.glob([
  "./**/*.ts",
  "./_generated/*.js",
  "!./**/*.test.ts",
  "!./**/*.d.ts",
]);
const OUR_LOT = "Oil filter needs replenishment";
const THEIR_LOT = "Spark plug needs replenishment";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

/**
 * Seeds the demo program and a second one, each with a shelf and one lot
 * below its minimum. Members, all opted in to the digest: each program's
 * administrator, and a maintenance member and a pilot of the demo program.
 */
async function fixture() {
  const t = convexTest(schema, modules);
  const lots = await t.run(async (ctx) => {
    const program = demoSnapshot().programs![0];
    await ctx.db.insert("programs", program);
    await ctx.db.insert("programs", {
      ...program,
      uuid: "other-program",
      name: "Other program",
    });
    const member = async (
      name: string,
      permissions: Permission[],
      programUuid = "demo-program",
      programAdmin = false,
    ) => {
      const groupId = await ctx.db.insert("groups", {
        programUuid,
        name: name + " group",
        programAdmin,
        aircraftIds: [],
        permissions: ["read", ...permissions],
      });
      await ctx.db.insert("users", {
        name,
        email: name.replaceAll(" ", ".").toLowerCase() + "@example.test",
        active: true,
        isAdmin: false,
        emailAlerts: true,
        groupIds: [groupId],
        activeProgramUuid: programUuid,
      });
    };
    await member("Program Admin", [], "demo-program", true);
    await member("Other Admin", [], "other-program", true);
    await member("Shop Mechanic", ["maintenance"]);
    await member("Line Pilot", ["flight"]);
    const store = async (record: Stock | ShelfRecord, programUuid: string) => {
      const id = await ctx.db.insert("management", {
        programUuid,
        uuid: record.uuid,
        kind: record.kind,
        payload: JSON.stringify(record),
      });
      return id;
    };
    await store(shelf("shelf", "demo-program"), "demo-program");
    await store(shelf("far-shelf", "other-program"), "other-program");
    await store(lot("far-lot", "far-shelf", "Spark plug", 0), "other-program");
    return {
      ours: await store(lot("lot", "shelf", "Oil filter", 1), "demo-program"),
    };
  });
  await t.mutation(internal.memberships.backfill, {});
  const setQuantity = (quantity: number) =>
    t.run(async (ctx) => {
      await ctx.db.patch(lots.ours, {
        payload: JSON.stringify(lot("lot", "shelf", "Oil filter", quantity)),
      });
    });
  const digest = async () => {
    const request = stubResend();
    await t.action(internal.alerts.sendDigests, {});
    return emailsOf(request);
  };
  return { t, setQuantity, digest };
}

interface ShelfRecord {
  kind: "location";
  uuid: string;
  version: number;
  programUuid: string;
  name: string;
  address: string;
  contact: string;
}

function shelf(uuid: string, programUuid: string): ShelfRecord {
  return {
    kind: "location",
    uuid,
    version: 1,
    programUuid,
    name: uuid,
    address: "",
    contact: "",
  };
}

function lot(
  uuid: string,
  locationUuid: string,
  description: string,
  quantity: number,
): Stock {
  return {
    kind: "stock",
    uuid,
    version: 1,
    partNumber: uuid.toUpperCase(),
    description,
    alternates: "",
    category: "part",
    condition: "new",
    locationUuid,
    quantity,
    minimum: 2,
  };
}

function stubResend() {
  vi.stubEnv("RESEND_API_KEY", "re_test");
  vi.stubEnv("RESEND_FROM", "Maintenance Records <alerts@example.test>");
  vi.stubEnv("SITE_URL", "https://app.example.test");
  const request = vi
    .fn<typeof fetch>()
    .mockImplementation(
      async () => new Response(JSON.stringify({ id: "1" }), { status: 200 }),
    );
  vi.stubGlobal("fetch", request);
  return request;
}

// Each email as recipient and text.
function emailsOf(request: ReturnType<typeof stubResend>) {
  return request.mock.calls.map(([, init]) => {
    const body = JSON.parse(String(init?.body));
    return { to: String(body.to[0]), text: String(body.text) };
  });
}

// Who was emailed `title`, sorted.
const toldOf = (emails: { to: string; text: string }[], title: string) =>
  emails
    .filter((e) => e.text.includes(title))
    .map((e) => e.to)
    .sort();

describe("low-stock alerts in the digest", () => {
  it("tells each program's administrators of their own lots only", async () => {
    const { digest } = await fixture();
    const emails = await digest();
    expect(toldOf(emails, OUR_LOT)).toEqual(["program.admin@example.test"]);
    expect(toldOf(emails, THEIR_LOT)).toEqual(["other.admin@example.test"]);
  });

  it("lists a lot that stays low once, however its count moves", async () => {
    const { digest, setQuantity } = await fixture();
    await digest();
    await setQuantity(0);
    expect(toldOf(await digest(), OUR_LOT)).toEqual([]);
  });

  it("ends the alert once restored, so a later fall is sent again", async () => {
    const { digest, setQuantity } = await fixture();
    await digest();
    await setQuantity(5);
    expect(toldOf(await digest(), OUR_LOT)).toEqual([]);
    await setQuantity(2);
    expect(toldOf(await digest(), OUR_LOT)).toEqual([
      "program.admin@example.test",
    ]);
  });
});
