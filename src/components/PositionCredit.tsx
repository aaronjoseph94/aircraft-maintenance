/**
 * Responsibility: Credits the tracking providers whose terms ask for it,
 *   beside the positions they supplied.
 * Layer: UI. Presentational React component; no workspace data.
 * Dependencies: src/domain/trackingProviders.ts (positionCredits),
 *   src/domain/trackingTypes.ts, src/styles/tracking.css.
 *
 * Flightradar24's terms require a visible "Flightradar24" credit wherever
 * its data shows (ADR-0018).
 */
import { positionCredits } from "../domain/trackingProviders";
import type { TrackingProvider } from "../domain/trackingTypes";
import "../styles/tracking.css";

/**
 * The credit line for the positions on show.
 *
 * @param props.providers - The provider of each position shown; positions
 *   without one (none yet) may be passed as undefined.
 * @returns "Positions: <provider>" (each credited provider once, in the
 *   order first shown), or nothing when no shown provider asks for credit.
 */
export function PositionCredit({
  providers,
}: {
  providers: readonly (TrackingProvider | undefined)[];
}) {
  const credits = positionCredits(providers);
  if (credits.length === 0) return null;
  return (
    <p className="tracking-credit">{`Positions: ${credits.join(", ")}`}</p>
  );
}
