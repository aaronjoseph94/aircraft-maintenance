/**
 * Responsibility: The records time zone setting's Convex functions.
 * Layer: Server. Convex functions; the zone rule is in ./recordsZone.
 * Dependencies: ./_generated/server, ./recordsZone.
 */
import { internalQuery } from "./_generated/server";
import { recordsZone } from "./recordsZone";

/**
 * The records time zone in force, for actions, which cannot read the
 * database themselves.
 *
 * @returns An IANA zone name Intl accepts; see `recordsZone` for the
 *   fallbacks.
 */
export const zone = internalQuery({
  args: {},
  handler: (ctx) => recordsZone(ctx),
});
