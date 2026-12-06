/**
 * Responsibility: Helpers the Ask AI server suites share: a synthetic key,
 *   saving the settings and the key as a system administrator would, and
 *   reading every table as text to prove a value is stored nowhere.
 * Layer: Test. Fixture for convex-test suites; never shipped.
 * Dependencies: convex-test, convex/schema.ts, convex/_generated,
 *   src/domain/assistantSettings.ts, tests/fixtures/trackingWorld.
 *
 * Builds on the flight-tracking world (two Flight Programs and a signed-in
 * member for each role). No test reaches a provider: each stubs fetch.
 */
import type { TestConvex } from "convex-test";
import schema from "../../convex/schema";
import { api } from "../../convex/_generated/api";
import type { TableNames } from "../../convex/_generated/dataModel";
import type { AssistantSettings } from "../../src/domain/assistantSettings";
import type { TrackingWorld } from "./trackingWorld";

/** A made-up key that matches no provider's key shape. */
export const ASK_KEY = "test-key-not-a-real-secret-0001";
/** The refusal of every function only a system administrator may call. */
export const ADMIN_REFUSAL = "Administrator permission required.";
/** The refusal of a call with no active account and session. */
export const SESSION_REFUSAL = "An active account and session are required.";

const TABLES = Object.keys(schema.tables) as TableNames[];

/**
 * Every row of every table, as one string, so a test can look for text that
 * must be stored nowhere.
 *
 * @param t - The deployment.
 * @returns The rows as JSON text.
 */
export async function everyRow(t: TestConvex<typeof schema>): Promise<string> {
  return t.run(async (ctx) => {
    const rows: Record<string, unknown[]> = {};
    for (const table of TABLES)
      rows[table] = await ctx.db.query(table).collect();
    return JSON.stringify(rows);
  });
}

/**
 * The Ask AI status as a system administrator reads it.
 *
 * @param world - The seeded world.
 */
export function assistantStatus(world: TrackingWorld) {
  return world.as("admin").query(api.assistantSettings.status, {});
}

/**
 * Saves the Ask AI settings as a system administrator, over the current ones.
 *
 * @param world - The seeded world.
 * @param changes - The fields to change.
 */
export async function saveAssistantSettings(
  world: TrackingWorld,
  changes: Partial<AssistantSettings> = {},
) {
  const { settings } = await assistantStatus(world);
  await world.as("admin").mutation(api.assistantSettings.saveSettings, {
    settings: { ...settings, ...changes },
  });
}

/**
 * Saves a key as a system administrator, for the provider now chosen.
 *
 * @param world - The seeded world.
 * @param key - The key; the synthetic one by default.
 */
export async function saveAssistantKey(world: TrackingWorld, key = ASK_KEY) {
  const { settings } = await assistantStatus(world);
  await world
    .as("admin")
    .action(api.assistantSettings.replaceKey, {
      key,
      version: settings.version,
    });
}

/**
 * Switches Ask AI on and saves the synthetic key, as an administrator would.
 *
 * @param world - The seeded world.
 * @param changes - Settings to change on the way, such as a cap.
 */
export async function switchAssistantOn(
  world: TrackingWorld,
  changes: Partial<AssistantSettings> = {},
) {
  await saveAssistantSettings(world, { enabled: true, ...changes });
  await saveAssistantKey(world);
}
