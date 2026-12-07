/**
 * Responsibility: Pins how a model's tool calls are bounded before any runs:
 *   at most eight run per round, at most 32 are accepted, an input of 4,000
 *   characters runs and one of 4,001 does not, an id of 64 characters is kept
 *   and one of 65 fails the turn, an unknown name never runs, and the
 *   results go back in the model's order.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: vitest, convex/assistantRound.ts, convex/assistantAdapter.ts
 *   (types), src/domain/assistantTools.ts.
 *
 * Every limit is written out here, not imported, so changing one in the
 * module fails a test at the limit and one past it.
 */
import { describe, expect, it } from "vitest";
import type { ToolCall } from "./assistantAdapter";
import { mergeRound, planRound } from "./assistantRound";
import { TOO_MANY as TOOL_QUERY_TOO_MANY } from "./assistantTools";
import { assistantToolSpecs } from "../src/domain/assistantTools";

const UNREACHABLE = "Ask AI could not reach its provider. Try again later.";
const TOO_MANY = '{"error":"Only 8 tool calls run per turn; ask for fewer."}';
const TOO_LONG = '{"error":"Input is too long: at most 4000 characters."}';
const UNKNOWN = '{"error":"Unknown tool."}';
const MARKER = "MODEL-CHOSEN-NAME-7d2e";

function call(overrides: Partial<ToolCall> = {}, index = 0): ToolCall {
  return {
    id: `call_${index}`,
    name: "list_aircraft",
    inputJson: "{}",
    ...overrides,
  };
}

function calls(count: number, overrides: Partial<ToolCall> = {}): ToolCall[] {
  return Array.from({ length: count }, (_, i) => call(overrides, i));
}

// A JSON object of exactly `length` characters.
function inputOf(length: number): string {
  return `{"query":"${"a".repeat(length - '{"query":""}'.length)}"}`;
}

function failureOf(attempt: () => unknown) {
  try {
    attempt();
  } catch (error) {
    return error as { data?: string };
  }
  throw new Error("Expected the call to throw.");
}

describe("planRound: how many calls", () => {
  it("runs eight calls", () => {
    const plan = planRound(calls(8));
    expect(plan.toRun).toHaveLength(8);
    expect(plan.refusals).toEqual(Array(8).fill(undefined));
  });

  it("runs the first eight of nine and answers the ninth without running it", () => {
    const plan = planRound(calls(9));
    expect(plan.toRun.map((c) => c.id)).toEqual(calls(8).map((c) => c.id));
    expect(plan.refusals[8]).toBe(TOO_MANY);
    expect(plan.refusals.slice(0, 8)).toEqual(Array(8).fill(undefined));
  });

  it("words the refusal of a ninth call as the tool query words its own", () => {
    expect(planRound(calls(9)).refusals[8]).toBe(
      JSON.stringify({ error: TOOL_QUERY_TOO_MANY }),
    );
  });

  it("answers every call past the eighth, up to 32", () => {
    const plan = planRound(calls(32));
    expect(plan.toRun).toHaveLength(8);
    expect(plan.refusals.slice(8)).toEqual(Array(24).fill(TOO_MANY));
    expect(plan.ids).toHaveLength(32);
  });

  it("fails the turn at 33 calls, running nothing", () => {
    expect(failureOf(() => planRound(calls(33))).data).toBe(UNREACHABLE);
  });

  it("plans a turn with no calls", () => {
    expect(planRound([])).toEqual({ ids: [], refusals: [], toRun: [] });
  });
});

describe("planRound: how long an input", () => {
  it("runs an input of 4,000 characters", () => {
    const plan = planRound([call({ inputJson: inputOf(4000) })]);
    expect(plan.toRun).toHaveLength(1);
    expect(plan.refusals).toEqual([undefined]);
  });

  it("answers an input of 4,001 characters without running it", () => {
    const plan = planRound([call({ inputJson: inputOf(4001) })]);
    expect(plan.toRun).toEqual([]);
    expect(plan.refusals).toEqual([TOO_LONG]);
  });

  it("refuses only the long call and runs its neighbours", () => {
    const plan = planRound([
      call({}, 0),
      call({ inputJson: inputOf(4001) }, 1),
      call({}, 2),
    ]);
    expect(plan.toRun.map((c) => c.id)).toEqual(["call_0", "call_2"]);
    expect(plan.refusals).toEqual([undefined, TOO_LONG, undefined]);
  });

  it("counts characters, not bytes", () => {
    const wide = `{"query":"${"☃".repeat(4000 - '{"query":""}'.length)}"}`;
    expect(planRound([call({ inputJson: wide })]).toRun).toHaveLength(1);
  });
});

describe("planRound: how long an id", () => {
  it("keeps an id of 64 characters", () => {
    const id = "i".repeat(64);
    const plan = planRound([call({ id })]);
    expect(plan.ids).toEqual([id]);
    expect(plan.toRun[0].id).toBe(id);
  });

  it("fails the turn for an id of 65 characters, running nothing", () => {
    const attempt = () =>
      planRound([call({}, 0), call({ id: "i".repeat(65) }, 1), call({}, 2)]);
    expect(failureOf(attempt).data).toBe(UNREACHABLE);
  });

  it("fails the turn for an over-long id even on a call it would refuse", () => {
    const attempt = () =>
      planRound([call({ id: "i".repeat(65), name: "drop_table" })]);
    expect(failureOf(attempt).data).toBe(UNREACHABLE);
  });
});

describe("planRound: which tool", () => {
  it.each(assistantToolSpecs().map((spec) => spec.name))(
    "runs the tool %s",
    (name) => {
      expect(planRound([call({ name })]).toRun).toHaveLength(1);
    },
  );

  it.each([
    ["a name that is not a tool", "drop_table"],
    ["an empty name", ""],
    ["a tool's name in another case", "LIST_AIRCRAFT"],
    ["a tool's name with a space", " list_aircraft"],
    ["a tool's name with a suffix", "list_aircraft2"],
    ["an inherited property name", "constructor"],
    ["a very long name", MARKER.repeat(500)],
  ])("answers %s without running it, and does not repeat it", (_name, name) => {
    const plan = planRound([call({ name })]);
    expect(plan.toRun).toEqual([]);
    expect(plan.refusals).toEqual([UNKNOWN]);
    expect(JSON.stringify(plan)).not.toContain(MARKER);
  });
});

describe("mergeRound", () => {
  it("puts answers and refusals back in the model's order", () => {
    const turn = [
      call({}, 0),
      call({ name: "drop_table" }, 1),
      call({}, 2),
      call({ inputJson: inputOf(4001) }, 3),
    ];
    const plan = planRound(turn);
    const outcomes = mergeRound(plan, [
      { id: "call_0", content: '{"items":[1]}' },
      { id: "call_2", content: '{"items":[3]}' },
    ]);
    expect(outcomes).toEqual([
      { id: "call_0", content: '{"items":[1]}', isError: false },
      { id: "call_1", content: UNKNOWN, isError: true },
      { id: "call_2", content: '{"items":[3]}', isError: false },
      { id: "call_3", content: TOO_LONG, isError: true },
    ]);
  });

  it("marks a tool's own error as an error", () => {
    const plan = planRound([call()]);
    const [outcome] = mergeRound(plan, [
      { id: "call_0", content: '{"error":"No aircraft."}' },
    ]);
    expect(outcome.isError).toBe(true);
  });

  it("does not mark an answer that merely mentions an error", () => {
    const plan = planRound([call()]);
    const [outcome] = mergeRound(plan, [
      { id: "call_0", content: '{"items":[{"title":"error"}]}' },
    ]);
    expect(outcome.isError).toBe(false);
  });

  it("answers every call of a turn, the refused ones included", () => {
    const plan = planRound(calls(12));
    const ran = plan.toRun.map((c) => ({ id: c.id, content: "{}" }));
    const outcomes = mergeRound(plan, ran);
    expect(outcomes.map((o) => o.id)).toEqual(calls(12).map((c) => c.id));
    expect(outcomes.slice(8).every((o) => o.content === TOO_MANY)).toBe(true);
  });

  it("refuses results that do not match the calls that ran", () => {
    const plan = planRound(calls(2));
    expect(() => mergeRound(plan, [{ id: "call_0", content: "{}" }])).toThrow(
      "Tool round returned 1 results for 2 calls.",
    );
  });
});
