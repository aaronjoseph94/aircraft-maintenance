/**
 * Responsibility: The Track flight button, which opens the Flight tracking
 *   screen on one aircraft.
 * Layer: UI. React component; who sees it is src/domain/trackingAccess.
 * Dependencies: @tanstack/react-router, @phosphor-icons/react,
 *   src/data/store.ts, src/domain/trackingAccess.ts.
 */
import { Link } from "@tanstack/react-router";
import { Broadcast } from "@phosphor-icons/react";
import { useWorkspace } from "../data/store";
import { trackingShown } from "../domain/trackingAccess";

const ICON_PX = 18;

/**
 * Track flight: a link to `/tracking?aircraft=<registration>`, which
 * focuses the aircraft there. It looks nothing up by itself.
 *
 * @param props.aircraftUuid - The aircraft, for the access check.
 * @param props.registration - Its registration, for the link and its name.
 * @returns Nothing unless `trackingShown` allows the aircraft.
 */
export function TrackFlightLink({
  aircraftUuid,
  registration,
}: {
  aircraftUuid: string;
  registration: string;
}) {
  const s = useWorkspace((x) => x.snapshot);
  if (!s || !trackingShown(s, aircraftUuid)) return null;
  return (
    <Link
      to="/tracking"
      search={{ aircraft: registration }}
      className="button small"
      aria-label={`Track flight ${registration}`}
    >
      <Broadcast size={ICON_PX} weight="regular" aria-hidden="true" />
      Track flight
    </Link>
  );
}
