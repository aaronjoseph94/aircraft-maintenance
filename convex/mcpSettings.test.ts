/**
 * Responsibility: Pins the MCP switch: off until a system administrator turns
 *   it on, changed by no one else, audited with its state before and after,
 *   and refused on a stale version, without a session or for a disabled
 *   administrator.
 * Layer: Test. convex-test suite; never shipped in the build.
 * Dependencies: vitest, convex/_generated, src/domain (mcpTokens, rejection),
 *   tests/fixtures (mcpWorld, toolWorld, trackingWorld).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { api } from "./_generated/api";
import { MCP_SETTINGS_ENTITY } from "../src/domain/mcpTokens";
import { STALE_RECORD_MESSAGE } from "../src/domain/rejection";
import {
  seedMcpWorld,
  setMcpSwitch,
  type McpRole,
} from "../tests/fixtures/mcpWorld";
import type { ToolWorld } from "../tests/fixtures/toolWorld";
import { restoreWorld } from "../tests/fixtures/trackingWorld";

const ADMIN_REFUSAL = "Administrator permission required.";
const SESSION_REFUSAL = "An active account and session are required.";
const NOT_ADMINISTRATORS: McpRole[] = [
  "pilot",
  "untracked",
  "owner",
  "retiredBoard",
  "outsider",
  "managerA",
  "managerB",
];

let world: ToolWorld;

beforeEach(async () => {
  world = await seedMcpWorld();
});
afterEach(restoreWorld);

const rows = () =>
  world.t.run(async (ctx) => ({
    settings: await ctx.db.query("mcpSettings").collect(),
    audit: (await ctx.db.query("audit").collect()).filter(
      (row) => row.action === "mcp.settings.updated",
    ),
  }));

describe("the MCP switch", () => {
  it("is off at version 0 until a system administrator saves it", async () => {
    expect(await world.as("admin").query(api.mcpSettings.status, {})).toEqual({
      enabled: false,
      version: 0,
    });
    expect((await rows()).settings).toEqual([]);
  });

  it("is turned on and off by a system administrator, each change audited", async () => {
    await setMcpSwitch(world, true);
    expect(await world.as("admin").query(api.mcpSettings.status, {})).toEqual({
      enabled: true,
      version: 1,
    });
    await setMcpSwitch(world, false);
    expect(await world.as("admin").query(api.mcpSettings.status, {})).toEqual({
      enabled: false,
      version: 2,
    });
    const { audit, settings } = await rows();
    expect(settings).toHaveLength(1);
    expect(audit.map((a) => [a.before, a.after])).toEqual([
      ['{"enabled":false}', '{"enabled":true}'],
      ['{"enabled":true}', '{"enabled":false}'],
    ]);
    expect(audit[0]).toMatchObject({
      actorId: world.ids.admin.userId,
      entityUuid: MCP_SETTINGS_ENTITY,
    });
  });

  it.each(NOT_ADMINISTRATORS)(
    "refuses %s, who may neither read nor change it",
    async (role) => {
      const caller = world.as(role);
      await expect(caller.query(api.mcpSettings.status, {})).rejects.toThrow(
        ADMIN_REFUSAL,
      );
      await expect(
        caller.mutation(api.mcpSettings.save, { enabled: true, version: 0 }),
      ).rejects.toThrow(ADMIN_REFUSAL);
      const { audit, settings } = await rows();
      expect([settings, audit]).toEqual([[], []]);
    },
  );

  it("refuses a caller with no session", async () => {
    await expect(world.t.query(api.mcpSettings.status, {})).rejects.toThrow(
      SESSION_REFUSAL,
    );
    await expect(
      world.t.mutation(api.mcpSettings.save, { enabled: true, version: 0 }),
    ).rejects.toThrow(SESSION_REFUSAL);
  });

  it("refuses an administrator whose account is disabled", async () => {
    await world.t.run((ctx) =>
      ctx.db.patch(world.ids.admin.userId, { active: false }),
    );
    await expect(
      world
        .as("admin")
        .mutation(api.mcpSettings.save, { enabled: true, version: 0 }),
    ).rejects.toThrow(SESSION_REFUSAL);
    expect((await rows()).settings).toEqual([]);
  });

  it("refuses a stale version and writes nothing", async () => {
    await setMcpSwitch(world, true);
    await expect(
      world
        .as("admin")
        .mutation(api.mcpSettings.save, { enabled: false, version: 0 }),
    ).rejects.toThrow(STALE_RECORD_MESSAGE);
    expect(await world.as("admin").query(api.mcpSettings.status, {})).toEqual({
      enabled: true,
      version: 1,
    });
    expect((await rows()).audit).toHaveLength(1);
  });
});
