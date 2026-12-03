/**
 * Responsibility: Pins the rules of an install's flight-type list: the
 *   default list, label and list rules, each command's change and refusals
 *   and whether it changes the list, that every list a command makes keeps
 *   the rules, the check on a flight's type, the form's choices, the stored
 *   read and the read of a cached profile.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: node:fs; src/domain/flightTypes.ts, ./installProfile (type),
 *   ./model, ./rejection, ./settingVersions.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  applyFlightTypeCommand,
  assertFlightType,
  assertNewEntryType,
  changesList,
  DEFAULT_FLIGHT_OPERATION,
  DEFAULT_FLIGHT_TYPES,
  defaultFlightLabel,
  FLIGHT_OPERATIONS,
  FLIGHT_TYPES_MAX,
  flightTypeChoices,
  flightTypeCommandSchema,
  flightTypeListFrom,
  flightTypeListSchema,
  flightTypeSchema,
  flightTypesOf,
  type FlightType,
  type FlightTypeCommand,
  type FlightTypeList,
} from "./flightTypes";
import type { CachedProfile } from "./installProfile";
import * as model from "./model";
import { Rejection } from "./rejection";
import {
  SETTING_KEYS,
  SettingPayloadError,
  type SettingVersion,
} from "./settingVersions";

const PRIVATE = {
  id: "private-91",
  label: "Private (Part 91)",
  retired: false,
};
const TRAINING = {
  id: "training-61-141",
  label: "Training (Part 61/141)",
  retired: false,
};
const FERRY = {
  id: "maintenance-ferry",
  label: "Maintenance/ferry",
  retired: false,
};
const BANNER = { id: "banner-tow", label: "Banner tow", retired: false };
// Any import or re-export of ./model, in either quote style, with or without
// an extension.
const MODEL_IMPORT = /\b(?:import|export)\b[^;]*?["']\.\/model(?:\.[jt]s)?["']/;
const LABEL_RULE =
  "Name the flight type in 1–40 characters, with no line breaks or control characters.";

function listOf(...types: FlightType[]): FlightTypeList {
  return { types, defaultId: "private-91" };
}

function add(list: FlightTypeList, label: string) {
  return applyFlightTypeCommand(list, { action: "add", label });
}

function retire(list: FlightTypeList, id: string, reason?: string) {
  return applyFlightTypeCommand(list, { action: "retire", id, reason }).list;
}

function refusalOf(work: () => unknown): string {
  try {
    work();
  } catch (error) {
    if (error instanceof Rejection) return error.message;
    throw error;
  }
  throw new Error("Expected a refusal.");
}

// The command's change, or undefined when a list rule refuses it.
function changeOrRefusal(list: FlightTypeList, command: FlightTypeCommand) {
  try {
    return applyFlightTypeCommand(list, command);
  } catch (error) {
    if (error instanceof Rejection) return undefined;
    throw error;
  }
}

function storedRow(payload: unknown): SettingVersion {
  return {
    version: 1,
    savedAt: 1,
    savedBy: "system",
    payload: JSON.stringify(payload),
  };
}

it("keeps the four labels as the default list, with stable ids", () => {
  expect(DEFAULT_FLIGHT_TYPES.types.map((t) => [t.id, t.label])).toEqual([
    ["private-91", "Private (Part 91)"],
    ["training-61-141", "Training (Part 61/141)"],
    ["commercial-135", "Commercial (Part 135)"],
    ["maintenance-ferry", "Maintenance/ferry"],
  ]);
  expect(DEFAULT_FLIGHT_TYPES.defaultId).toBe("private-91");
  expect(DEFAULT_FLIGHT_TYPES.types.every((t) => !t.retired)).toBe(true);
  expect(flightTypeListSchema.parse(DEFAULT_FLIGHT_TYPES)).toEqual(
    DEFAULT_FLIGHT_TYPES,
  );
});

// The model re-exports the labels; an import back from the model would make
// whichever module loads first read the other before it is initialized.
it("imports nothing from the model, which re-exports its labels", () => {
  const source = readFileSync(new URL("./flightTypes.ts", import.meta.url));
  const cycles = [
    `import { FLIGHT_OPERATIONS as SEED } from './model';`,
    `import type { Flight } from "./model";`,
    `export {\n  parseHours,\n} from "./model.ts";`,
    `import "./model";`,
  ];
  for (const cycle of cycles) expect(cycle).toMatch(MODEL_IMPORT);
  expect(source.toString()).not.toMatch(MODEL_IMPORT);
  expect(model.FLIGHT_OPERATIONS).toBe(FLIGHT_OPERATIONS);
  expect(model.DEFAULT_FLIGHT_OPERATION).toBe(DEFAULT_FLIGHT_OPERATION);
});

it("accepts any printable label of 1–40 characters and refuses the rest", () => {
  for (const label of ["A", "x".repeat(40), "Vol découverte ✈"]) {
    expect(flightTypeSchema.parse({ id: "t", label, retired: false })).toEqual({
      id: "t",
      label,
      retired: false,
    });
    expect(add(DEFAULT_FLIGHT_TYPES, label).after).toMatchObject({ label });
  }
  expect(add(DEFAULT_FLIGHT_TYPES, "  Banner tow  ").after).toEqual(BANNER);
  const refused = ["", " ", "x".repeat(41), "A\nB", "A\tB", "A\u2028B"];
  for (const label of refused) {
    const type = { id: "t", label, retired: false };
    expect(flightTypeSchema.safeParse(type).success).toBe(false);
    expect(refusalOf(() => add(DEFAULT_FLIGHT_TYPES, label))).toBe(LABEL_RULE);
  }
});

describe("the list rules", () => {
  const parses = (list: unknown) =>
    flightTypeListSchema.safeParse(list).success;

  it("refuses a list with a label repeated in any case, retired included, with no active type, or with a retired default", () => {
    expect(parses(listOf(PRIVATE, BANNER))).toBe(true);
    const shouted = { id: "shouted", label: "BANNER TOW", retired: false };
    expect(parses(listOf(PRIVATE, BANNER, shouted))).toBe(false);
    const retiredTwin = { id: "twin", label: "banner tow", retired: true };
    expect(parses(listOf(PRIVATE, BANNER, retiredTwin))).toBe(false);
    const allRetired = { ...PRIVATE, retired: true };
    expect(parses(listOf(allRetired, { ...BANNER, retired: true }))).toBe(
      false,
    );
    expect(parses(listOf(allRetired, BANNER))).toBe(false);
  });

  it("refuses a stored type without its retired flag, rather than reading it as active", () => {
    expect(flightTypeSchema.safeParse({ id: "t", label: "T" }).success).toBe(
      false,
    );
  });

  it("refuses a stored label with a format character, or two labels that differ only in compatibility form", () => {
    const hidden = { ...BANNER, label: "Banner\u200btow" };
    expect(flightTypeSchema.safeParse(hidden).success).toBe(false);
    const fullWidth = { id: "wide", label: "\uff22anner tow", retired: true };
    expect(parses(listOf(PRIVATE, BANNER, fullWidth))).toBe(false);
  });

  it("refuses a stored list holding two labels that differ only in their runs of spaces", () => {
    for (const twin of ["Banner  tow", "Banner\u2002tow"]) {
      const list = listOf(PRIVATE, BANNER, {
        id: "twin",
        label: twin,
        retired: true,
      });
      const parsed = flightTypeListSchema.safeParse(list);
      expect(parsed.error?.issues.map((i) => i.message)).toEqual([
        `“${twin}” is listed twice, ignoring case.`,
      ]);
    }
  });

  it("folds a run of spaces to one space, not to none", () => {
    const joined = { id: "joined", label: "Bannertow", retired: false };
    expect(parses(listOf(PRIVATE, BANNER, joined))).toBe(true);
  });

  it("refuses a list whose default is missing, whose ids repeat or break the id rule, or with more than 40 types", () => {
    expect(parses({ types: [PRIVATE, BANNER], defaultId: "gone" })).toBe(false);
    expect(parses(listOf(PRIVATE, { ...BANNER, id: "private-91" }))).toBe(
      false,
    );
    for (const id of ["", "Banner-tow", "banner tow", "b".repeat(41)])
      expect(parses(listOf(PRIVATE, { ...BANNER, id }))).toBe(false);
    expect(parses(listOf(PRIVATE, { ...BANNER, id: "b".repeat(40) }))).toBe(
      true,
    );
    const types = (count: number) =>
      Array.from({ length: count }, (_, n) =>
        n === 0 ? PRIVATE : { id: `t${n}`, label: `Type ${n}`, retired: false },
      );
    expect(parses(listOf(...types(40)))).toBe(true);
    expect(parses(listOf(...types(41)))).toBe(false);
    expect(parses(listOf())).toBe(false);
  });
});

it("adds a type with an id made from its label", () => {
  const before = structuredClone(DEFAULT_FLIGHT_TYPES);
  const added = add(DEFAULT_FLIGHT_TYPES, "Banner tow");
  expect(added).toEqual({
    list: { ...before, types: [...before.types, BANNER] },
    action: "flightType.added",
    after: BANNER,
  });
  expect(DEFAULT_FLIGHT_TYPES).toEqual(before);
  const duplicate =
    "“Banner tow” is already a flight type. Restore it if it was retired.";
  expect(refusalOf(() => add(added.list, "Banner Tow"))).toBe(duplicate);
  const withRetired = retire(added.list, "banner-tow");
  expect(refusalOf(() => add(withRetired, "BANNER TOW"))).toBe(duplicate);
  const enDash = add(added.list, "Banner–tow");
  expect(enDash.after).toEqual({
    id: "banner-tow-2",
    label: "Banner–tow",
    retired: false,
  });
  expect(flightTypeListSchema.parse(enDash.list)).toEqual(enDash.list);
  expect(add(DEFAULT_FLIGHT_TYPES, "滑空").after).toMatchObject({ id: "type" });
  // Lower-casing "İ" gives two characters, so the id outgrows the label.
  expect(add(DEFAULT_FLIGHT_TYPES, "İ".repeat(40)).after).toMatchObject({
    id: expect.stringMatching(/^[a-z0-9-]{1,40}$/),
  });
});

it("treats labels that look alike as one type", () => {
  const listed = add(
    add(DEFAULT_FLIGHT_TYPES, "Banner tow").list,
    "Caf\u00e9 hop",
  ).list;
  const duplicateOf = (label: string) =>
    `“${label}” is already a flight type. Restore it if it was retired.`;
  const banners = ["Banner\u00a0tow", "Banner  tow", "\uff22anner \uff54ow"];
  for (const lookalike of banners)
    expect(refusalOf(() => add(listed, lookalike))).toBe(
      duplicateOf("Banner tow"),
    );
  expect(refusalOf(() => add(listed, "Cafe\u0301 hop"))).toBe(
    duplicateOf("Caf\u00e9 hop"),
  );
  for (const hidden of ["\u202ewot rennaB", "Banner\u200btow"])
    expect(refusalOf(() => add(listed, hidden))).toBe(LABEL_RULE);
});

it("stores a typed label composed, with single spaces", () => {
  expect(add(DEFAULT_FLIGHT_TYPES, "Glider\u00a0\u3000 tow").after).toEqual({
    id: "glider-tow",
    label: "Glider tow",
    retired: false,
  });
  expect(add(DEFAULT_FLIGHT_TYPES, "Cafe\u0301 hop").after).toMatchObject({
    label: "Caf\u00e9 hop",
  });
});

it("refuses a 41st type, counting retired ones", () => {
  let list = DEFAULT_FLIGHT_TYPES;
  for (let n = 5; n <= 40; n++) list = add(list, `Type ${n}`).list;
  expect(list.types).toHaveLength(40);
  const someRetired = ["type-5", "type-6", "type-7"].reduce(
    (retiring, id) => retire(retiring, id),
    list,
  );
  for (const full of [list, someRetired])
    expect(refusalOf(() => add(full, "One more"))).toBe(
      "An install can list at most 40 flight types.",
    );
});

it("never reuses a retired type's id", () => {
  const retired = retire(
    add(DEFAULT_FLIGHT_TYPES, "Banner tow").list,
    "banner-tow",
  );
  expect(add(retired, "Banner—tow").after).toEqual({
    id: "banner-tow-2",
    label: "Banner—tow",
    retired: false,
  });
});

it("keeps every list a run of commands makes within the list rules", () => {
  const adds = (from: number, to: number): FlightTypeCommand[] =>
    Array.from({ length: to - from + 1 }, (_, n) => ({
      action: "add",
      label: `Type ${from + n}`,
    }));
  const script: FlightTypeCommand[] = [
    ...adds(5, 38),
    { action: "retire", id: "type-6", reason: "Sold the glider" },
    { action: "add", label: "Type-6" },
    { action: "add", label: "Type 39" },
    { action: "add", label: "One more" },
    { action: "restore", id: "type-6" },
    { action: "move", id: "type-39", to: 0 },
    { action: "makeDefault", id: "type-39" },
    { action: "retire", id: "private-91" },
    { action: "add", label: "Another" },
  ];
  let list = DEFAULT_FLIGHT_TYPES;
  const applied: string[] = [];
  for (const command of script) {
    const change = changeOrRefusal(list, command);
    if (!change) continue;
    expect(flightTypeListSchema.parse(change.list)).toEqual(change.list);
    applied.push(change.action);
    list = change.list;
  }
  expect(applied).toHaveLength(script.length - 2);
  expect(list.types).toHaveLength(FLIGHT_TYPES_MAX);
});

it("retires with an optional reason, but never the last active type or the default", () => {
  const change = applyFlightTypeCommand(DEFAULT_FLIGHT_TYPES, {
    action: "retire",
    id: "maintenance-ferry",
    reason: "  Sold the ferry permit  ",
  });
  expect(change).toEqual({
    list: listOf(...DEFAULT_FLIGHT_TYPES.types.slice(0, 3), {
      ...FERRY,
      retired: true,
    }),
    action: "flightType.retired",
    reason: "Sold the ferry permit",
    before: FERRY,
    after: { ...FERRY, retired: true },
  });
  for (const reason of [undefined, "   "]) {
    const quiet = {
      action: "retire",
      id: "maintenance-ferry",
      reason,
    } as const;
    expect(applyFlightTypeCommand(DEFAULT_FLIGHT_TYPES, quiet).reason).toBe(
      undefined,
    );
  }
  expect(
    refusalOf(() =>
      retire(DEFAULT_FLIGHT_TYPES, "maintenance-ferry", "x".repeat(501)),
    ),
  ).toBe("Keep the reason for retiring to 500 characters.");
  const longest = applyFlightTypeCommand(DEFAULT_FLIGHT_TYPES, {
    action: "retire",
    id: "maintenance-ferry",
    reason: "x".repeat(500),
  });
  expect(longest.reason).toBe("x".repeat(500));
  expect(refusalOf(() => retire(DEFAULT_FLIGHT_TYPES, "private-91"))).toBe(
    "Make another type the default before retiring this one.",
  );
  const onlyDefault = [
    "training-61-141",
    "commercial-135",
    "maintenance-ferry",
  ].reduce((list, id) => retire(list, id), DEFAULT_FLIGHT_TYPES);
  expect(refusalOf(() => retire(onlyDefault, "private-91"))).toBe(
    "Keep at least one flight type in use.",
  );
});

it("restores, moves and makes default, and refuses a retired default or an unknown id", () => {
  const retired = retire(DEFAULT_FLIGHT_TYPES, "maintenance-ferry");
  expect(
    applyFlightTypeCommand(retired, {
      action: "restore",
      id: "maintenance-ferry",
    }),
  ).toEqual({
    list: DEFAULT_FLIGHT_TYPES,
    action: "flightType.restored",
    before: { ...FERRY, retired: true },
    after: FERRY,
  });
  const moved = applyFlightTypeCommand(DEFAULT_FLIGHT_TYPES, {
    action: "move",
    id: "maintenance-ferry",
    to: 0,
  });
  expect(moved.list.types.map((t) => t.id)).toEqual([
    "maintenance-ferry",
    "private-91",
    "training-61-141",
    "commercial-135",
  ]);
  expect(moved).toMatchObject({
    action: "flightType.moved",
    before: { ...FERRY, position: 3 },
    after: { ...FERRY, position: 0 },
  });
  for (const to of [-1, 4, 1.5])
    expect(
      refusalOf(() =>
        applyFlightTypeCommand(DEFAULT_FLIGHT_TYPES, {
          action: "move",
          id: "private-91",
          to,
        }),
      ),
    ).toBe("Choose a position on the list.");
  expect(
    applyFlightTypeCommand(DEFAULT_FLIGHT_TYPES, {
      action: "makeDefault",
      id: "training-61-141",
    }),
  ).toEqual({
    list: { ...DEFAULT_FLIGHT_TYPES, defaultId: "training-61-141" },
    action: "flightType.default_changed",
    before: PRIVATE,
    after: TRAINING,
  });
  expect(
    refusalOf(() =>
      applyFlightTypeCommand(retired, {
        action: "makeDefault",
        id: "maintenance-ferry",
      }),
    ),
  ).toBe("Restore this type before making it the default.");
  for (const command of [
    { action: "retire", id: "gone" },
    { action: "restore", id: "gone" },
    { action: "move", id: "gone", to: 0 },
    { action: "makeDefault", id: "gone" },
  ] as const)
    expect(refusalOf(() => applyFlightTypeCommand(retired, command))).toBe(
      "That flight type is no longer on the list.",
    );
});

it("accepts a command that changes nothing, leaving an equal list", () => {
  const retired = retire(DEFAULT_FLIGHT_TYPES, "maintenance-ferry");
  const quiet: FlightTypeCommand[] = [
    { action: "retire", id: "maintenance-ferry" },
    { action: "restore", id: "private-91" },
    { action: "makeDefault", id: "private-91" },
    { action: "move", id: "commercial-135", to: 2 },
  ];
  for (const command of quiet)
    expect(applyFlightTypeCommand(retired, command).list).toEqual(retired);
});

it("tells a command that changes the list from one that does not", () => {
  const retired = retire(DEFAULT_FLIGHT_TYPES, "maintenance-ferry");
  const changes = (command: FlightTypeCommand) =>
    changesList(retired, applyFlightTypeCommand(retired, command));
  const quiet: FlightTypeCommand[] = [
    { action: "retire", id: "maintenance-ferry" },
    { action: "restore", id: "private-91" },
    { action: "makeDefault", id: "private-91" },
    { action: "move", id: "commercial-135", to: 2 },
  ];
  for (const command of quiet) expect(changes(command)).toBe(false);
  const real: FlightTypeCommand[] = [
    { action: "add", label: "Banner tow" },
    { action: "retire", id: "commercial-135" },
    { action: "restore", id: "maintenance-ferry" },
    { action: "move", id: "commercial-135", to: 0 },
    { action: "makeDefault", id: "training-61-141" },
  ];
  for (const command of real) expect(changes(command)).toBe(true);
});

it("tells a list apart by any one type's id or label", () => {
  const before = listOf(PRIVATE, BANNER);
  const changed = (type: FlightType) =>
    changesList(before, {
      list: listOf(PRIVATE, type),
      action: "flightType.added",
    });
  expect(changed({ ...BANNER, label: "Banner Tow" })).toBe(true);
  expect(changed({ ...BANNER, id: "banner-tow-2" })).toBe(true);
  expect(changed({ ...BANNER })).toBe(false);
});

it("parses the five commands, and has none that deletes a type", () => {
  const commands = [
    { action: "add", label: "Banner tow" },
    { action: "retire", id: "banner-tow", reason: "Sold the tow hook" },
    { action: "restore", id: "banner-tow" },
    { action: "move", id: "banner-tow", to: 2 },
    { action: "makeDefault", id: "banner-tow" },
  ];
  for (const command of commands)
    expect(
      flightTypeCommandSchema.parse(JSON.parse(JSON.stringify(command))),
    ).toEqual(command);
  const removal = { action: "delete", id: "banner-tow" };
  expect(flightTypeCommandSchema.safeParse(removal).success).toBe(false);
});

it("accepts a retired label only when asked", () => {
  const list = retire(
    add(DEFAULT_FLIGHT_TYPES, "Banner tow").list,
    "banner-tow",
  );
  for (const allowRetired of [false, true])
    expect(() =>
      assertFlightType(list, "Private (Part 91)", { allowRetired }),
    ).not.toThrow();
  expect(() =>
    assertFlightType(list, "Banner tow", { allowRetired: true }),
  ).not.toThrow();
  expect(
    refusalOf(() =>
      assertFlightType(list, "Banner tow", { allowRetired: false }),
    ),
  ).toBe("“Banner tow” is retired. Choose a current type of operation.");
  expect(
    refusalOf(() =>
      assertFlightType(list, "Crop dusting", { allowRetired: true }),
    ),
  ).toBe(
    "“Crop dusting” is not a type of operation on this install. Edit the entry and choose one from the list.",
  );
  expect(
    refusalOf(() =>
      assertFlightType(list, "banner tow", { allowRetired: true }),
    ),
  ).toContain("is not a type of operation");
});

it("refuses a retired type for a new entry, leaving a label it lacks to the server", () => {
  const list = retire(
    add(DEFAULT_FLIGHT_TYPES, "Banner tow").list,
    "banner-tow",
  );
  expect(() => assertNewEntryType(list, "Private (Part 91)")).not.toThrow();
  expect(() => assertNewEntryType(list, "Crop dusting")).not.toThrow();
  expect(refusalOf(() => assertNewEntryType(list, "Banner tow"))).toBe(
    "“Banner tow” is retired. Choose a current type of operation.",
  );
});

it("offers active types in order, then a held retired type or a held label this list lacks", () => {
  const list = retire(
    add(DEFAULT_FLIGHT_TYPES, "Banner tow").list,
    "banner-tow",
  );
  const current = [
    "Private (Part 91)",
    "Training (Part 61/141)",
    "Commercial (Part 135)",
    "Maintenance/ferry",
  ].map((label) => ({ label, retired: false, listed: true }));
  expect(flightTypeChoices(list)).toEqual(current);
  expect(flightTypeChoices(list, "Banner tow")).toEqual([
    ...current,
    { label: "Banner tow", retired: true, listed: true },
  ]);
  expect(flightTypeChoices(list, "Maintenance/ferry")).toEqual(current);
  expect(flightTypeChoices(list, "Glider tow")).toEqual([
    ...current,
    { label: "Glider tow", retired: false, listed: false },
  ]);
});

it("names the default type's label", () => {
  expect(defaultFlightLabel(DEFAULT_FLIGHT_TYPES)).toBe("Private (Part 91)");
  const training = { ...DEFAULT_FLIGHT_TYPES, defaultId: "training-61-141" };
  expect(defaultFlightLabel(training)).toBe("Training (Part 61/141)");
  expect(() => defaultFlightLabel({ ...training, defaultId: "gone" })).toThrow(
    Error,
  );
});

it("reads the default list when no version exists", () => {
  expect(flightTypeListFrom(null)).toEqual(DEFAULT_FLIGHT_TYPES);
  expect(flightTypeListFrom(undefined)).toEqual(DEFAULT_FLIGHT_TYPES);
  const saved = add(DEFAULT_FLIGHT_TYPES, "Banner tow").list;
  expect(flightTypeListFrom(storedRow(saved))).toEqual(saved);
});

it("gives each reader its own copy of the default list", () => {
  const pristine = structuredClone(DEFAULT_FLIGHT_TYPES);
  const read = flightTypeListFrom(null);
  read.types.push(BANNER);
  read.types[0].retired = true;
  read.defaultId = "banner-tow";
  expect(DEFAULT_FLIGHT_TYPES).toEqual(pristine);
  expect(flightTypeListFrom(undefined)).toEqual(pristine);
});

it("throws a SettingPayloadError for a stored list it cannot read", () => {
  for (const payload of [{ types: [] }, "not a list"]) {
    const read = () => flightTypeListFrom(storedRow(payload));
    expect(read).toThrow(SettingPayloadError);
    expect(read).toThrow(
      expect.objectContaining({ key: "flightType", version: 1 }),
    );
  }
  const notJson = { ...storedRow(null), payload: "{" };
  expect(() => flightTypeListFrom(notJson)).toThrow(SettingPayloadError);
});

it("reads the defaults from a profile cached by an older release, field by field", () => {
  const versions = Object.fromEntries(SETTING_KEYS.map((key) => [key, 0]));
  const noTypes = JSON.parse(
    JSON.stringify({ flightTypes: { types: [], defaultId: "private-91" } }),
  ) as CachedProfile;
  for (const holder of [
    {},
    { installProfile: { versions } as CachedProfile },
    { installProfile: noTypes },
  ]) {
    const pristine = structuredClone(DEFAULT_FLIGHT_TYPES);
    const read = flightTypesOf(holder);
    expect(read).toEqual(DEFAULT_FLIGHT_TYPES);
    read.types[0].retired = true;
    read.types.pop();
    expect(DEFAULT_FLIGHT_TYPES).toStrictEqual(pristine);
  }
});

it("reads the flight types a cached profile holds", () => {
  const list = add(DEFAULT_FLIGHT_TYPES, "Banner tow").list;
  expect(flightTypesOf({ installProfile: { flightTypes: list } })).toEqual(
    list,
  );
});
