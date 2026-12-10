/**
 * Responsibility: Pins Ask AI's admission and ledger: the order of the nine
 *   admission checks and that a refusal spends no rate-limit use, the
 *   per-person hourly and daily limits, the monthly cap (below, at, over,
 *   and $0), and the metering of each call into a row per month, Flight
 *   Program and person at its model's prices, rounded up, and the signal
 *   that a question must stop, and that what members may read about Ask AI
 *   being on agrees with what admission lets through.
 * Layer: Test. convex-test suite; never shipped in the build.
 * Dependencies: convex/assistantUsage.ts, convex/_generated, src/domain
 *   (assistantCap, assistantSettings), tests/fixtures (assistantWorld,
 *   trackingWorld).
 *
 * Each admission refusal is pinned by its exact text, with every later check
 * also failing, so a reordered check changes the message and fails a test.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { api, internal } from "./_generated/api";
import {
  admit as admitFunction,
  record as recordFunction,
} from "./assistantUsage";
import { DAY, HOUR } from "./rateLimits";
import { sealSecret } from "./secrets";
import { ASSISTANT_SECRET } from "./assistantStore";
import { capMonth, capUsedUpMessage } from "../src/domain/assistantCap";
import {
  ASSISTANT_BASE_URL_MESSAGE,
  ASSISTANT_OFF_MESSAGE,
  DEFAULT_ASSISTANT_SETTINGS,
  type AssistantSettings,
} from "../src/domain/assistantSettings";
import { defaultAssistantModel } from "../src/domain/assistantProviders";
import type { Permission } from "../src/domain/model";
import {
  ASK_KEY,
  SESSION_REFUSAL,
  saveAssistantKey,
  saveAssistantSettings,
  switchAssistantOn,
} from "../tests/fixtures/assistantWorld";
import {
  OTHER_PROGRAM,
  PROGRAM,
  restoreWorld,
  seedTrackingWorld,
  type Role,
  type TrackingWorld,
} from "../tests/fixtures/trackingWorld";

const QUESTION = "Which aircraft are due?";
const QUESTION_MESSAGE = "Ask a question of up to 2,000 characters.";
const HISTORY_MESSAGE = "Ask AI takes up to 3 earlier questions and answers.";
const NO_PROGRAM = "Flight Program permission denied.";
const WRONG_PROGRAM =
  "Flight Program changed. Reopen the form in the correct program.";
const OWNER_READ_ONLY = "Aircraft owner access is read-only.";
const BOARD_READ_ONLY = "Board access is read-only.";
const ROLE_REFUSALS = [NO_PROGRAM, OWNER_READ_ONLY, BOARD_READ_ONLY];
const ALL_ROLES: Role[] = [
  "admin",
  "pilot",
  "untracked",
  "owner",
  "board",
  "outsider",
];
// The limits written out, so changing one fails a test.
const HOURLY_LIMIT = 20;
const DAILY_LIMIT = 100;
const HOUR_MESSAGE =
  "You've asked Ask AI 20 questions this hour. Try again later.";
const DAY_MESSAGE =
  "You've asked Ask AI 100 questions today. Try again tomorrow.";
const MICROS_PER_DOLLAR = 1_000_000;
const MAX_QUESTION_LENGTH = 2000;
const MAX_HISTORY_ANSWER_LENGTH = 4000;
const EMOJI = "\u{1F600}";
// Default prices are $4 and $20 a million tokens.
const COST_1000_IN_100_OUT = 1000 * 4 + 100 * 20;

/** The model a question was admitted with and the prices typed for it. */
type AdmittedModel = Pick<
  AssistantSettings,
  "model" | "inputUsdPerMillion" | "outputUsdPerMillion"
>;

let world: TrackingWorld;

beforeEach(async () => {
  world = await seedTrackingWorld();
});
afterEach(restoreWorld);

type Turn = { question: string; answer: string };
type Asker = { programUuid?: string; question?: string; history?: Turn[] };

const TURN: Turn = {
  question: "Which aircraft are grounded?",
  answer: "N206MA, for a pump.",
};
const FOUR_TURNS = [TURN, TURN, TURN, TURN];
const THREE_AT_THE_LIMITS: Turn[] = Array.from({ length: 3 }, () => ({
  question: "q".repeat(MAX_QUESTION_LENGTH),
  answer: "a".repeat(MAX_HISTORY_ANSWER_LENGTH),
}));

const admit = (role: Role, asker: Asker = {}) =>
  world.as(role).mutation(internal.assistantUsage.admit, {
    programUuid: PROGRAM,
    question: QUESTION,
    ...asker,
  });

const rateRows = () =>
  world.t.run((ctx) => ctx.db.query("rateLimits").collect());
const ledger = () =>
  world.t.run((ctx) => ctx.db.query("assistantUsage").collect());
const month = () => capMonth(Date.now());

function setRate(role: Role, scope: "hour" | "day", count: number) {
  const windowMs = scope === "hour" ? HOUR : DAY;
  return world.t.run((ctx) =>
    ctx.db.insert("rateLimits", {
      key: `assistant:${scope}:${world.ids[role].userId}`,
      windowStart: Date.now() - (Date.now() % windowMs),
      count,
    }),
  );
}

function addSpend(
  costMicros: number,
  changes: Partial<{ month: string; programUuid: string }> = {},
) {
  return world.t.run((ctx) =>
    ctx.db.insert("assistantUsage", {
      month: month(),
      programUuid: OTHER_PROGRAM,
      userId: "someone-else",
      calls: 1,
      inputTokens: 0,
      outputTokens: 0,
      costMicros,
      ...changes,
    }),
  );
}

// A row the form would refuse (a plain-http root), with a key sealed for it,
// as one written behind the app's back would be.
async function seedUnsafeRoot() {
  const baseUrl = "http://llm.example-llm.com/v1";
  const settings: AssistantSettings = {
    ...DEFAULT_ASSISTANT_SETTINGS,
    enabled: true,
    provider: "other",
    baseUrl,
    model: "test-model",
  };
  await world.t.run(async (ctx) =>
    ctx.db.insert("assistantSettings", {
      settings,
      key: await sealSecret(ASK_KEY, ASSISTANT_SECRET),
      keyProvider: "other",
      keyBaseUrl: baseUrl,
      updatedAt: Date.now(),
    }),
  );
}

// A person with no group, or with one group in `programUuid` that gives only
// `permissions`, and, with `ownerIn`, also an aircraft-owner group there. They
// work in `activeProgramUuid`, which is `programUuid` unless given.
async function newPerson(fields: {
  isAdmin?: boolean;
  programUuid?: string;
  permissions?: Permission[];
  ownerIn?: string;
  activeProgramUuid?: string;
}) {
  const ids = await world.t.run(async (ctx) => {
    const group = (programUuid: string, extra: { owner?: boolean }) =>
      ctx.db.insert("groups", {
        programUuid,
        name: "newcomer group",
        aircraftIds: [],
        permissions: extra.owner ? ["read"] : (fields.permissions ?? []),
        ...extra,
      });
    const groupIds = [
      ...(fields.permissions
        ? [await group(fields.programUuid ?? PROGRAM, {})]
        : []),
      ...(fields.ownerIn ? [await group(fields.ownerIn, { owner: true })] : []),
    ];
    const userId = await ctx.db.insert("users", {
      active: true,
      isAdmin: fields.isAdmin === true,
      name: "newcomer",
      email: "newcomer@example.test",
      groupIds,
      activeProgramUuid: fields.activeProgramUuid ?? fields.programUuid,
    });
    const session = await ctx.db.insert("authSessions", {
      userId,
      expirationTime: Date.now() + DAY,
    });
    return { userId, subject: `${userId}|${session}` };
  });
  return world.t.withIdentity({ subject: ids.subject });
}

describe("admission", () => {
  it("admits, counts the question and hands the action what it needs", async () => {
    await switchAssistantOn(world);
    const admission = await admit("pilot", { question: `  ${QUESTION} ` });
    expect(admission).toMatchObject({
      userId: world.ids.pilot.userId,
      programUuid: PROGRAM,
      month: month(),
      question: QUESTION,
      baseUrl: "https://api.anthropic.com",
      settings: { enabled: true, provider: "anthropic" },
    });
    expect(admission.today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(admission.sealedKey).toMatch(/^enc:v2:/);
    const counts = (await rateRows()).map((r) => [r.key, r.count]);
    expect(counts).toEqual([
      [`assistant:hour:${world.ids.pilot.userId}`, 1],
      [`assistant:day:${world.ids.pilot.userId}`, 1],
    ]);
  });

  it("takes a question of 2,000 characters and refuses 2,001", async () => {
    await switchAssistantOn(world);
    await admit("pilot", { question: "q".repeat(MAX_QUESTION_LENGTH) });
    await expect(
      admit("pilot", { question: "q".repeat(MAX_QUESTION_LENGTH + 1) }),
    ).rejects.toThrow(QUESTION_MESSAGE);
  });

  it("counts a question's characters as the request is sent: two for an emoji", async () => {
    await switchAssistantOn(world);
    const emoji = "\u{1F600}";
    await admit("pilot", { question: emoji.repeat(MAX_QUESTION_LENGTH / 2) });
    await expect(
      admit("pilot", { question: "q".repeat(MAX_QUESTION_LENGTH - 1) + emoji }),
    ).rejects.toThrow(QUESTION_MESSAGE);
    await expect(
      admit("pilot", { question: emoji.repeat(MAX_QUESTION_LENGTH) }),
    ).rejects.toThrow(QUESTION_MESSAGE);
  });

  it("counts a system administrator with no program under no program", async () => {
    await switchAssistantOn(world);
    await world.t.run((ctx) =>
      ctx.db.patch(world.ids.admin.userId, { activeProgramUuid: "" }),
    );
    const admission = await world
      .as("admin")
      .mutation(internal.assistantUsage.admit, { question: QUESTION });
    expect(admission.programUuid).toBe("");
  });

  it("refuses a system administrator who names a program other than their active one", async () => {
    await switchAssistantOn(world);
    await expect(
      admit("admin", { programUuid: OTHER_PROGRAM }),
    ).rejects.toThrow(WRONG_PROGRAM);
    await world.t.run((ctx) =>
      ctx.db.patch(world.ids.admin.userId, { activeProgramUuid: "" }),
    );
    await expect(admit("admin", { programUuid: PROGRAM })).rejects.toThrow(
      WRONG_PROGRAM,
    );
    expect(await rateRows()).toEqual([]);
  });

  it("refuses a person with no Flight Program", async () => {
    await switchAssistantOn(world);
    const person = await newPerson({});
    await expect(
      person.mutation(internal.assistantUsage.admit, { question: QUESTION }),
    ).rejects.toThrow(NO_PROGRAM);
  });

  it("registers admit and record as internal, so no client can call them", () => {
    expect([admitFunction.isInternal, recordFunction.isInternal]).toEqual([
      true,
      true,
    ]);
  });
});

describe("the earlier turns of a chat", () => {
  beforeEach(() => switchAssistantOn(world));

  it.each<[string, Turn[] | undefined, Turn[]]>([
    ["none", undefined, []],
    ["an empty list", [], []],
    ["one turn", [TURN], [TURN]],
    ["three turns at the limits", THREE_AT_THE_LIMITS, THREE_AT_THE_LIMITS],
    [
      "an emoji answer of exactly 4,000 characters",
      [{ ...TURN, answer: EMOJI.repeat(MAX_HISTORY_ANSWER_LENGTH / 2) }],
      [{ ...TURN, answer: EMOJI.repeat(MAX_HISTORY_ANSWER_LENGTH / 2) }],
    ],
  ])(
    "admits %s and hands the action what it takes",
    async (_what, history, taken) => {
      const admission = await admit("pilot", { history });
      expect(admission.history).toEqual(taken);
      expect((await rateRows()).map((r) => r.count)).toEqual([1, 1]);
    },
  );

  it("hands the action the turns trimmed, as it does the question", async () => {
    const admission = await admit("pilot", {
      history: [
        { question: `  ${TURN.question}\n`, answer: ` ${TURN.answer} ` },
      ],
    });
    expect(admission.history).toEqual([TURN]);
  });

  it.each<[string, Turn[]]>([
    ["a fourth turn", FOUR_TURNS],
    [
      "a question of 2,001 characters",
      [{ ...TURN, question: "q".repeat(MAX_QUESTION_LENGTH + 1) }],
    ],
    [
      "an answer of 4,001 characters",
      [{ ...TURN, answer: "a".repeat(MAX_HISTORY_ANSWER_LENGTH + 1) }],
    ],
    [
      "an answer of 3,999 letters and an emoji, 4,001 characters",
      [
        {
          ...TURN,
          answer: "a".repeat(MAX_HISTORY_ANSWER_LENGTH - 1) + EMOJI,
        },
      ],
    ],
    [
      "an answer of 4,000 emoji, 8,000 characters",
      [{ ...TURN, answer: EMOJI.repeat(MAX_HISTORY_ANSWER_LENGTH) }],
    ],
    [
      "a question of 1,999 letters and an emoji, 2,001 characters",
      [
        {
          ...TURN,
          question: "q".repeat(MAX_QUESTION_LENGTH - 1) + EMOJI,
        },
      ],
    ],
    ["an empty question", [{ ...TURN, question: "" }]],
    ["a whitespace question", [{ ...TURN, question: " \n\t" }]],
    ["an empty answer", [{ ...TURN, answer: "" }]],
    ["a whitespace answer", [{ ...TURN, answer: "   " }]],
  ])("refuses %s with one text, and counts nothing", async (_what, history) => {
    await expect(admit("pilot", { history })).rejects.toThrow(HISTORY_MESSAGE);
    expect(await rateRows()).toEqual([]);
    expect(await ledger()).toEqual([]);
  });

  // The argument validator refuses these before admit runs, so the text is
  // the platform's: only the field it names is matched.
  it.each<[string, object, RegExp]>([
    ["a turn without its answer", { question: TURN.question }, /`answer`/],
    ["a turn without its question", { answer: TURN.answer }, /`question`/],
    ["a turn with a field of its own", { ...TURN, role: "system" }, /`role`/],
    ["a turn whose answer is not text", { ...TURN, answer: 7 }, /`string`/],
  ])("refuses %s and counts nothing", async (_what, malformed, field) => {
    const history = [malformed] as unknown as Turn[];
    const refusal = admit("pilot", { history });
    await expect(refusal).rejects.toThrow(field);
    await expect(refusal).rejects.not.toThrow(HISTORY_MESSAGE);
    expect(await rateRows()).toEqual([]);
    expect(await ledger()).toEqual([]);
  });

  it("spends no use on a refused history: the 20th question of the hour still gets in", async () => {
    await setRate("pilot", "hour", HOURLY_LIMIT - 1);
    await expect(admit("pilot", { history: FOUR_TURNS })).rejects.toThrow(
      HISTORY_MESSAGE,
    );
    await expect(admit("pilot")).resolves.toBeDefined();
    await expect(admit("pilot")).rejects.toThrow(HOUR_MESSAGE);
  });

  it("spends no use on a refused history: the 100th question of the day still gets in", async () => {
    await setRate("pilot", "day", DAILY_LIMIT - 1);
    await expect(admit("pilot", { history: FOUR_TURNS })).rejects.toThrow(
      HISTORY_MESSAGE,
    );
    await expect(admit("pilot")).resolves.toBeDefined();
    await expect(admit("pilot")).rejects.toThrow(DAY_MESSAGE);
  });
});

describe("the order of the admission checks", () => {
  // Every later check fails too: Ask AI is off, the month is spent and the
  // person has used their hour. The first failing check decides the message.
  async function everythingElseFails() {
    await addSpend(MICROS_PER_DOLLAR * 1000);
    await setRate("pilot", "hour", HOURLY_LIMIT);
  }

  async function expectRefusedWithoutSpendingAUse(
    refusal: () => Promise<unknown>,
    message: string,
  ) {
    const before = await rateRows();
    await expect(refusal()).rejects.toThrow(message);
    expect(await rateRows()).toEqual(before);
  }

  it("1. needs an active session before anything else", async () => {
    await everythingElseFails();
    await expect(
      world.t.mutation(internal.assistantUsage.admit, {
        programUuid: OTHER_PROGRAM,
        question: " ",
      }),
    ).rejects.toThrow(SESSION_REFUSAL);
    await world.t.run((ctx) =>
      ctx.db.patch(world.ids.pilot.userId, { active: false }),
    );
    await expect(
      admit("pilot", { programUuid: OTHER_PROGRAM, question: " " }),
    ).rejects.toThrow(SESSION_REFUSAL);
  });

  it("2. then who may use the Flight Program, before which one it is", async () => {
    await everythingElseFails();
    const withoutRead = await newPerson({
      programUuid: PROGRAM,
      permissions: ["tracking"],
    });
    const attempts: [() => Promise<unknown>, string][] = [
      [
        () => admit("owner", { programUuid: OTHER_PROGRAM, question: " " }),
        OWNER_READ_ONLY,
      ],
      [
        () => admit("board", { programUuid: OTHER_PROGRAM, question: " " }),
        BOARD_READ_ONLY,
      ],
      [
        () =>
          withoutRead.mutation(internal.assistantUsage.admit, {
            programUuid: OTHER_PROGRAM,
            question: " ",
          }),
        NO_PROGRAM,
      ],
    ];
    for (const [attempt, message] of attempts)
      await expectRefusedWithoutSpendingAUse(attempt, message);
  });

  it("3. then the Flight Program", async () => {
    await everythingElseFails();
    await expectRefusedWithoutSpendingAUse(
      () => admit("pilot", { programUuid: OTHER_PROGRAM, question: " " }),
      WRONG_PROGRAM,
    );
    await expectRefusedWithoutSpendingAUse(
      () => admit("pilot", { programUuid: undefined, question: " " }),
      WRONG_PROGRAM,
    );
  });

  it("1b. the session refusal still comes before bad earlier turns", async () => {
    await everythingElseFails();
    await expect(
      world.t.mutation(internal.assistantUsage.admit, {
        programUuid: OTHER_PROGRAM,
        question: " ",
        history: FOUR_TURNS,
      }),
    ).rejects.toThrow(SESSION_REFUSAL);
  });

  it("2b. the role refusals still come before bad earlier turns", async () => {
    await everythingElseFails();
    const withoutRead = await newPerson({
      programUuid: PROGRAM,
      permissions: ["tracking"],
    });
    const attempts: [() => Promise<unknown>, string][] = [
      [() => admit("owner", { history: FOUR_TURNS }), OWNER_READ_ONLY],
      [() => admit("board", { history: FOUR_TURNS }), BOARD_READ_ONLY],
      [
        () =>
          withoutRead.mutation(internal.assistantUsage.admit, {
            programUuid: PROGRAM,
            question: QUESTION,
            history: FOUR_TURNS,
          }),
        NO_PROGRAM,
      ],
    ];
    for (const [attempt, message] of attempts)
      await expectRefusedWithoutSpendingAUse(attempt, message);
  });

  it("3b. the Flight Program refusal still comes before bad earlier turns", async () => {
    await everythingElseFails();
    await expectRefusedWithoutSpendingAUse(
      () => admit("pilot", { programUuid: OTHER_PROGRAM, history: FOUR_TURNS }),
      WRONG_PROGRAM,
    );
  });

  it("4. then the question", async () => {
    await everythingElseFails();
    await expectRefusedWithoutSpendingAUse(
      () => admit("pilot", { question: "   " }),
      QUESTION_MESSAGE,
    );
  });

  it("4b. then the earlier turns, before Ask AI being on", async () => {
    await everythingElseFails();
    await expectRefusedWithoutSpendingAUse(
      () => admit("pilot", { history: FOUR_TURNS }),
      HISTORY_MESSAGE,
    );
  });

  it("4c. a bad question is told before bad earlier turns", async () => {
    await everythingElseFails();
    await expectRefusedWithoutSpendingAUse(
      () => admit("pilot", { question: "   ", history: FOUR_TURNS }),
      QUESTION_MESSAGE,
    );
  });

  it("4d. earlier turns are refused with Ask AI off, switched on or not", async () => {
    await expectRefusedWithoutSpendingAUse(
      () => admit("pilot", { history: FOUR_TURNS }),
      HISTORY_MESSAGE,
    );
    await switchAssistantOn(world);
    await expectRefusedWithoutSpendingAUse(
      () => admit("pilot", { history: FOUR_TURNS }),
      HISTORY_MESSAGE,
    );
  });

  it("5. then Ask AI being on with a key for its provider", async () => {
    await everythingElseFails();
    await expectRefusedWithoutSpendingAUse(
      () => admit("pilot"),
      ASSISTANT_OFF_MESSAGE,
    );
    await saveAssistantSettings(world, { enabled: true });
    await expectRefusedWithoutSpendingAUse(
      () => admit("pilot"),
      ASSISTANT_OFF_MESSAGE,
    );
  });

  it("5b. Ask AI switched off with its key still saved is refused alike", async () => {
    await everythingElseFails();
    await switchAssistantOn(world);
    await saveAssistantSettings(world, { enabled: false });
    await expectRefusedWithoutSpendingAUse(
      () => admit("pilot"),
      ASSISTANT_OFF_MESSAGE,
    );
  });

  it("6. then the root being a public https address", async () => {
    await everythingElseFails();
    await seedUnsafeRoot();
    await expectRefusedWithoutSpendingAUse(
      () => admit("pilot"),
      ASSISTANT_BASE_URL_MESSAGE,
    );
  });

  it("7. then the month's cap", async () => {
    await everythingElseFails();
    await switchAssistantOn(world, { monthlyCapUsd: 1 });
    await expectRefusedWithoutSpendingAUse(
      () => admit("pilot"),
      capUsedUpMessage(month()),
    );
  });

  it("8. then the person's hourly limit, before their daily one", async () => {
    await switchAssistantOn(world);
    await setRate("pilot", "hour", HOURLY_LIMIT);
    await setRate("pilot", "day", DAILY_LIMIT);
    await expectRefusedWithoutSpendingAUse(() => admit("pilot"), HOUR_MESSAGE);
  });
});

describe("availability beside admission", () => {
  const available = async () =>
    (await world.as("pilot").query(api.assistantSettings.availability, {})).on;

  it("is on exactly when a question gets past the off checks", async () => {
    expect(await available()).toBe(false);
    await expect(admit("pilot")).rejects.toThrow(ASSISTANT_OFF_MESSAGE);
    await saveAssistantSettings(world, { enabled: true });
    expect(await available()).toBe(false);
    await expect(admit("pilot")).rejects.toThrow(ASSISTANT_OFF_MESSAGE);
    await saveAssistantKey(world);
    expect(await available()).toBe(true);
    await expect(admit("pilot")).resolves.toBeDefined();
    await saveAssistantSettings(world, { enabled: false });
    expect(await available()).toBe(false);
    await expect(admit("pilot")).rejects.toThrow(ASSISTANT_OFF_MESSAGE);
  });

  it("is off for a root that is no public https address, as admission is", async () => {
    await seedUnsafeRoot();
    expect(await available()).toBe(false);
    await expect(admit("pilot")).rejects.toThrow(ASSISTANT_BASE_URL_MESSAGE);
  });

  // With Ask AI on for everyone, an account is told it is off exactly when
  // admission refuses it for its role, whichever refusal that is.
  it("is off for every account admission refuses for its role, and for no other", async () => {
    await switchAssistantOn(world);
    const accounts = [
      ...ALL_ROLES.map((role) => ({
        who: role,
        caller: world.as(role),
        programUuid: role === "outsider" ? OTHER_PROGRAM : PROGRAM,
      })),
      {
        who: "read permission missing",
        caller: await newPerson({
          programUuid: PROGRAM,
          permissions: ["tracking"],
        }),
        programUuid: PROGRAM,
      },
      { who: "no group", caller: await newPerson({}), programUuid: undefined },
    ];
    const verdicts: Record<string, { refused: boolean; on: boolean }> = {};
    for (const { who, caller, programUuid } of accounts) {
      const refused = await caller
        .mutation(internal.assistantUsage.admit, {
          programUuid,
          question: QUESTION,
        })
        .then(
          () => false,
          (e: Error) => ROLE_REFUSALS.some((m) => e.message.includes(m)),
        );
      const answer = await caller.query(api.assistantSettings.availability, {});
      verdicts[who] = { refused, on: answer.on };
    }
    expect(
      Object.entries(verdicts).filter(([, v]) => v.refused === v.on),
    ).toEqual([]);
    expect(
      Object.entries(verdicts)
        .filter(([, v]) => v.refused)
        .map(([who]) => who)
        .sort(),
    ).toEqual(["board", "no group", "owner", "read permission missing"]);
  });

  // The answer turns on the account's role in the program it works in, not on
  // a program the caller names: an owner in one program and an ordinary
  // member in another is told off in the first and on in the second, and
  // admission refuses and admits them the same way.
  it("follows the program an account works in, for an owner in one and a member in another", async () => {
    await switchAssistantOn(world);
    const workingIn = (activeProgramUuid: string) =>
      newPerson({
        programUuid: OTHER_PROGRAM,
        permissions: ["read", "tracking"],
        ownerIn: PROGRAM,
        activeProgramUuid,
      });
    const owner = await workingIn(PROGRAM);
    const member = await workingIn(OTHER_PROGRAM);
    const answer = (caller: typeof owner) =>
      caller.query(api.assistantSettings.availability, {});
    const admitIn = (caller: typeof owner, programUuid: string) =>
      caller.mutation(internal.assistantUsage.admit, {
        programUuid,
        question: QUESTION,
      });
    expect(await answer(owner)).toStrictEqual({ on: false });
    await expect(admitIn(owner, PROGRAM)).rejects.toThrow(OWNER_READ_ONLY);
    expect(await answer(member)).toStrictEqual({
      on: true,
      provider: "anthropic",
    });
    await expect(admitIn(member, OTHER_PROGRAM)).resolves.toBeDefined();
  });
});

describe("the per-person limits", () => {
  it("allow the 20th question in an hour and refuse the 21st", async () => {
    await switchAssistantOn(world);
    for (let asked = 1; asked <= HOURLY_LIMIT; asked++) await admit("pilot");
    await expect(admit("pilot")).rejects.toThrow(HOUR_MESSAGE);
    await expect(admit("untracked")).resolves.toMatchObject({
      userId: world.ids.untracked.userId,
    });
  });

  it("allow the 100th question in a day and refuse the 101st", async () => {
    await switchAssistantOn(world);
    await setRate("pilot", "day", DAILY_LIMIT - 1);
    await admit("pilot");
    await expect(admit("pilot")).rejects.toThrow(DAY_MESSAGE);
    await setRate("untracked", "day", DAILY_LIMIT - 1);
    await expect(admit("untracked")).resolves.toBeDefined();
  });

  it("start again in the next window", async () => {
    await switchAssistantOn(world);
    await setRate("pilot", "hour", HOURLY_LIMIT);
    await expect(admit("pilot")).rejects.toThrow(HOUR_MESSAGE);
    await world.t.run(async (ctx) => {
      for (const row of await ctx.db.query("rateLimits").collect())
        await ctx.db.patch(row._id, { windowStart: row.windowStart - DAY });
    });
    await expect(admit("pilot")).resolves.toBeDefined();
  });
});

describe("the monthly cap", () => {
  it("asks while the month's spend is below the cap", async () => {
    await switchAssistantOn(world, { monthlyCapUsd: 1 });
    await addSpend(MICROS_PER_DOLLAR - 1);
    await expect(admit("pilot")).resolves.toBeDefined();
  });

  it("refuses at the cap and over it, naming the day it resets", async () => {
    await switchAssistantOn(world, { monthlyCapUsd: 1 });
    await addSpend(MICROS_PER_DOLLAR);
    await expect(admit("pilot")).rejects.toThrow(capUsedUpMessage(month()));
    await expect(admit("pilot")).rejects.toThrow(
      /^.*This month's Ask AI budget is used up; it resets on 1 [A-Z][a-z]+\.$/,
    );
    await addSpend(MICROS_PER_DOLLAR);
    await expect(admit("pilot")).rejects.toThrow(capUsedUpMessage(month()));
  });

  it("counts every program and person, and no other month", async () => {
    await switchAssistantOn(world, { monthlyCapUsd: 1 });
    await addSpend(MICROS_PER_DOLLAR * 100, { month: "1999-01" });
    await expect(admit("pilot")).resolves.toBeDefined();
    await addSpend(MICROS_PER_DOLLAR, { programUuid: PROGRAM });
    await expect(admit("untracked")).rejects.toThrow(capUsedUpMessage(month()));
  });

  it("refuses every question at $0, with nothing spent", async () => {
    await switchAssistantOn(world, { monthlyCapUsd: 0 });
    await expect(admit("pilot")).rejects.toThrow(capUsedUpMessage(month()));
    expect(await ledger()).toEqual([]);
  });
});

describe("metering a call", () => {
  const call = async (changes: Partial<Parameters<typeof record>[0]> = {}) =>
    record({
      month: month(),
      programUuid: PROGRAM,
      userId: world.ids.pilot.userId,
      inputTokens: 1000,
      outputTokens: 100,
      sealedKey: await savedKey(),
      admitted: await admittedModel(),
      ...changes,
    });

  function record(args: {
    month: string;
    programUuid: string;
    userId: string;
    inputTokens: number;
    outputTokens: number;
    sealedKey: string;
    admitted: AdmittedModel;
  }) {
    return world.t.mutation(internal.assistantUsage.record, args);
  }

  // The model and prices a question was admitted with, as the action takes
  // them from the settings it was admitted under.
  async function admittedModel(): Promise<AdmittedModel> {
    const row = await world.t.run((ctx) =>
      ctx.db.query("assistantSettings").unique(),
    );
    const { model, inputUsdPerMillion, outputUsdPerMillion } =
      row?.settings ?? DEFAULT_ASSISTANT_SETTINGS;
    return { model, inputUsdPerMillion, outputUsdPerMillion };
  }

  // The sealed key a question was admitted with, as admit hands it out.
  async function savedKey() {
    const row = await world.t.run((ctx) =>
      ctx.db.query("assistantSettings").unique(),
    );
    return row?.key ?? "";
  }

  it("adds tokens and cost to the person's row for the month and program", async () => {
    await switchAssistantOn(world);
    expect(await call()).toEqual({
      capReached: false,
      nearCap: false,
      stopped: false,
    });
    expect(await ledger()).toMatchObject([
      {
        month: month(),
        programUuid: PROGRAM,
        userId: world.ids.pilot.userId,
        calls: 1,
        inputTokens: 1000,
        outputTokens: 100,
        costMicros: COST_1000_IN_100_OUT,
      },
    ]);
    await call();
    expect(await ledger()).toMatchObject([
      { calls: 2, inputTokens: 2000, costMicros: 2 * COST_1000_IN_100_OUT },
    ]);
  });

  it("keeps a row for each month, program and person", async () => {
    await switchAssistantOn(world);
    await call();
    await call({ programUuid: OTHER_PROGRAM });
    await call({ userId: world.ids.untracked.userId });
    await call({ month: "2099-01" });
    expect(await ledger()).toHaveLength(4);
  });

  it("rounds a call's cost up to a whole micro-dollar", async () => {
    await switchAssistantOn(world, { inputUsdPerMillion: 0.27 });
    await call({ inputTokens: 1, outputTokens: 0 });
    expect((await ledger())[0].costMicros).toBe(1);
  });

  // A price typed after the question was admitted corrects the figure its
  // calls are metered at; the dearer of the two is used for each of input and
  // output, so a call is never metered under either.
  it.each([
    ["raised", { inputUsdPerMillion: 8, outputUsdPerMillion: 40 }, 8, 40],
    ["lowered", { inputUsdPerMillion: 1, outputUsdPerMillion: 5 }, 4, 20],
    ["raised for input only", { inputUsdPerMillion: 8 }, 8, 20],
    ["raised for output only", { outputUsdPerMillion: 40 }, 4, 40],
  ])(
    "prices a call at the dearer of its admitted prices and today's when they are %s",
    async (_what, change, inputUsd, outputUsd) => {
      await switchAssistantOn(world);
      const admitted = await admittedModel();
      await saveAssistantSettings(world, change);
      await call({ admitted });
      expect((await ledger())[0].costMicros).toBe(
        1000 * inputUsd + 100 * outputUsd,
      );
    },
  );

  // The prices are typed for a model, so once the model has changed the new
  // prices say nothing about a call that ran on the old one.
  it.each([
    ["cheaper", { model: "cheap-model", inputUsdPerMillion: 0.1 }],
    ["dearer", { model: "dear-model", inputUsdPerMillion: 40 }],
  ])(
    "prices a call that ran on another model at its admitted prices, whatever the %s model costs",
    async (_what, change) => {
      await switchAssistantOn(world);
      const admitted = await admittedModel();
      await saveAssistantSettings(world, change);
      await call({ admitted });
      expect((await ledger())[0].costMicros).toBe(COST_1000_IN_100_OUT);
    },
  );

  it("reports the cap reached, and the warning from 80% of it", async () => {
    await switchAssistantOn(world, { monthlyCapUsd: 1 });
    await addSpend(MICROS_PER_DOLLAR * 0.8 - COST_1000_IN_100_OUT - 1);
    const open = { capReached: false, nearCap: false, stopped: false };
    expect(await call()).toEqual(open);
    expect(await call({ inputTokens: 1, outputTokens: 0 })).toEqual({
      ...open,
      nearCap: true,
    });
    await addSpend(MICROS_PER_DOLLAR);
    expect(await call()).toEqual({
      ...open,
      capReached: true,
      nearCap: true,
    });
  });

  describe("reports that the question must stop", () => {
    // Characterizes the contract the loop relies on: the call that has just
    // ended is metered either way; only the next one is refused.
    it("when Ask AI has been switched off", async () => {
      await switchAssistantOn(world);
      await saveAssistantSettings(world, { enabled: false });
      expect(await call()).toMatchObject({ stopped: true });
      expect(await ledger()).toMatchObject([{ calls: 1 }]);
    });

    it("when the provider has changed since the key was saved", async () => {
      await switchAssistantOn(world);
      await saveAssistantSettings(world, {
        provider: "openai",
        model: defaultAssistantModel("openai").id,
      });
      expect(await call()).toMatchObject({ stopped: true });
    });

    it("when the API address has changed since the key was saved", async () => {
      await switchAssistantOn(world, {
        provider: "other",
        model: "m",
        baseUrl: "https://api.example-llm.com/v1",
      });
      await saveAssistantSettings(world, {
        baseUrl: "https://api.other-llm.com/v1",
      });
      expect(await call()).toMatchObject({ stopped: true });
    });

    it("when the key has been replaced since the question was admitted", async () => {
      await switchAssistantOn(world);
      const opened = await savedKey();
      await saveAssistantKey(world, "a-different-synthetic-key-0002");
      expect(await call({ sealedKey: opened })).toMatchObject({
        stopped: true,
      });
      expect(await call()).toMatchObject({ stopped: false });
    });

    it("when the model has changed since the question was admitted", async () => {
      await switchAssistantOn(world);
      const admitted = await admittedModel();
      await saveAssistantSettings(world, { model: "cheap-model" });
      expect(await call({ admitted })).toMatchObject({ stopped: true });
      expect(await ledger()).toMatchObject([{ calls: 1 }]);
      expect(await call()).toMatchObject({ stopped: false });
    });

    it.each([
      ["a price", { inputUsdPerMillion: 8 }],
      ["the cap", { monthlyCapUsd: 50 }],
    ])("but not when only %s has changed", async (_what, change) => {
      await switchAssistantOn(world);
      const admitted = await admittedModel();
      await saveAssistantSettings(world, change);
      expect(await call({ admitted })).toMatchObject({ stopped: false });
    });
  });

  it("holds no question or answer text", async () => {
    await switchAssistantOn(world);
    await call();
    const fields = Object.keys((await ledger())[0]).sort();
    expect(fields).toEqual(
      [
        "_creationTime",
        "_id",
        "calls",
        "costMicros",
        "inputTokens",
        "month",
        "outputTokens",
        "programUuid",
        "userId",
      ].sort(),
    );
  });
});
