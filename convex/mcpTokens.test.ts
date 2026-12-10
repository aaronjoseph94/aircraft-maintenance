/**
 * Responsibility: Pins MCP personal access tokens: the shape the server
 *   accepts, that only a hash is stored and the token is returned once, the
 *   switch, the name, the active and hourly limits, listing and revoking
 *   (own only, audited), what makes a token usable, the helpers that end an
 *   account's tokens or every token, and that tokens come from the secure
 *   random generator.
 * Layer: Test. convex-test suite; never shipped in the build.
 * Dependencies: node:fs, vitest, convex/_generated, convex/mcpTokens,
 *   src/domain/mcpTokens, tests/fixtures (assistantWorld, mcpWorld,
 *   toolWorld, trackingWorld).
 *
 * Test tokens are built from the prefix and a repeated character, never
 * written out, so no secret scan reads one as a key.
 */
import { readdirSync, readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import {
  MCP_CREATE_LIMITED,
  MCP_REQUESTS_PER_DAY,
  MCP_REQUESTS_PER_MINUTE,
  MCP_TOKENS_CREATED_PER_HOUR,
  hashMcpToken,
  mcpEndpoint,
  mcpTokenUsable,
  revokeMcpTokens,
} from "./mcpTokens";
import { DAY, HOUR, MINUTE } from "./rateLimits";
import {
  MAX_ACTIVE_MCP_TOKENS,
  MCP_OFF_MESSAGE,
  MCP_TOKEN_LIFETIME_DAYS,
  MCP_TOKEN_LIMIT_MESSAGE,
  MCP_TOKEN_NOT_FOUND,
  MCP_TOKEN_PREFIX,
} from "../src/domain/mcpTokens";
import { everyRow, SESSION_REFUSAL } from "../tests/fixtures/assistantWorld";
import {
  SITE_URL,
  allowMcp,
  createToken,
  seedMcpWorld,
  setMcpSwitch,
  sha256Hex,
  syntheticToken,
  type McpRole,
} from "../tests/fixtures/mcpWorld";
import type { ToolWorld } from "../tests/fixtures/toolWorld";
import { restoreWorld } from "../tests/fixtures/trackingWorld";

const NAME_MESSAGE = "Name the connection in 1–60 characters.";
const TOKEN_SHAPE = /^amr_pat_[A-Za-z0-9_-]{43}$/;
const HEX_SHA256 = /^[0-9a-f]{64}$/;

// convex-test pins its own clock inside a function, so a stored time can sit a
// moment after the test's reading of it: assert a window, not an exact value.
const CLOCK_SLACK = MINUTE;
const expectFrom = (actual: number | undefined, from: number) => {
  expect(actual).toBeGreaterThanOrEqual(from);
  expect(actual).toBeLessThan(from + CLOCK_SLACK);
};

let world: ToolWorld;

beforeEach(async () => {
  world = await seedMcpWorld();
});
afterEach(restoreWorld);

const tokenRows = () =>
  world.t.run((ctx) => ctx.db.query("mcpTokens").collect());
const auditRows = (action: string) =>
  world.t.run(async (ctx) =>
    (await ctx.db.query("audit").collect()).filter((a) => a.action === action),
  );
const idOf = (role: McpRole) => world.ids[role].userId;
const revoke = (role: McpRole, id: string) =>
  world.as(role).mutation(api.mcpTokens.revoke, { id });
const listOf = (role: McpRole) => world.as(role).query(api.mcpTokens.list, {});
const expireSession = (role: McpRole) =>
  world.t.run((ctx) =>
    ctx.db.patch(world.ids[role].subject.split("|")[1] as Id<"authSessions">, {
      expirationTime: Date.now() - 1,
    }),
  );

describe("creating a token while the switch is off", () => {
  it("is refused with the off message and stores nothing", async () => {
    await expect(createToken(world, "pilot")).rejects.toThrow(MCP_OFF_MESSAGE);
    expect(await tokenRows()).toEqual([]);
    expect(await auditRows("user.mcp_token_created")).toEqual([]);
  });

  it("works once an administrator turns the switch on, and is refused again when it is turned off", async () => {
    await allowMcp(world);
    await createToken(world, "pilot");
    await setMcpSwitch(world, false);
    await expect(createToken(world, "pilot")).rejects.toThrow(MCP_OFF_MESSAGE);
    expect(await tokenRows()).toHaveLength(1);
  });
});

describe("a personal access token", () => {
  beforeEach(() => allowMcp(world));

  it("is returned once, shaped as 32 random bytes after the prefix", async () => {
    const before = Date.now();
    const first = await createToken(world, "pilot");
    const second = await createToken(world, "pilot", "Second");
    expect(first.token).toMatch(TOKEN_SHAPE);
    expect(second.token).toMatch(TOKEN_SHAPE);
    expect(second.token).not.toBe(first.token);
    expect(first.endpoint).toBe(`${SITE_URL}/mcp`);
    expectFrom(first.expiresAt, before + MCP_TOKEN_LIFETIME_DAYS * DAY);
  });

  it("is stored only as its SHA-256, in no table and no audit row", async () => {
    const created = await createToken(world, "pilot", "  Desktop tool ");
    const [row] = await tokenRows();
    expect(row.hash).toBe(await sha256Hex(created.token));
    expect(row.hash).toMatch(HEX_SHA256);
    expect(row.name).toBe("Desktop tool");
    expect(row.userId).toBe(idOf("pilot"));
    expect(row.expiresAt).toBe(created.expiresAt);
    const stored = await everyRow(world.t);
    expect(stored).not.toContain(created.token);
    expect(stored).not.toContain(created.token.slice(MCP_TOKEN_PREFIX.length));
  });

  it("is audited by its owner with its id, name and expiry, and nothing else", async () => {
    const created = await createToken(world, "pilot", "Desktop tool");
    const [row] = await tokenRows();
    const [entry] = await auditRows("user.mcp_token_created");
    expect(entry).toMatchObject({
      actorId: idOf("pilot"),
      entityUuid: idOf("pilot"),
    });
    expect(JSON.parse(entry.after!)).toEqual({
      tokenId: row._id,
      name: "Desktop tool",
      expiresAt: created.expiresAt,
    });
    expect(entry.before).toBeUndefined();
  });

  it("is refused without a session, for a lapsed session and for a disabled account", async () => {
    await expect(
      world.t.action(api.mcpTokens.create, { name: "Anonymous" }),
    ).rejects.toThrow(SESSION_REFUSAL);
    await expireSession("pilot");
    await expect(createToken(world, "pilot")).rejects.toThrow(SESSION_REFUSAL);
    await world.t.run((ctx) =>
      ctx.db.patch(idOf("retiredBoard"), { active: false }),
    );
    await expect(createToken(world, "retiredBoard")).rejects.toThrow(
      SESSION_REFUSAL,
    );
    expect(await tokenRows()).toEqual([]);
  });

  it("is open to every signed-in role, not only the one that may track", async () => {
    for (const role of [
      "pilot",
      "untracked",
      "owner",
      "retiredBoard",
      "managerA",
    ] as const)
      await createToken(world, role, role);
    expect((await tokenRows()).map((row) => row.name).sort()).toEqual([
      "managerA",
      "owner",
      "pilot",
      "retiredBoard",
      "untracked",
    ]);
  });

  it("takes a name of 1 to 60 characters after trimming, and refuses others alike", async () => {
    await createToken(world, "pilot", ` ${"x".repeat(60)} `);
    await expect(createToken(world, "pilot", "   ")).rejects.toThrow(
      NAME_MESSAGE,
    );
    await expect(createToken(world, "pilot", "x".repeat(61))).rejects.toThrow(
      NAME_MESSAGE,
    );
    expect(await tokenRows()).toHaveLength(1);
  });

  it(`is capped at ${MAX_ACTIVE_MCP_TOKENS} active per person, and the cap is the person's own`, async () => {
    for (let i = 0; i < MAX_ACTIVE_MCP_TOKENS; i++)
      await createToken(world, "pilot", `Client ${i}`);
    await expect(createToken(world, "pilot")).rejects.toThrow(
      MCP_TOKEN_LIMIT_MESSAGE,
    );
    expect(await tokenRows()).toHaveLength(MAX_ACTIVE_MCP_TOKENS);
    await createToken(world, "untracked");
    const [first] = await tokenRows();
    await revoke("pilot", first._id);
    await createToken(world, "pilot", "Replacement");
  });

  it("counts an expired token as free and one expiring in a minute as active", async () => {
    for (let i = 0; i < MAX_ACTIVE_MCP_TOKENS; i++)
      await createToken(world, "pilot", `Client ${i}`);
    const [first] = await tokenRows();
    const expireAt = (at: number) =>
      world.t.run((ctx) => ctx.db.patch(first._id, { expiresAt: at }));
    await expireAt(Date.now() + CLOCK_SLACK);
    await expect(createToken(world, "pilot")).rejects.toThrow(
      MCP_TOKEN_LIMIT_MESSAGE,
    );
    await expireAt(Date.now() - CLOCK_SLACK);
    await createToken(world, "pilot", "Replacement");
  });

  it(`limits a person to ${MCP_TOKENS_CREATED_PER_HOUR} created an hour, revoked or not`, async () => {
    for (let i = 0; i < MCP_TOKENS_CREATED_PER_HOUR; i++) {
      await createToken(world, "pilot");
      const [row] = (await tokenRows()).slice(-1);
      await revoke("pilot", row._id);
    }
    await expect(createToken(world, "pilot")).rejects.toThrow(
      MCP_CREATE_LIMITED,
    );
    await createToken(world, "untracked");
    vi.setSystemTime(Date.now() + HOUR);
    await createToken(world, "pilot");
    expect(await tokenRows()).toHaveLength(MCP_TOKENS_CREATED_PER_HOUR + 2);
  });

  it("does not spend the hourly allowance on a refused create", async () => {
    for (let i = 0; i < MAX_ACTIVE_MCP_TOKENS; i++)
      await createToken(world, "pilot", `Client ${i}`);
    for (let i = 0; i < MCP_TOKENS_CREATED_PER_HOUR; i++)
      await expect(createToken(world, "pilot")).rejects.toThrow(
        MCP_TOKEN_LIMIT_MESSAGE,
      );
  });
});

describe("revoking a token", () => {
  beforeEach(() => allowMcp(world));

  it("is done by its owner, audited with its id and name, and ends it", async () => {
    await createToken(world, "pilot", "Desktop tool");
    const [row] = await tokenRows();
    const before = Date.now();
    expect(await revoke("pilot", row._id)).toBeNull();
    expectFrom((await tokenRows())[0].revokedAt, before);
    const [entry] = await auditRows("user.mcp_token_revoked");
    expect(entry).toMatchObject({
      actorId: idOf("pilot"),
      entityUuid: idOf("pilot"),
    });
    expect(JSON.parse(entry.after!)).toEqual({
      tokenId: row._id,
      name: "Desktop tool",
    });
  });

  it("is refused for another person's token, as if it did not exist, leaving it live", async () => {
    await createToken(world, "pilot");
    const [row] = await tokenRows();
    await expect(revoke("untracked", row._id)).rejects.toThrow(
      MCP_TOKEN_NOT_FOUND,
    );
    await expect(revoke("managerA", row._id)).rejects.toThrow(
      MCP_TOKEN_NOT_FOUND,
    );
    expect((await tokenRows())[0].revokedAt).toBeUndefined();
    expect(await auditRows("user.mcp_token_revoked")).toEqual([]);
  });

  it("is refused alike for an unknown id, another table's id and an already revoked token", async () => {
    await createToken(world, "pilot");
    const [row] = await tokenRows();
    await revoke("pilot", row._id);
    for (const id of [row._id, "not-an-id", idOf("pilot")])
      await expect(revoke("pilot", id)).rejects.toThrow(MCP_TOKEN_NOT_FOUND);
    expect(await auditRows("user.mcp_token_revoked")).toHaveLength(1);
  });

  it("keeps the first revocation time when asked again", async () => {
    await createToken(world, "pilot");
    const [row] = await tokenRows();
    await revoke("pilot", row._id);
    const first = (await tokenRows())[0].revokedAt;
    vi.setSystemTime(Date.now() + HOUR);
    await expect(revoke("pilot", row._id)).rejects.toThrow(MCP_TOKEN_NOT_FOUND);
    expect((await tokenRows())[0].revokedAt).toBe(first);
  });

  it("needs a session", async () => {
    await createToken(world, "pilot");
    const [row] = await tokenRows();
    await expect(
      world.t.mutation(api.mcpTokens.revoke, { id: row._id }),
    ).rejects.toThrow(SESSION_REFUSAL);
  });
});

describe("listing a person's tokens", () => {
  beforeEach(() => allowMcp(world));

  it("shows only the caller's own, newest first, without a token or hash", async () => {
    const first = await createToken(world, "pilot", "First");
    vi.setSystemTime(Date.now() + 1);
    const second = await createToken(world, "pilot", "Second");
    await createToken(world, "untracked", "Theirs");
    const listed = await listOf("pilot");
    expect(listed.tokens.map((t) => t.name)).toEqual(["Second", "First"]);
    const [stored] = await tokenRows();
    expect(listed.tokens[1]).toEqual({
      id: stored._id,
      name: "First",
      createdAt: stored._creationTime,
      expiresAt: first.expiresAt,
    });
    const text = JSON.stringify(listed);
    for (const secret of [first.token, second.token, stored.hash])
      expect(text).not.toContain(secret);
    expect(text).not.toContain("hash");
    expect((await listOf("untracked")).tokens.map((t) => t.name)).toEqual([
      "Theirs",
    ]);
  });

  it("leaves a revoked token out, keeps an expired one to revoke, and shows when it was last used", async () => {
    await createToken(world, "pilot", "Revoked");
    await createToken(world, "pilot", "Expired");
    await createToken(world, "pilot", "Used");
    const [revoked, expired, used] = await tokenRows();
    await revoke("pilot", revoked._id);
    await world.t.run(async (ctx) => {
      await ctx.db.patch(expired._id, { expiresAt: Date.now() - 1 });
      await ctx.db.patch(used._id, { lastUsedAt: 1234 });
    });
    const { tokens } = await listOf("pilot");
    expect(tokens.map((t) => [t.name, t.lastUsedAt])).toEqual(
      expect.arrayContaining([
        ["Expired", undefined],
        ["Used", 1234],
      ]),
    );
    expect(tokens.map((t) => t.name)).not.toContain("Revoked");
    expect(tokens).toHaveLength(2);
  });

  it("says whether MCP is allowed and where it is, and lists tokens while it is off", async () => {
    await createToken(world, "pilot");
    expect(await listOf("pilot")).toMatchObject({
      enabled: true,
      endpoint: `${SITE_URL}/mcp`,
    });
    await setMcpSwitch(world, false);
    const off = await listOf("pilot");
    expect(off.enabled).toBe(false);
    expect(off.tokens).toHaveLength(1);
  });

  it("says the endpoint is unknown when the deployment names no host", async () => {
    vi.stubEnv("CONVEX_SITE_URL", "");
    expect((await listOf("pilot")).endpoint).toBeNull();
  });

  it("needs a session", async () => {
    await expect(world.t.query(api.mcpTokens.list, {})).rejects.toThrow(
      SESSION_REFUSAL,
    );
  });
});

describe("the endpoint address", () => {
  it("is the deployment's HTTP host and /mcp, without a doubled slash", () => {
    expect(mcpEndpoint()).toBe(`${SITE_URL}/mcp`);
    vi.stubEnv("CONVEX_SITE_URL", `${SITE_URL}/`);
    expect(mcpEndpoint()).toBe(`${SITE_URL}/mcp`);
  });

  it("is null when the deployment names no host", () => {
    vi.stubEnv("CONVEX_SITE_URL", "");
    expect(mcpEndpoint()).toBeNull();
  });
});

describe("where a token's randomness comes from", () => {
  // A structural pin: a token drawn from Math.random is guessable from a few
  // outputs, and no behavioural test can tell it from a good one.
  const serverFiles = readdirSync("convex").filter(
    (name) => /^mcp\w*\.ts$/.test(name) && !name.endsWith(".test.ts"),
  );

  // Every statement of newToken, in order, so that code built between the
  // secure call and the token, such as bytes derived from a counter, fails
  // here. Comments and whitespace are not part of it.
  const NEW_TOKEN_SOURCE = [
    "function newToken(): string {",
    "const bytes = crypto.getRandomValues(new Uint8Array(TOKEN_BYTES));",
    "const base64 = btoa(String.fromCharCode(...bytes));",
    String.raw`return ( MCP_TOKEN_PREFIX + base64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") );`,
    "}",
  ].join(" ");

  it("builds newToken from the platform's secure generator, and from nothing else", () => {
    const source = readFileSync("convex/mcpTokens.ts", "utf8");
    const start = source.indexOf("function newToken(");
    const end = source.indexOf("\n}\n", start);
    expect(start).toBeGreaterThan(-1);
    const code = source
      .slice(start, end + "\n}".length)
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/^\s*\/\/.*$/gm, "")
      .replace(/\s+/g, " ")
      .trim();
    expect(code).toBe(NEW_TOKEN_SOURCE);
  });

  describe("with the generator's bytes fixed", () => {
    const TOKEN_BYTES = 32;
    // 0xfb 0xff 0xbf is the base64 of "+/+/": the two characters base64url
    // replaces, so the token also shows both replacements.
    const PATTERN = [0xfb, 0xff, 0xbf];
    afterEach(() => vi.restoreAllMocks());

    it("makes the token from exactly those bytes: base64url, no padding", async () => {
      const secure = crypto.getRandomValues.bind(crypto);
      const generator = vi
        .spyOn(crypto, "getRandomValues")
        .mockImplementation((array) => {
          if (!(array instanceof Uint8Array) || array.length !== TOKEN_BYTES)
            return secure(array);
          array.forEach((_, i) => (array[i] = PATTERN[i % PATTERN.length]));
          return array;
        });
      await allowMcp(world);
      const { token } = await createToken(world, "pilot");
      // Ten triples are "-_-_" each; the last two bytes, fb ff, are "-_8=".
      expect(token).toBe(`${MCP_TOKEN_PREFIX}${"-_-_".repeat(10)}-_8`);
      const drawn = generator.mock.calls.filter(
        ([array]) =>
          array instanceof Uint8Array && array.length === TOKEN_BYTES,
      );
      expect(drawn).toHaveLength(1);
    });
  });

  it("uses Math.random in no MCP server file", () => {
    expect(serverFiles).toEqual(
      expect.arrayContaining([
        "mcp.ts",
        "mcpProtocol.ts",
        "mcpSettings.ts",
        "mcpTokens.ts",
      ]),
    );
    const users = serverFiles.filter((name) =>
      readFileSync(`convex/${name}`, "utf8").includes("Math.random"),
    );
    expect(users).toEqual([]);
  });
});

describe("the shape a presented token must have", () => {
  const body = "a".repeat(43);

  it("hashes a well-shaped token to its stored SHA-256", async () => {
    const token = syntheticToken("b");
    expect(await hashMcpToken(token)).toBe(await sha256Hex(token));
    expect(
      await hashMcpToken(`${MCP_TOKEN_PREFIX}${"A-_9".repeat(10)}abc`),
    ).toMatch(HEX_SHA256);
  });

  it.each([
    ["empty", ""],
    ["the prefix alone", MCP_TOKEN_PREFIX],
    ["42 characters", `${MCP_TOKEN_PREFIX}${body.slice(1)}`],
    ["44 characters", `${MCP_TOKEN_PREFIX}${body}a`],
    ["another prefix", `xxx_pat_${body}`],
    ["an upper-case prefix", `${MCP_TOKEN_PREFIX.toUpperCase()}${body}`],
    ["no prefix", body],
    ["a plus sign", `${MCP_TOKEN_PREFIX}${body.slice(1)}+`],
    ["a slash", `${MCP_TOKEN_PREFIX}${body.slice(1)}/`],
    ["padding", `${MCP_TOKEN_PREFIX}${body.slice(1)}=`],
    ["a space", `${MCP_TOKEN_PREFIX}${body.slice(1)} `],
    ["a trailing newline", `${MCP_TOKEN_PREFIX}${body}\n`],
    ["a leading space", ` ${MCP_TOKEN_PREFIX}${body}`],
  ])("refuses %s before any hashing", async (_label, token) => {
    expect(await hashMcpToken(token)).toBeNull();
  });
});

describe("what makes a token usable", () => {
  const NOW = 1_000_000;
  const user = (fields: Partial<Doc<"users">> = {}) =>
    ({ _id: "u1", active: true, ...fields }) as Doc<"users">;
  const token = (fields: Partial<Doc<"mcpTokens">> = {}) =>
    ({ userId: "u1", expiresAt: NOW + 1, ...fields }) as Doc<"mcpTokens">;

  it("is an unrevoked, unexpired token of an existing, active account that is its own", () => {
    expect(mcpTokenUsable(token(), user(), NOW)).toBe(true);
  });

  it.each([
    ["revoked", token({ revokedAt: NOW - 1 }), user()],
    ["expired exactly now", token({ expiresAt: NOW }), user()],
    ["expired earlier", token({ expiresAt: NOW - 1 }), user()],
    ["owned by a missing account", token(), null],
    ["owned by a disabled account", token(), user({ active: false })],
    ["owned by an account with no flag", token(), user({ active: undefined })],
    ["owned by someone else", token(), user({ _id: "u2" as Id<"users"> })],
  ])("is not usable when %s", (_label, row, owner) => {
    expect(mcpTokenUsable(row, owner, NOW)).toBe(false);
  });
});

describe("admitting a request", () => {
  beforeEach(() => allowMcp(world));
  const admit = (hash: string) =>
    world.t.mutation(internal.mcpTokens.admit, { hash });

  it("says whose request it is for a live token, and only then", async () => {
    const { token } = await createToken(world, "pilot");
    const [row] = await tokenRows();
    expect(await admit((await hashMcpToken(token))!)).toEqual({
      ok: true,
      userId: idOf("pilot"),
      tokenId: row._id,
    });
    expect(await admit(await sha256Hex(syntheticToken()))).toEqual({
      ok: false,
      refusal: "unauthorized",
    });
  });

  it("refuses with 'off' before reading any token while the switch is off", async () => {
    const { token } = await createToken(world, "pilot");
    await setMcpSwitch(world, false);
    const hash = (await hashMcpToken(token))!;
    expect(await admit(hash)).toEqual({ ok: false, refusal: "off" });
    expect(await admit("not even a hash")).toEqual({
      ok: false,
      refusal: "off",
    });
    await setMcpSwitch(world, true);
    expect((await admit(hash)).ok).toBe(true);
  });

  it("refuses a revoked token, and a disabled account's unrevoked one", async () => {
    const pilot = await createToken(world, "pilot");
    const retiredBoard = await createToken(world, "retiredBoard");
    const [pilotRow] = await tokenRows();
    await revoke("pilot", pilotRow._id);
    await world.t.run((ctx) =>
      ctx.db.patch(idOf("retiredBoard"), { active: false }),
    );
    for (const { token } of [pilot, retiredBoard])
      expect(await admit((await hashMcpToken(token))!)).toEqual({
        ok: false,
        refusal: "unauthorized",
      });
  });

  it("refuses a token the moment it expires", async () => {
    const { token, expiresAt } = await createToken(world, "pilot");
    const hash = (await hashMcpToken(token))!;
    vi.setSystemTime(expiresAt - 1);
    expect((await admit(hash)).ok).toBe(true);
    vi.setSystemTime(expiresAt);
    expect(await admit(hash)).toEqual({ ok: false, refusal: "unauthorized" });
  });

  describe("allowances", () => {
    // Windows are aligned to the epoch: sit well inside a minute so a
    // pinned clock cannot roll one over mid-test.
    beforeEach(() => {
      vi.setSystemTime(Math.floor(Date.now() / MINUTE) * MINUTE + 10_000);
    });
    const hashOf = async (role: McpRole, name: string) => {
      const { token } = await createToken(world, role, name);
      return (await hashMcpToken(token))!;
    };

    it(`refuses the request after ${MCP_REQUESTS_PER_MINUTE} in a minute, per token, and lets it through the next minute`, async () => {
      const busy = await hashOf("pilot", "Busy");
      const quiet = await hashOf("untracked", "Quiet");
      for (let i = 0; i < MCP_REQUESTS_PER_MINUTE; i++)
        expect((await admit(busy)).ok).toBe(true);
      expect(await admit(busy)).toEqual({ ok: false, refusal: "rate-limited" });
      expect((await admit(quiet)).ok).toBe(true);
      vi.setSystemTime(Date.now() + MINUTE);
      expect((await admit(busy)).ok).toBe(true);
    });

    it(`refuses the request after ${MCP_REQUESTS_PER_DAY} in a day, whatever the minute`, async () => {
      const hash = await hashOf("pilot", "Busy");
      const [row] = await tokenRows();
      const now = Date.now();
      await world.t.run((ctx) =>
        ctx.db.insert("rateLimits", {
          key: `mcp:day:${row._id}`,
          windowStart: now - (now % DAY),
          count: MCP_REQUESTS_PER_DAY - 1,
        }),
      );
      expect((await admit(hash)).ok).toBe(true);
      expect(await admit(hash)).toEqual({ ok: false, refusal: "rate-limited" });
    });

    it("spends nothing on a refused token, and answers 'unauthorized' before counting", async () => {
      const hash = await hashOf("pilot", "Revoked");
      const [row] = await tokenRows();
      await revoke("pilot", row._id);
      for (let i = 0; i < MCP_REQUESTS_PER_MINUTE + 1; i++)
        expect(await admit(hash)).toEqual({
          ok: false,
          refusal: "unauthorized",
        });
      const counters = await world.t.run((ctx) =>
        ctx.db.query("rateLimits").collect(),
      );
      expect(counters.filter((c) => c.key.startsWith("mcp:"))).toEqual([]);
    });

    it("records when a token was last used at most every 15 minutes", async () => {
      const hash = await hashOf("pilot", "Desktop tool");
      const lastUsed = async () => (await tokenRows())[0].lastUsedAt;
      const start = Date.now();
      await admit(hash);
      const first = await lastUsed();
      expectFrom(first, start);
      vi.setSystemTime(start + 14 * MINUTE);
      await admit(hash);
      expect(await lastUsed()).toBe(first);
      vi.setSystemTime(start + 16 * MINUTE);
      await admit(hash);
      expectFrom(await lastUsed(), start + 16 * MINUTE);
    });
  });
});

describe("ending an account's tokens", () => {
  beforeEach(() => allowMcp(world));
  const revokeFor = (role: McpRole) =>
    world.t.run((ctx) => revokeMcpTokens(ctx, idOf(role)));

  it("revokes every unrevoked token of that account, expired ones too, and counts them", async () => {
    await createToken(world, "pilot", "Live");
    await createToken(world, "pilot", "Expired");
    await createToken(world, "pilot", "Already");
    await createToken(world, "untracked", "Not theirs");
    const rows = await tokenRows();
    const byName = (name: string) => rows.find((r) => r.name === name)!;
    await revoke("pilot", byName("Already")._id);
    const alreadyAt = (await tokenRows()).find(
      (r) => r.name === "Already",
    )!.revokedAt;
    vi.setSystemTime(Date.now() + HOUR);
    await world.t.run((ctx) =>
      ctx.db.patch(byName("Expired")._id, { expiresAt: Date.now() - 1 }),
    );
    const before = Date.now();
    expect(await revokeFor("pilot")).toBe(2);
    const after = await tokenRows();
    const state = (name: string) => after.find((r) => r.name === name)!;
    expectFrom(state("Live").revokedAt, before);
    expectFrom(state("Expired").revokedAt, before);
    expect(state("Already").revokedAt).toBe(alreadyAt);
    expect(state("Not theirs").revokedAt).toBeUndefined();
    expect(await revokeFor("pilot")).toBe(0);
  });

  it("revokes nothing for an account without tokens", async () => {
    expect(await revokeFor("pilot")).toBe(0);
  });
});

describe("revoking every token after a restore", () => {
  beforeEach(() => allowMcp(world));
  const revokeAll = () => world.t.mutation(internal.mcpTokens.revokeAll, {});

  it("revokes every unrevoked token of every account and audits once as the deploy", async () => {
    await createToken(world, "pilot", "A");
    await createToken(world, "pilot", "B");
    await createToken(world, "untracked", "C");
    const [first] = await tokenRows();
    await revoke("pilot", first._id);
    const revokedAt = (await tokenRows())[0].revokedAt;
    vi.setSystemTime(Date.now() + HOUR);
    expect(await revokeAll()).toBe(2);
    const rows = await tokenRows();
    expect(rows.every((row) => row.revokedAt !== undefined)).toBe(true);
    expect(rows[0].revokedAt).toBe(revokedAt);
    const entries = await auditRows("mcp.tokens.revoked_all");
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ actorId: "deploy" });
    expect(JSON.parse(entries[0].after!)).toEqual({ count: 2 });
  });

  it("audits again, with a count of 0, when asked a second time", async () => {
    await createToken(world, "pilot");
    await revokeAll();
    expect(await revokeAll()).toBe(0);
    const counts = (await auditRows("mcp.tokens.revoked_all")).map(
      (entry) => JSON.parse(entry.after!).count,
    );
    expect(counts).toEqual([1, 0]);
  });
});
