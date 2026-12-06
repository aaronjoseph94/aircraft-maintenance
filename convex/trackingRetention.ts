/**
 * Responsibility: Removes stored positions once their provider's terms no
 *   longer let the install keep them (Flightradar24: 30 days from receipt).
 * Layer: Server. One internal mutation, run daily by convex/crons.ts.
 * Dependencies: convex/_generated, src/domain (tracking, trackingProviders).
 *
 * Only the position cache can hold such data: stored routes never come from
 * a provider with a storage limit (convex/tracking.ts appendTrack), and the
 * change log records no positions (ADR-0021).
 */
import { internalMutation } from "./_generated/server";
import { STORAGE_SWEEP_MS } from "../src/domain/tracking";
import { positionExpired } from "../src/domain/trackingProviders";

/**
 * Clears each cached position its provider's storage limit has reached,
 * counting the sweep interval so none outlives the limit between runs. The
 * row stays, with when the aircraft was last looked up, so the shared cache
 * still spaces out lookups; positions of providers without a limit are kept.
 *
 * @returns How many positions were cleared.
 */
export const expirePositions = internalMutation({
  args: {},
  handler: async (ctx): Promise<number> => {
    const now = Date.now();
    let cleared = 0;
    // One row per aircraft, so the whole cache fits one transaction.
    for (const row of await ctx.db.query("trackingPositions").collect()) {
      if (!row.position) continue;
      if (!positionExpired(row.position, now, STORAGE_SWEEP_MS)) continue;
      await ctx.db.patch(row._id, { position: undefined });
      cleared++;
    }
    return cleared;
  },
});
