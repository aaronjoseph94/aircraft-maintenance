/**
 * Responsibility: Reads the stored Ask AI row and the monthly ledger, and
 *   decides whether the saved key may be used and what of that a member who
 *   is no administrator may learn.
 * Layer: Server. Convex reads only; checks no access.
 * Dependencies: convex/_generated, convex/secrets (types),
 *   src/domain/assistantSettings.
 *
 * The one reader of the row, as convex/trackingSnapshot.ts is for tracking,
 * so what leaves the server about the key (whether one is saved) is decided
 * here.
 */
import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import type { SecretContext } from "./secrets";
import {
  DEFAULT_ASSISTANT_SETTINGS,
  assistantBaseUrl,
  isApiRoot,
  type AssistantAvailability,
  type AssistantSettings,
} from "../src/domain/assistantSettings";

type Ctx = QueryCtx | MutationCtx;

/** Where the Ask AI key is sealed: the `key` field of the one row. */
export const ASSISTANT_SECRET: SecretContext = {
  table: "assistantSettings",
  programUuid: "",
  field: "key",
};

/** The Ask AI row as stored, with its settings (defaults before any). */
export interface StoredAssistant {
  row: Doc<"assistantSettings"> | null;
  settings: AssistantSettings;
}

/** A stored Ask AI row whose sealed key may be used for its settings. */
export type StoredAssistantWithKey = StoredAssistant & {
  row: Doc<"assistantSettings"> & { key: string };
};

/**
 * Reads the one Ask AI row.
 *
 * @returns The row, or null before a system administrator saves anything,
 *   and its settings (DEFAULT_ASSISTANT_SETTINGS: off, version 0).
 */
export async function readAssistant(ctx: Ctx): Promise<StoredAssistant> {
  const row = await ctx.db.query("assistantSettings").unique();
  return { row, settings: row?.settings ?? DEFAULT_ASSISTANT_SETTINGS };
}

/**
 * Whether the saved key was saved for the provider and API root the
 * settings name now. A key is never sent anywhere else, so changing either
 * makes it unusable until an administrator enters it again.
 *
 * @param stored - The row and settings from {@link readAssistant}.
 * @returns True, and narrows `stored` to one with a key, only when a key is
 *   saved for both the provider and the API root in force.
 */
export function keyMatches(
  stored: StoredAssistant,
): stored is StoredAssistantWithKey {
  const { row, settings } = stored;
  return Boolean(
    row?.key &&
    row.keyProvider === settings.provider &&
    row.keyBaseUrl === assistantBaseUrl(settings),
  );
}

/**
 * What a member who is no administrator may learn: that questions would be
 * admitted (switched on, a key saved for the provider and API root in force,
 * and that root a public https address, as admission checks) and the
 * provider's id.
 *
 * @param stored - The row and settings from {@link readAssistant}.
 * @returns On with the provider's id, or off; never the address, model,
 *   prices, cap, spend or any part of the key.
 */
export function availabilityOf(stored: StoredAssistant): AssistantAvailability {
  const { settings } = stored;
  const usable =
    settings.enabled &&
    keyMatches(stored) &&
    isApiRoot(assistantBaseUrl(settings));
  return usable ? { on: true, provider: settings.provider } : { on: false };
}

/**
 * A month's Ask AI spend across programs and people. Reads one ledger row
 * per person and program that asked that month.
 *
 * @param month - The cap month, YYYY-MM (`capMonth`).
 * @returns Micro-dollars; 0 before the month's first call.
 */
export async function monthSpendMicros(
  ctx: Ctx,
  month: string,
): Promise<number> {
  const rows = await ctx.db
    .query("assistantUsage")
    .withIndex("month", (q) => q.eq("month", month))
    .collect();
  return rows.reduce((sum, row) => sum + row.costMicros, 0);
}
