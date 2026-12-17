/**
 * Responsibility: Pins what a token holder reads: that the seven read tools
 *   answer exactly as the owner's own session would, in the owner's selected
 *   Flight Program and role, that access is checked again on every tool call,
 *   that nothing writes, and that a failing tool answers one fixed text.
 * Layer: Test. convex-test suite posting to /mcp; never shipped in the build.
 * Dependencies: vitest, convex/_generated, convex/mcp, convex/memberships,
 *   tests/fixtures (assistantWorld, mcpWorld, toolWorld, trackingWorld).
 *
 * Expected answers come from the session path (assistantTools.runToolCalls),
 * never from the code under test, so a shared mistake cannot hide. A member
 * whose only group is a retired board group (ADR-0026) is held to what a
 * member with no group gets.
 */
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import * as mcp from "./mcp";
import { syncMemberships } from "./memberships";
import { answerMcp, MAX_TOOL_ARGUMENT_CHARS } from "./mcpProtocol";
import { MINUTE } from "./rateLimits";
import { assistantToolSpecs } from "../src/domain/assistantTools";
import { everyRow } from "../tests/fixtures/assistantWorld";
import {
  allowMcp,
  callMcp,
  createToken,
  seedMcpWorld,
  setMcpSwitch,
  type McpAnswer,
  type McpRole,
} from "../tests/fixtures/mcpWorld";
import {
  marker,
  registrationOf,
  type ProgramName,
  type ToolWorld,
} from "../tests/fixtures/toolWorld";
import {
  addNoGroupMember,
  OTHER_PROGRAM,
  PROGRAM,
  restoreWorld,
} from "../tests/fixtures/trackingWorld";

const SECOND = 1000;
const TOOL_NAMES = [
  "search_help",
  "list_aircraft",
  "get_aircraft_status",
  "list_due_items",
  "search_records",
  "get_work_order",
  "list_stock",
];
const PROGRAM_OF: Record<McpRole, ProgramName> = {
  admin: "A",
  pilot: "A",
  untracked: "A",
  owner: "A",
  retiredBoard: "A",
  managerA: "A",
  outsider: "B",
  managerB: "B",
};
const ENDED =
  "This connection's access has ended. Create a new token in Settings.";
const FAILED = '{"error":"The tool could not answer. Try again later."}';
const NO_AIRCRAFT =
  '{"error":"No aircraft with that registration in your workspace."}';
const NO_WORK_ORDER =
  '{"error":"No work order with that number in your workspace."}';
const UNKNOWN_REGISTRATION = "N000ZZ";

interface Ask {
  name: string;
  input?: object;
}

let world: ToolWorld;

beforeEach(async () => {
  world = await seedMcpWorld();
  // Windows are aligned to the epoch: sit well inside a minute so the pinned
  // clock cannot roll one over mid-test.
  vi.setSystemTime(Math.floor(Date.now() / MINUTE) * MINUTE + 10 * SECOND);
  await allowMcp(world);
});
afterEach(restoreWorld);

function everyTool(program: ProgramName): Ask[] {
  const mark = marker(program);
  const registration = registrationOf(program);
  return [
    { name: "search_help", input: { query: "inspection" } },
    { name: "list_aircraft" },
    { name: "get_aircraft_status", input: { registration } },
    { name: "list_due_items", input: { registration } },
    { name: "search_records", input: { query: mark } },
    { name: "get_work_order", input: { number: `${mark}-WO-OPEN` } },
    { name: "list_stock", input: { query: mark } },
  ];
}

const callOf = (ask: Ask, id = 1) => ({
  jsonrpc: "2.0",
  id,
  method: "tools/call",
  params: { name: ask.name, arguments: ask.input ?? {} },
});
const resultOf = (answer: McpAnswer) =>
  (answer.json as { result: { content: { text: string }[]; isError: boolean } })
    .result;
const textOf = (answer: McpAnswer) => resultOf(answer).content[0].text;
const errorOf = (answer: McpAnswer) =>
  (answer.json as { error: { code: number; message: string } }).error;
const tokenOf = async (role: McpRole) => (await createToken(world, role)).token;

// What the owner's own session answers: the path Ask AI uses.
async function sessionAnswers(role: McpRole, asks: Ask[]): Promise<string[]> {
  const calls = asks.map(({ name, input = {} }, i) => ({
    id: `c${i}`,
    name,
    input: JSON.stringify(input),
  }));
  const results = await world
    .as(role)
    .query(internal.assistantTools.runToolCalls, { calls });
  return results.map((r) => r.content);
}

async function askAll(token: string, asks: Ask[]): Promise<McpAnswer[]> {
  const answers: McpAnswer[] = [];
  for (const [i, ask] of asks.entries())
    answers.push(await callMcp(world, callOf(ask, i), token));
  return answers;
}

describe("the tool list", () => {
  it("is exactly the seven read tools, over HTTP, in either revision", async () => {
    const token = await tokenOf("pilot");
    const legacy = await callMcp(
      world,
      { jsonrpc: "2.0", id: 1, method: "tools/list" },
      token,
    );
    const modern = await callMcp(
      world,
      {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/list",
        params: {
          _meta: {
            "io.modelcontextprotocol/protocolVersion": "2026-07-28",
            "io.modelcontextprotocol/clientCapabilities": {},
          },
        },
      },
      token,
      { "MCP-Protocol-Version": "2026-07-28", "Mcp-Method": "tools/list" },
    );
    for (const answer of [legacy, modern]) {
      const tools = (answer.json as { result: { tools: { name: string }[] } })
        .result.tools;
      expect(tools.map((t) => t.name)).toEqual(TOOL_NAMES);
    }
    expect(assistantToolSpecs().map((s) => s.name)).toEqual(TOOL_NAMES);
  });

  it("reads the modern headers, and refuses a call whose header names another tool", async () => {
    const token = await tokenOf("pilot");
    const ask = { name: "list_aircraft" };
    const message = {
      ...callOf(ask),
      params: {
        ...callOf(ask).params,
        _meta: {
          "io.modelcontextprotocol/protocolVersion": "2026-07-28",
          "io.modelcontextprotocol/clientCapabilities": {},
        },
      },
    };
    const headers = {
      "MCP-Protocol-Version": "2026-07-28",
      "Mcp-Method": "tools/call",
      "Mcp-Name": "list_aircraft",
    };
    const served = await callMcp(world, message, token, headers);
    expect(served.status).toBe(200);
    expect(resultOf(served).isError).toBe(false);
    const wrong = await callMcp(world, message, token, {
      ...headers,
      "Mcp-Name": "list_stock",
    });
    expect(wrong.status).toBe(400);
    expect(errorOf(wrong).code).toBe(-32020);
  });
});

describe("a token holder reads what the owner's own session would", () => {
  const roles = Object.keys(PROGRAM_OF) as McpRole[];

  it.each(roles)(
    "for %s: every tool answers the same text as the session path",
    async (role) => {
      const asks = everyTool(PROGRAM_OF[role]);
      const expected = await sessionAnswers(role, asks);
      const answers = await askAll(await tokenOf(role), asks);
      expect(answers.map(textOf)).toEqual(expected);
      for (const [i, answer] of answers.entries()) {
        expect(answer.status).toBe(200);
        expect(resultOf(answer).isError).toBe(
          Object.keys(JSON.parse(expected[i])).join() === "error",
        );
      }
    },
  );

  it("is not vacuous: a manager's tools answer with records, not refusals", async () => {
    const asks = everyTool("A");
    const answers = await askAll(await tokenOf("managerA"), asks);
    expect(answers.map((a) => resultOf(a).isError)).toEqual(
      asks.map(() => false),
    );
    expect(textOf(answers[1])).toContain(registrationOf("A"));
    expect(textOf(answers[5])).toContain(`${marker("A")}-WO-OPEN`);
  });

  it("words a tool's refusal as a tool result with isError, not a protocol error", async () => {
    const token = await tokenOf("managerA");
    const answer = await callMcp(
      world,
      callOf({
        name: "get_aircraft_status",
        input: { registration: UNKNOWN_REGISTRATION },
      }),
      token,
    );
    expect(answer.status).toBe(200);
    expect(resultOf(answer).isError).toBe(true);
    expect(textOf(answer)).toBe(NO_AIRCRAFT);
    const invalid = await callMcp(
      world,
      callOf({ name: "get_aircraft_status", input: { nope: 1 } }),
      token,
    );
    expect(resultOf(invalid).isError).toBe(true);
  });
});

describe("another Flight Program", () => {
  const theirs = everyTool("B");

  it("is read by no tool and no argument: every answer is as for a record that does not exist", async () => {
    const token = await tokenOf("managerA");
    const answers = await askAll(token, theirs);
    for (const answer of answers) {
      expect(textOf(answer)).not.toContain(marker("B"));
      expect(textOf(answer)).not.toContain(registrationOf("B"));
    }
    expect(textOf(answers[2])).toBe(NO_AIRCRAFT);
    expect(textOf(answers[5])).toBe(NO_WORK_ORDER);
    const [gone] = await askAll(token, [
      {
        name: "get_aircraft_status",
        input: { registration: UNKNOWN_REGISTRATION },
      },
    ]);
    expect(textOf(answers[2])).toBe(textOf(gone));
    for (const i of [4, 6])
      expect(JSON.parse(textOf(answers[i])).total).toBe(0);
  });

  it("is read by nobody else's token either: an outsider's holder sees only program B", async () => {
    const token = await tokenOf("outsider");
    const answers = await askAll(token, everyTool("A"));
    for (const answer of answers)
      expect(textOf(answer)).not.toContain(marker("A"));
    expect(textOf(answers[2])).toBe(NO_AIRCRAFT);
  });

  async function joinProgramB(userId: Id<"users">) {
    await world.t.run(async (ctx) => {
      const user = await ctx.db.get(userId);
      const other = await ctx.db.get(world.ids.managerB.userId);
      await ctx.db.patch(userId, {
        groupIds: [...(user?.groupIds ?? []), ...(other?.groupIds ?? [])],
      });
      await syncMemberships(ctx, userId);
    });
  }

  it("follows the owner's selected program: a token made in A reads B after the owner switches, and only B", async () => {
    const token = await tokenOf("managerA");
    await joinProgramB(world.ids.managerA.userId);
    const inA = await askAll(token, [{ name: "list_aircraft" }]);
    expect(textOf(inA[0])).toContain(registrationOf("A"));
    expect(textOf(inA[0])).not.toContain(registrationOf("B"));
    await world
      .as("managerA")
      .mutation(api.programs.select, { programUuid: OTHER_PROGRAM });
    const inB = await askAll(token, everyTool("B"));
    expect(textOf(inB[1])).toContain(registrationOf("B"));
    for (const answer of inB) expect(textOf(answer)).not.toContain(marker("A"));
    const [a] = await askAll(token, everyTool("A").slice(1, 2));
    expect(textOf(a)).not.toContain(registrationOf("A"));
    await world
      .as("managerA")
      .mutation(api.programs.select, { programUuid: PROGRAM });
    const [back] = await askAll(token, [{ name: "list_aircraft" }]);
    expect(textOf(back)).toContain(registrationOf("A"));
  });
});

describe("a member whose only group is a retired board group", () => {
  const LIST = { jsonrpc: "2.0", id: 1, method: "tools/list" };
  const toolNames = (answer: McpAnswer) =>
    (answer.json as { result: { tools: { name: string }[] } }).result.tools.map(
      (t) => t.name,
    );

  it("is given the tool list, and each tool answers what a token of a member with no group answers", async () => {
    const asks = [...everyTool("A"), ...everyTool("B")];
    const nobody = await addNoGroupMember(world);
    const nobodyToken = (
      await nobody.action(api.mcpTokens.create, { name: "No group" })
    ).token;
    const retiredToken = await tokenOf("retiredBoard");
    expect(toolNames(await callMcp(world, LIST, retiredToken))).toEqual(
      TOOL_NAMES,
    );
    const retired = await askAll(retiredToken, asks);
    const none = await askAll(nobodyToken, asks);
    expect(retired.map((a) => [a.status, textOf(a)])).toEqual(
      none.map((a) => [a.status, textOf(a)]),
    );
    expect(retired.map((a) => resultOf(a).isError)).toEqual(
      none.map((a) => resultOf(a).isError),
    );
    for (const answer of retired)
      for (const program of ["A", "B"] as const)
        expect(textOf(answer)).not.toContain(marker(program));
  });
});

describe("a restricted role", () => {
  it("gets no more than its own snapshot gives it", async () => {
    const stock = { name: "list_stock", input: { query: "MARK" } };
    const manager = await askAll(await tokenOf("managerA"), [stock]);
    expect(JSON.parse(textOf(manager[0])).total).toBeGreaterThan(0);
    // A member with maintenance permission manages the inventory (ADR-0029).
    const mechanic = await askAll(await tokenOf("untracked"), [stock]);
    expect(JSON.parse(textOf(mechanic[0]))).toEqual(
      JSON.parse(textOf(manager[0])),
    );
    for (const role of ["pilot", "owner", "retiredBoard"] as const) {
      const [answer] = await askAll(await tokenOf(role), [stock]);
      expect(JSON.parse(textOf(answer)).total).toBe(0);
    }
  });

  it("is given no grounding report text, and the owner view no open work order", async () => {
    const status = {
      name: "get_aircraft_status",
      input: { registration: registrationOf("A") },
    };
    const order = {
      name: "get_work_order",
      input: { number: `${marker("A")}-WO-OPEN` },
    };
    const [retired] = await askAll(await tokenOf("retiredBoard"), [status]);
    expect(textOf(retired)).not.toContain(`${marker("A")} grounding report`);
    const [owner] = await askAll(await tokenOf("owner"), [order]);
    expect(textOf(owner)).toBe(NO_WORK_ORDER);
  });
});

describe("access, read again on every tool call", () => {
  const list = { name: "list_aircraft" };

  // Admission passed; then the token or account changed before the tool ran.
  async function callAfter(change: () => Promise<unknown>) {
    const [row] = await world.t.run((ctx) =>
      ctx.db.query("mcpTokens").collect(),
    );
    const reply = await answerMcp(
      JSON.stringify(callOf(list)),
      {},
      {
        specs: assistantToolSpecs(),
        call: async (name, input) => {
          await change();
          return world.t.query(internal.mcp.callTool, {
            tokenId: row._id,
            name,
            inputJson: JSON.stringify(input),
          });
        },
      },
    );
    return reply;
  }
  const ended = (reply: Awaited<ReturnType<typeof callAfter>>) => {
    const result = (
      reply.body as {
        result: { content: { text: string }[]; isError: boolean };
      }
    ).result;
    expect(result.content).toEqual([{ type: "text", text: ENDED }]);
    expect(result.isError).toBe(true);
    expect(JSON.stringify(reply.body)).not.toContain(registrationOf("A"));
  };

  it("returns data while the token is live, as the control for the rest", async () => {
    await tokenOf("managerA");
    const reply = await callAfter(async () => undefined);
    expect(JSON.stringify(reply.body)).toContain(registrationOf("A"));
  });

  it("ends the call when the token is revoked after admission", async () => {
    await tokenOf("managerA");
    const [row] = await world.t.run((ctx) =>
      ctx.db.query("mcpTokens").collect(),
    );
    ended(
      await callAfter(() =>
        world.as("managerA").mutation(api.mcpTokens.revoke, { id: row._id }),
      ),
    );
  });

  it("ends the call when the owner is disabled after admission", async () => {
    await tokenOf("managerA");
    ended(
      await callAfter(() =>
        world.t.run((ctx) =>
          ctx.db.patch(world.ids.managerA.userId, { active: false }),
        ),
      ),
    );
  });

  it("ends the call when the token expires, or the switch goes off, after admission", async () => {
    await tokenOf("managerA");
    const [row] = await world.t.run((ctx) =>
      ctx.db.query("mcpTokens").collect(),
    );
    ended(
      await callAfter(() =>
        world.t.run((ctx) => ctx.db.patch(row._id, { expiresAt: Date.now() })),
      ),
    );
    await world.t.run((ctx) =>
      ctx.db.patch(row._id, { expiresAt: Date.now() + MINUTE }),
    );
    ended(await callAfter(() => setMcpSwitch(world, false)));
  });

  it("answers null from the query for each of those, and for a token that is gone", async () => {
    await tokenOf("managerA");
    const [row] = await world.t.run((ctx) =>
      ctx.db.query("mcpTokens").collect(),
    );
    const run = () =>
      world.t.query(internal.mcp.callTool, {
        tokenId: row._id,
        name: "list_aircraft",
        inputJson: "{}",
      });
    expect(await run()).not.toBeNull();
    await world.t.run((ctx) => ctx.db.delete(row._id));
    expect(await run()).toBeNull();
  });
});

describe("nothing here writes", () => {
  const writes = [
    "create_work_order",
    "update_aircraft",
    "delete_record",
    "close_discrepancy",
    "sign_off_inspection",
  ];

  it("answers a write-sounding or unknown tool as invalid params, over HTTP", async () => {
    const token = await tokenOf("managerA");
    for (const name of [...writes, "list_aircraft2", ""]) {
      const answer = await callMcp(world, callOf({ name }), token);
      expect(answer.status).toBe(200);
      expect(errorOf(answer)).toEqual({
        code: -32602,
        message: `Unknown tool: ${name}`,
      });
    }
  });

  it("changes no row but the token's counters, across every tool and every refused name", async () => {
    const token = await tokenOf("managerA");
    await callMcp(world, { jsonrpc: "2.0", id: 1, method: "ping" }, token);
    const snapshot = async () => {
      const rows = JSON.parse(await everyRow(world.t));
      delete rows.rateLimits;
      return rows;
    };
    const before = await snapshot();
    await askAll(token, [
      ...everyTool("A"),
      ...writes.map((name) => ({ name })),
    ]);
    expect(await snapshot()).toEqual(before);
  });

  it("reaches the tools only through a query, and the database only through admission", () => {
    expect(mcp.callTool.isQuery).toBe(true);
    const source = readFileSync("convex/mcp.ts", "utf8");
    expect(source.match(/\.runMutation\(/g)).toHaveLength(1);
    expect(source).toContain("internal.mcpTokens.admit");
    expect(source).not.toMatch(
      /\.runAction\(|ctx\.db\.(insert|patch|replace|delete)/,
    );
  });
});

describe("what a tool call may carry", () => {
  let holder: string;
  beforeEach(async () => {
    holder = await tokenOf("managerA");
  });
  const search = (query: string) =>
    callMcp(world, callOf({ name: "search_help", input: { query } }), holder);

  it(`runs arguments of ${MAX_TOOL_ARGUMENT_CHARS} characters and refuses ${MAX_TOOL_ARGUMENT_CHARS + 1}, over HTTP`, async () => {
    const overhead = JSON.stringify({ query: "" }).length;
    const at = await search("x".repeat(MAX_TOOL_ARGUMENT_CHARS - overhead));
    expect(at.status).toBe(200);
    // The tool refuses a query this long, itself: the call reached it.
    expect(resultOf(at).isError).toBe(true);
    const over = await search(
      "x".repeat(MAX_TOOL_ARGUMENT_CHARS - overhead + 1),
    );
    expect(errorOf(over)).toEqual({
      code: -32602,
      message: "Tool arguments are too long.",
    });
  });

  it("answers a malformed batch of tool calls whole with an invalid request", async () => {
    const batch = Array.from({ length: 9 }, (_, i) =>
      callOf({ name: "list_aircraft" }, i),
    );
    const answer = await callMcp(world, batch, holder);
    expect(answer.status).toBe(400);
    expect(errorOf(answer).code).toBe(-32600);
    const unparsable = await callMcp(world, "[", holder);
    expect(errorOf(unparsable).code).toBe(-32700);
  });
});

describe("a tool that cannot answer", () => {
  it("is answered with one fixed text, and no detail of the failure", async () => {
    const token = await tokenOf("managerA");
    await world.t.run(async (ctx) => {
      const row = (await ctx.db.query("workOrders").first())!;
      await ctx.db.patch(row._id, { payload: '{"broken":true}' });
    });
    const answer = await callMcp(
      world,
      callOf({ name: "list_aircraft" }),
      token,
    );
    expect(answer.status).toBe(200);
    expect(resultOf(answer).isError).toBe(true);
    expect(textOf(answer)).toBe(FAILED);
    expect(answer.text).not.toMatch(
      /zod|payload|broken|invalid|\.tsx?|convex\//i,
    );
  });
});

describe("how a tool's text becomes a result", () => {
  it("is an error only for an object whose one key is a string `error`", () => {
    const table: [string, boolean][] = [
      ['{"error":"No."}', true],
      ['{"error":""}', true],
      ['{"error":"No.","other":1}', false],
      ['{"error":5}', false],
      ['{"error":null}', false],
      ['{"errors":"No."}', false],
      [
        '{"truncated":true,"note":"Result too large. Narrow the question."}',
        false,
      ],
      ['{"total":0,"items":[]}', false],
      ['["error"]', false],
      ['"error"', false],
      ["null", false],
      ["{}", false],
    ];
    for (const [text, isError] of table)
      expect(mcp.toolOutcome(text)).toEqual({ text, isError });
  });
});
