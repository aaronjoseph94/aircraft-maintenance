/**
 * Responsibility: Pins the simpler job card signoff on the server: new cards
 *   start Ready; a save and the technician's signoff date a card by the
 *   records time zone, and the server alone records whether it filled the
 *   date in; a save can keep that date as the person's, and can never set
 *   the mark; and every signing rule the server keeps refuses with its
 *   message and writes nothing.
 * Layer: Test. convex-test suite; never shipped in the build.
 * Dependencies: convex/taskCards, convex/operations, convex/collections,
 *   convex/schema, src/data/demo, src/domain (taskCards, workOrders,
 *   recordsTimeZone), tests/fixtures/taskCards.
 *
 * Another Flight Program's signature is pinned with the other cross-program
 * calls, in tenantIsolation.test.ts.
 */
import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { encode } from "./collections";
import { demoSnapshot } from "../src/data/demo";
import { midnightInZone } from "../src/domain/recordsTimeZone";
import { taskCardCommand } from "../tests/fixtures/taskCards";
import {
  taskCardDefaults,
  taskCardFieldsSchema,
  taskCardSchema,
  type TaskCard,
} from "../src/domain/taskCards";
import { workOrderSchema } from "../src/domain/workOrders";

const modules = import.meta.glob([
  "./**/*.ts",
  "./_generated/*.js",
  "!./**/*.test.ts",
  "!./**/*.d.ts",
]);
const PROGRAM = "demo-program";
const DAY_MS = 86_400_000;
// A records time zone behind UTC, so its late evening is already the next
// UTC day.
const RECORDS_ZONE = "America/Denver";
const HALF_HOUR_MS = 1_800_000;
// Sessions outlast the days a test moves the clock across.
const SESSION_MS = 7 * DAY_MS;
const [AIRCRAFT] = demoSnapshot().aircraft;
const INSPECTION = demoSnapshot().inspections[0].uuid;
const CARD = "00000000-0000-4000-8000-0000000000c1";
const ORDER = "00000000-0000-4000-8000-0000000000d1";
type Signoff = "technician" | "inspection";
type Client = "tech" | "inspector" | "certified" | "reader";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

/** Adds a signed-in member of the demo program with these permissions. */
async function seedMember(
  ctx: MutationCtx,
  name: string,
  permissions: ("read" | "maintenance")[],
  certifications: Doc<"users">["certifications"] = undefined,
) {
  const group = await ctx.db.insert("groups", {
    programUuid: PROGRAM,
    name,
    aircraftIds: [AIRCRAFT.uuid],
    permissions,
  });
  const user = await ctx.db.insert("users", {
    name,
    active: true,
    isAdmin: false,
    groupIds: [group],
    certifications,
  });
  const session = await ctx.db.insert("authSessions", {
    userId: user,
    expirationTime: Date.now() + SESSION_MS,
  });
  return { subject: `${user}|${session}` };
}

/** The demo program with two uncertificated maintainers, a mechanic and a
 * reader. */
async function seedProgram(ctx: MutationCtx) {
  const s = demoSnapshot();
  for (const a of s.aircraft) await ctx.db.insert("aircraft", a);
  await ctx.db.insert("programs", s.programs![0]);
  for (const i of s.inspections) await ctx.db.insert("inspections", i);
  return {
    tech: await seedMember(ctx, "Tech", ["read", "maintenance"]),
    inspector: await seedMember(ctx, "Inspector", ["read", "maintenance"]),
    certified: await seedMember(
      ctx,
      "Certified",
      ["read", "maintenance"],
      [{ kind: "mechanic", number: "M-1", issuedOn: "2020-01-01" }],
    ),
    reader: await seedMember(ctx, "Reader", ["read"]),
  };
}

/** A job card as a work-order copy is stored: Ready, undated. */
const storedCard = (patch: Partial<TaskCard>) =>
  taskCardSchema.parse({
    ...taskCardDefaults(AIRCRAFT.uuid),
    uuid: CARD,
    version: 1,
    cardNumber: "JC-1",
    title: "Replace the fuel filter",
    createdAt: 1,
    updatedAt: 1,
    createdBy: "seed",
    technicianSignoff: null,
    inspectionSignoff: null,
    stepSignoffs: {},
    ...patch,
  });

async function fixture() {
  const t = convexTest(schema, modules);
  const subjects = await t.run(seedProgram);
  const send = (as: Client, command: object) =>
    t.withIdentity(subjects[as]).mutation(api.taskCards.save, {
      programUuid: PROGRAM,
      payload: JSON.stringify(command),
    });
  const store = (patch: Partial<TaskCard> = {}) =>
    t.run(async (ctx) => {
      await ctx.db.insert("taskCards", encode("taskCards", storedCard(patch)));
    });
  const read = () =>
    t.run(async (ctx) => {
      const rows = await ctx.db.query("taskCards").collect();
      const cards = rows.map((row) =>
        taskCardSchema.parse(JSON.parse(row.payload)),
      );
      const audit = await ctx.db.query("audit").collect();
      return { card: cards.find((c) => c.uuid === CARD)!, cards, audit };
    });
  const sign = async (as: Client, kind: Signoff) =>
    send(as, {
      action: "sign",
      uuid: CARD,
      version: (await read()).card.version,
      kind,
    });
  return { t, send, store, read, sign };
}
type Fixture = Awaited<ReturnType<typeof fixture>>;

/** A closed work order for the card to sit on. */
function closedOrder() {
  const { registration, make, model, serial } = AIRCRAFT;
  return workOrderSchema.parse({
    uuid: ORDER,
    version: 1,
    number: "WO-1",
    aircraftUuid: AIRCRAFT.uuid,
    dateOpened: "2026-01-01",
    supervisor: "Chief inspector",
    scope: "Annual inspection",
    priority: "routine",
    status: "completed",
    completionDate: "2026-01-02",
    releaseOutcome: "Approved for return to service.",
    recordedAt: 1,
    createdBy: "seed",
    aircraft: {
      registration,
      make,
      model,
      serial,
      totalSeconds: 0,
      hobbs: 0,
      tach: 0,
      meter: "hobbs",
      cycles: 0,
    },
    componentReadings: [],
    tasks: [],
  });
}

// Just before midnight in the records time zone the UTC date, and the latest
// date anywhere, are already the next day.
function lateOn(date: string) {
  vi.stubEnv("RECORDS_TIME_ZONE", RECORDS_ZONE);
  const next = new Date(Date.parse(date) + DAY_MS).toISOString().slice(0, 10);
  vi.useFakeTimers({
    now: midnightInZone(RECORDS_ZONE, next) - HALF_HOUR_MS,
    toFake: ["Date"],
  });
}

describe("new job cards", () => {
  it("starts a card Ready, dated by the records time zone, and takes Draft", async () => {
    lateOn("2026-12-03");
    const { send, read } = await fixture();
    const ready = taskCardCommand();
    const draft = taskCardCommand();
    draft.fields.status = "draft";
    await send("tech", ready);
    await send("tech", draft);
    const { cards } = await read();
    expect(
      cards.map((c) => [c.status, c.completionDate, c.completionDateFilled]),
    ).toEqual([
      ["ready", "2026-12-03", true],
      ["draft", "2026-12-03", true],
    ]);
  });

  it("decides for itself whether it filled the date in, whatever a browser sends", async () => {
    const { send, read } = await fixture();
    const command = taskCardCommand();
    Object.assign(command.fields, {
      completionDate: "2026-11-20",
      completionDateFilled: true,
    });
    await send("tech", command);
    const [card] = (await read()).cards;
    expect(card.completionDate).toBe("2026-11-20");
    expect(card.completionDateFilled).toBeUndefined();
  });

  it("refuses a card that starts in any other status", async () => {
    const { send, read } = await fixture();
    const command = taskCardCommand();
    command.fields.status = "in-progress";
    await expect(send("tech", command)).rejects.toMatchObject({
      name: "ConvexError",
      data: "New job cards must start as Ready or Draft.",
    });
    expect((await read()).cards).toEqual([]);
  });
});

describe("signing a job card", () => {
  it("signs an undated Ready card in one call, dating it by the records time zone", async () => {
    lateOn("2026-12-03");
    const { store, read, sign } = await fixture();
    await store();
    await sign("tech", "technician");
    const { card, audit } = await read();
    expect(card).toMatchObject({
      version: 2,
      completionDate: "2026-12-03",
      completionDateFilled: true,
      technicianSignoff: { name: "Tech" },
    });
    expect(audit.map((row) => row.action)).toEqual(["taskCard.sign"]);
    expect(JSON.parse(audit[0].before!).completionDate).toBe("");
    expect(JSON.parse(audit[0].after!)).toEqual(card);
  });

  it("brings a date it filled in up to the day the technician signs", async () => {
    lateOn("2026-12-01");
    const { store, read, sign } = await fixture();
    await store({ completionDate: "2026-12-01", completionDateFilled: true });
    lateOn("2026-12-03");
    await sign("tech", "technician");
    expect((await read()).card).toMatchObject({
      completionDate: "2026-12-03",
      completionDateFilled: true,
    });
  });

  it("keeps a date a person entered when the technician signs", async () => {
    const { store, read, sign } = await fixture();
    await store({
      completionDate: "2026-11-20",
      technicianSignoff: { userId: "someone", name: "Someone", at: 1 },
    });
    await sign("tech", "technician");
    const { card } = await read();
    expect(card).toMatchObject({
      completionDate: "2026-11-20",
      technicianSignoff: { name: "Tech" },
    });
    expect(card.completionDateFilled).toBeUndefined();
  });

  it("keeps a signed card's date when another technician signs again", async () => {
    lateOn("2026-12-01");
    const { store, read, sign } = await fixture();
    await store();
    await sign("tech", "technician");
    lateOn("2026-12-05");
    await sign("inspector", "technician");
    expect((await read()).card).toMatchObject({
      version: 3,
      completionDate: "2026-12-01",
      completionDateFilled: true,
      technicianSignoff: { name: "Inspector" },
    });
  });

  // Each rule the design keeps, refused by the server whatever the screen
  // allowed: the message, and nothing written.
  const refusals: [
    string,
    Client,
    Signoff,
    (f: Fixture) => Promise<unknown>,
  ][] = [
    [
      "Sign the work-order job card, not the reusable template.",
      "tech",
      "technician",
      (f) => f.store({ inspectionUuid: INSPECTION, status: "draft" }),
    ],
    [
      "Make the task ready before signing.",
      "tech",
      "technician",
      (f) => f.store({ status: "draft" }),
    ],
    [
      "Enter a completion date (today or earlier) before signing or completing this job card.",
      "tech",
      "technician",
      (f) => f.store({ completionDate: "9999-12-31" }),
    ],
    [
      "Technician signoff is required before inspection signoff.",
      "inspector",
      "inspection",
      (f) => f.store(),
    ],
    [
      "Inspection signoff must be by a different person than the technician.",
      "tech",
      "inspection",
      async (f) => {
        await f.store();
        await f.sign("tech", "technician");
      },
    ],
    [
      "Add your certificate type and number under My certifications to sign as inspector.",
      "inspector",
      "inspection",
      async (f) => {
        await f.store();
        await f.sign("tech", "technician");
      },
    ],
    [
      // As the base refused it: only imported or older records are undated.
      "Enter a completion date (today or earlier) before signing or completing this job card.",
      "certified",
      "inspection",
      (f) =>
        f.store({
          technicianSignoff: { userId: "someone", name: "Someone", at: 1 },
        }),
    ],
    [
      // Before the inspector's own checks (here, no certificate), as the base.
      "Enter a completion date (today or earlier) before signing or completing this job card.",
      "inspector",
      "inspection",
      (f) =>
        f.store({
          technicianSignoff: { userId: "someone", name: "Someone", at: 1 },
        }),
    ],
    [
      "Job card maintenance access denied.",
      "reader",
      "technician",
      (f) => f.store(),
    ],
    [
      "Set this completed job card back to Ready before signing it.",
      "tech",
      "technician",
      async (f) => {
        await f.t.run((ctx) =>
          ctx.db.insert("workOrders", encode("workOrders", closedOrder())),
        );
        await f.store({ workOrderUuid: ORDER, status: "completed" });
      },
    ],
    [
      "Set this canceled job card back to Ready before signing it.",
      "tech",
      "inspection",
      (f) => f.store({ status: "canceled" }),
    ],
  ];

  it.each(refusals)("refuses: %s", async (message, as, kind, arrange) => {
    const f = await fixture();
    await arrange(f);
    const before = await f.read();
    await expect(f.sign(as, kind)).rejects.toMatchObject({
      name: "ConvexError",
      data: message,
    });
    expect(await f.read()).toEqual(before);
  });
});

describe("keeping the date the server filled in", () => {
  const FILLED = {
    completionDate: "2026-12-01",
    completionDateFilled: true,
  } as const;
  const SIGNED = { userId: "someone", name: "Someone", at: 1 };
  /** Stores the card dated 1 Dec by the server, as read on 3 Dec. */
  async function filledCard(patch: Partial<TaskCard> = {}) {
    lateOn("2026-12-03");
    const f = await fixture();
    await f.store({ ...FILLED, ...patch });
    // Saves the stored card as its form sends it, with these changes.
    const save = async (fields: object, extra: object = {}) => {
      const { card } = await f.read();
      await f.send("tech", {
        action: "save",
        uuid: CARD,
        version: card.version,
        fields: { ...taskCardFieldsSchema.parse(card), ...fields },
        ...extra,
      });
      return f.read();
    };
    return { ...f, save };
  }

  it("stores the date as the person's, logs the mark going, and leaves it at signoff", async () => {
    const { save, sign, read } = await filledCard();
    const { card, audit } = await save({}, { keepCompletionDate: true });
    expect(card.completionDate).toBe(FILLED.completionDate);
    expect(card.completionDateFilled).toBeUndefined();
    expect(audit.map((row) => row.action)).toEqual(["taskCard.save"]);
    expect(JSON.parse(audit[0].before!)).toMatchObject(FILLED);
    expect(JSON.parse(audit[0].after!)).toEqual(card);
    await sign("tech", "technician");
    const signed = (await read()).card;
    expect(signed).toMatchObject({
      completionDate: FILLED.completionDate,
      technicianSignoff: { name: "Tech" },
    });
    expect(signed.completionDateFilled).toBeUndefined();
  });

  it("keeps both signoffs, since the date itself does not change", async () => {
    const signoffs = { technicianSignoff: SIGNED, inspectionSignoff: SIGNED };
    const { save } = await filledCard(signoffs);
    const { card } = await save({}, { keepCompletionDate: true });
    expect(card).toMatchObject({ ...signoffs, version: 2 });
    expect(card.completionDateFilled).toBeUndefined();
  });

  it("only ever removes the mark: false and a blank date change nothing, and no payload sets it", async () => {
    const { save } = await filledCard();
    const unkept = await save({}, { keepCompletionDate: false });
    expect(unkept.card).toMatchObject(FILLED);
    const blank = await save(
      { completionDate: "" },
      { keepCompletionDate: true },
    );
    expect(blank.card).toMatchObject({
      completionDate: "2026-12-03",
      completionDateFilled: true,
    });
    const marked = await save(
      { completionDateFilled: true },
      { keepCompletionDate: true },
    );
    expect(marked.card.completionDate).toBe("2026-12-03");
    expect(marked.card.completionDateFilled).toBeUndefined();
  });
});
