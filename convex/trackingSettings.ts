/**
 * Responsibility: The system administrator's flight-tracking settings and
 *   provider keys: saving them, audited, and reading a sealed key for a call.
 * Layer: Server. A public action and mutation over internal steps; the
 *   rules are src/domain/tracking.
 * Dependencies: convex (access, secrets, trackingSnapshot,
 *   userErrors, validators), src/domain (rejection, tracking), zod.
 */
import { ConvexError, v } from "convex/values";
import { z } from "zod";
import {
  action,
  internalMutation,
  internalQuery,
  mutation,
  type MutationCtx,
} from "./_generated/server";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { admin, audit } from "./access";
import { SEALED_V2, sealSecret } from "./secrets";
import {
  keyField,
  monthSpend,
  readTracking,
  trackingSecret,
  type StoredTracking,
} from "./trackingSnapshot";
import { exposeRejections } from "./userErrors";
import { trackingProvider, trackingSettingsValidator } from "./validators";
import { STALE_RECORD_MESSAGE } from "../src/domain/rejection";
import {
  TRACKING_KEY_ENTITY,
  TRACKING_SETTINGS_ENTITY,
  assertBudgetWithinCap,
  assertUnitUnchanged,
  settingsChange,
  trackingKeySchema,
  trackingMonth,
  trackingSettingsSchema,
} from "../src/domain/tracking";
import type { TrackingSettings } from "../src/domain/trackingTypes";

// trackingKeySchema caps the key at 256 ASCII characters, at most 405 sealed
// under the longest key id (as convex/addressVerification.ts).
const MAX_SEALED_KEY_LENGTH = 405;

const sealedKey = z.string().max(MAX_SEALED_KEY_LENGTH).regex(SEALED_V2);

/**
 * Saves a provider's API key, sealed. It is never returned, logged or
 * audited; the snapshot says only whether one is saved.
 *
 * @param provider - The provider the key is for.
 * @param key - The key as the provider issued it.
 * @param version - The settings version the form was loaded with.
 * @returns null. Bumps the settings version and audits
 *   `tracking.key.updated` with the provider and version.
 * @throws {ConvexError} "Administrator permission required.", before the key
 *   is read; "Enter the provider's API key: 16 to 256 letters, digits or
 *   symbols, without spaces."; the sealing errors of `sealSecret`;
 *   STALE_RECORD_MESSAGE for a stale version.
 */
export const replaceKey = action({
  args: { provider: trackingProvider, key: v.string(), version: v.number() },
  handler: async (ctx, args): Promise<null> => {
    await ctx.runQuery(internal.trackingSettings.authorizeAdmin, {});
    const key = exposeRejections(() => trackingKeySchema.parse(args.key));
    const sealed = await sealSecret(key, trackingSecret(args.provider));
    await ctx.runMutation(internal.trackingSettings.commitKey, {
      provider: args.provider,
      key: sealed,
      version: args.version,
    });
    return null;
  },
});

/**
 * Changes the tracking settings: on or off, the provider, the monthly budget,
 * its dollar cap and the price table.
 *
 * @param settings - The settings, with the version the form was loaded with.
 *   Without a cap (a form from before it was settable) the stored cap stays,
 *   and a provider without prices keeps its stored ones.
 * @returns null. Stores them at the next version and audits
 *   `tracking.settings.updated` with the old and new on/off, provider,
 *   budget, cap and version (and prices when they changed).
 * @throws {ConvexError} "Administrator permission required."; "The monthly
 *   tracking cap must be more than $0 and at most $200."; "The monthly
 *   tracking budget can't be more than $<cap>."; "Enter the dollars one
 *   tracking credit costs."; "Enter a price above 0 for each tracking
 *   call."; a field's validation message; STALE_RECORD_MESSAGE for a stale
 *   version; "Change the billing unit at the start of a month; this provider
 *   already has spend this month." for a unit change of a provider with
 *   spend in the billing month (`trackingMonth`).
 */
export const saveSettings = mutation({
  args: { settings: trackingSettingsValidator },
  handler: async (ctx, args) => {
    const user = await admin(ctx);
    const stored = await readTracking(ctx);
    // A form from before a provider was added sends no prices for it, and
    // one from before the cap was settable sends no cap; each keeps the
    // stored value rather than resetting it.
    const prices = { ...stored.settings.prices, ...args.settings.prices };
    const monthlyCapUsd =
      args.settings.monthlyCapUsd ?? stored.settings.monthlyCapUsd;
    const settings = exposeRejections(() => {
      const parsed = trackingSettingsSchema.parse({
        ...args.settings,
        prices,
        monthlyCapUsd,
      });
      assertBudgetWithinCap(parsed);
      return parsed;
    });
    assertVersion(stored, settings.version);
    const { units } = await monthSpend(ctx, trackingMonth(Date.now()));
    exposeRejections(() =>
      assertUnitUnchanged(stored.settings, settings, units),
    );
    const next = { ...settings, version: settings.version + 1 };
    await writeRow(ctx, stored, { settings: next });
    await audit(
      ctx,
      user._id,
      "tracking.settings.updated",
      TRACKING_SETTINGS_ENTITY,
      {
        before: settingsChange(stored.settings, next),
        after: settingsChange(next, stored.settings),
      },
    );
    return null;
  },
});

/**
 * Reads a provider's sealed key, for an action about to call it. Checks no
 * access: only `callProvider` runs it, after `reserve`.
 *
 * @returns The sealed key, or "" when none is saved.
 */
export const secret = internalQuery({
  args: { provider: trackingProvider },
  handler: async (ctx, { provider }) => {
    const { row } = await readTracking(ctx);
    return row?.[keyField(provider)] ?? "";
  },
});

/**
 * Refuses anyone but a system administrator, for actions to call first.
 *
 * @throws {ConvexError} "Administrator permission required."
 */
export const authorizeAdmin = internalQuery({
  args: {},
  handler: async (ctx) => {
    await admin(ctx);
    return null;
  },
});

/**
 * Saves a key {@link replaceKey} has sealed.
 *
 * @returns null; audits as {@link replaceKey}.
 * @throws {ConvexError} "Administrator permission required.";
 *   STALE_RECORD_MESSAGE for a stale version.
 * @throws {z.ZodError} After the version check, for a key that is not sealed
 *   (v2) or too long.
 */
export const commitKey = internalMutation({
  args: { provider: trackingProvider, key: v.string(), version: v.number() },
  handler: async (ctx, args) => {
    const user = await admin(ctx);
    const stored = await readTracking(ctx);
    assertVersion(stored, args.version);
    const version = args.version + 1;
    await writeRow(ctx, stored, {
      settings: { ...stored.settings, version },
      [keyField(args.provider)]: sealedKey.parse(args.key),
    });
    await audit(ctx, user._id, "tracking.key.updated", TRACKING_KEY_ENTITY, {
      after: { provider: args.provider, version },
    });
    return null;
  },
});

function assertVersion(stored: StoredTracking, version: number): void {
  if (stored.settings.version !== version)
    throw new ConvexError(STALE_RECORD_MESSAGE);
}

async function writeRow(
  ctx: MutationCtx,
  { row }: StoredTracking,
  fields: Partial<Omit<Doc<"trackingSettings">, "_id" | "_creationTime">> & {
    settings: TrackingSettings;
  },
) {
  const updatedAt = Date.now();
  if (row) await ctx.db.patch(row._id, { ...fields, updatedAt });
  else await ctx.db.insert("trackingSettings", { ...fields, updatedAt });
}
