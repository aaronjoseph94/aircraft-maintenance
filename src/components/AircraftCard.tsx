/**
 * Responsibility: One aircraft's card on the Overview: identity and picture,
 *   the OK-to-fly answer with its reasons, the meter figures, the next
 *   inspection and the card's actions.
 * Layer: UI. Presentational React component; the caller computes the status
 *   and the next inspection from the domain.
 * Dependencies: react, @tanstack/react-router, @phosphor-icons/react,
 *   src/domain (aircraftStatus, aircraftType, fleet, model, readings),
 *   ./design, ./AircraftPicture, ./AircraftStatus, ./FlightReadiness,
 *   src/styles/screens/dashboard.css and aircraft-card-hero.css.
 */
import type { CSSProperties, ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import {
  AirplaneTakeoff,
  ArrowRight,
  CaretDown,
  Info,
  Package,
  Warning,
} from "@phosphor-icons/react";
import type { ShownAircraftStatus } from "../domain/aircraftStatus";
import { aircraftType } from "../domain/aircraftType";
import { operationalStatusLabels } from "../domain/fleet";
import {
  can,
  hours,
  recordedTotalSeconds,
  type Aircraft,
  type Snapshot,
} from "../domain/model";
import { SECONDS_PER_HOUR } from "../domain/readings";
import { AircraftPicture } from "./AircraftPicture";
import { AircraftStatusBadge, AircraftStatusReasons } from "./AircraftStatus";
import { ProgressTrack, StatusPill, type Tone } from "./design";
import { FlightReadinessLine } from "./FlightReadiness";
import "../styles/screens/dashboard.css";
import "../styles/screens/aircraft-card-hero.css";

const CARD_ART_WIDTH = 128;
const HERO_CLASS = " dash-card-hero";
const OPERATIONAL_TONES: Partial<Record<Aircraft["operationalStatus"], Tone>> =
  { grounded: "danger", maintenance: "warn" };

/** The most urgent inspection of an aircraft, in the words the card shows. */
export interface NextDue {
  /** The inspection's reference, or what to say when there is none. */
  reference: string;
  /** How much is left, or why that cannot be said. */
  remaining: string;
  tone: Tone;
  /** Share of the interval used, 0 to 1; absent when it cannot be drawn. */
  progress?: number;
  /** When it was last done, as shown. */
  last?: string;
  /** When it falls due, as shown. */
  due?: string;
}

/** What the Overview passes to draw one aircraft's card. */
export interface AircraftCardProps {
  aircraft: Aircraft;
  /** Position on the page; staggers the entrance animation. */
  index: number;
  /** True for the only card on its page, which fills the row as a hero. */
  lone: boolean;
  /** The workspace snapshot; the card reads the user's permissions from it. */
  s: Snapshot;
  status: ShownAircraftStatus;
  next: NextDue;
  /** Adds the profile status and the "Report a problem" link. */
  pilotView: boolean;
  /** Meter seconds of accepted flights since Monday. */
  weekSeconds: number;
  /** Opens the aircraft detail. */
  onView: () => void;
  /** Opens the flight form for this aircraft. */
  onLog: () => void;
  /** Shows the component service-limit warning. */
  componentWarning: boolean;
  /** Shows the "Parts need attention" pill. */
  partsAttention: boolean;
}

/**
 * The aircraft's card. Its three zones (identity, OK to fly, readings) stack
 * on a narrow card. A lone card shows the same zones as a hero where the
 * grid has three columns: a tinted identity panel with the actions, beside
 * the answer, the figures and the next inspection.
 *
 * @returns An `<article>` named by the registration. Log flight shows only
 *   with the flight permission on the aircraft, and "Report a problem" only
 *   in pilot view with the discrepancy permission. A lone card adds the
 *   class `dash-card-hero` and a "Next inspection" label that only the hero
 *   layout shows.
 */
export function AircraftCard(card: AircraftCardProps) {
  const { aircraft: a, index, status, pilotView } = card;
  const headingId = `dash-reg-${a.uuid}`;
  return (
    <article
      className={"ds-card rise lift dash-card" + (card.lone ? HERO_CLASS : "")}
      aria-labelledby={headingId}
      style={{ "--i": index } as CSSProperties}
    >
      <div className="dash-card-zone dash-card-who">
        <CardHead aircraft={a} headingId={headingId} />
        <div className="dash-card-flags">
          <AircraftStatusBadge status={status} />
        </div>
      </div>
      <div className="dash-card-zone dash-card-status">
        <div className="dash-card-ready">
          <FlightReadinessLine status={status} stacked />
        </div>
        {(status.reasons.length > 1 || pilotView || card.componentWarning) && (
          <CardNotes {...card} />
        )}
      </div>
      <CardReadings {...card} />
      <CardActions {...card} />
    </article>
  );
}

/**
 * One labelled figure in a list of an aircraft's meter readings.
 *
 * @param props.term - The figure's label.
 * @param props.children - Its value.
 */
export function Meter({
  term,
  children,
}: {
  term: ReactNode;
  children: ReactNode;
}) {
  return (
    <div>
      <dt>{term}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/**
 * A duration in hours with a small "h" after it.
 *
 * @param props.seconds - The duration, in seconds.
 */
export function HoursValue({ seconds }: { seconds: number }) {
  return (
    <>
      {hours(seconds)}
      <span className="dash-unit"> h</span>
    </>
  );
}

/**
 * The tone of an aircraft's profile status.
 *
 * @param a - The aircraft.
 * @returns "danger" when grounded, "warn" when in maintenance, otherwise
 *   "neutral".
 */
export function operationalTone(a: Aircraft): Tone {
  return OPERATIONAL_TONES[a.operationalStatus] ?? "neutral";
}

const tenths = (seconds: number) => (seconds / SECONDS_PER_HOUR).toFixed(1);

function CardHead({
  aircraft: a,
  headingId,
}: {
  aircraft: Aircraft;
  headingId: string;
}) {
  return (
    <header className="dash-card-head">
      <div className="dash-card-id">
        <h3 id={headingId}>{a.registration}</h3>
        <p className="dash-card-model" title={`${a.make} ${a.model}`}>
          {aircraftType(a)}
          <span className="dash-card-program">
            {" · "}
            {a.program || "No program assigned"}
          </span>
        </p>
      </div>
      <AircraftPicture
        aircraft={a}
        width={CARD_ART_WIDTH}
        className="dash-card-art"
      />
    </header>
  );
}

// The OK-to-fly line already gives the first reason in full, so the whole
// list shows only when there are more, folded to keep the card short. The
// profile status and the component warning stay in view.
function CardNotes({
  aircraft: a,
  status,
  pilotView,
  componentWarning,
}: AircraftCardProps) {
  return (
    <div className="dash-card-notes">
      {pilotView && (
        <StatusPill tone={operationalTone(a)} icon={Info}>
          Profile status: {operationalStatusLabels[a.operationalStatus]}
        </StatusPill>
      )}
      {componentWarning && (
        <p className="dash-card-warning">
          <Warning size={16} aria-hidden="true" />
          Component service limits need maintenance review.
        </p>
      )}
      {status.reasons.length > 1 && (
        <details className="dash-card-reasons">
          <summary>
            Show all {status.reasons.length} reasons
            <CaretDown size={14} aria-hidden="true" />
          </summary>
          <AircraftStatusReasons
            status={status}
            label={`${a.registration} status reasons`}
          />
        </details>
      )}
    </div>
  );
}

function CardReadings(card: AircraftCardProps) {
  return (
    <div className="dash-card-zone dash-card-readings">
      <CardMeters aircraft={card.aircraft} weekSeconds={card.weekSeconds} />
      {card.lone && (
        <span className="dash-card-next-label">Next inspection</span>
      )}
      <CardTimeline next={card.next} />
      {card.partsAttention && (
        <StatusPill tone="warn" icon={Package} className="dash-card-parts">
          Parts need attention
        </StatusPill>
      )}
    </div>
  );
}

function CardMeters({
  aircraft: a,
  weekSeconds,
}: {
  aircraft: Aircraft;
  weekSeconds: number;
}) {
  // Total time is read from the aircraft's own meter, which can lack a
  // reading; the card says so instead of failing the whole page.
  const total = recordedTotalSeconds(a);
  return (
    <dl className="ds-facts dash-meters">
      <Meter term="Total">
        {total === undefined ? "Not recorded" : <HoursValue seconds={total} />}
      </Meter>
      <Meter term="Hobbs">{tenths(a.currentHobbs)}</Meter>
      <Meter term="Tach">{tenths(a.currentTach)}</Meter>
      <Meter term="Landings">{a.landings.toLocaleString()}</Meter>
      {a.turbine && <Meter term="Cycles">{a.cycles.toLocaleString()}</Meter>}
      <Meter term="This week">
        {tenths(weekSeconds)}
        <span className="dash-unit"> h</span>
      </Meter>
    </dl>
  );
}

function CardTimeline({ next }: { next: NextDue }) {
  const pct =
    next.progress === undefined
      ? undefined
      : Math.round(Math.min(1, Math.max(0, next.progress)) * 100);
  return (
    <div className="dash-timeline">
      <div className="dash-timeline-row">
        <span className="dash-timeline-ref" title={next.reference}>
          {next.reference}
        </span>
        <strong className="dash-timeline-value">
          <span
            className={"dash-dot dash-dot-" + next.tone}
            aria-hidden="true"
          />
          {next.remaining}
        </strong>
      </div>
      {pct !== undefined && (
        <ProgressTrack
          value={pct / 100}
          tone={next.tone}
          label={`${next.reference}: ${pct}% of the interval used`}
        />
      )}
      {(next.last || next.due) && (
        <div className="dash-timeline-marks">
          {next.last && <span>Last {next.last}</span>}
          {next.due && (
            <span className="dash-timeline-due">Due {next.due}</span>
          )}
        </div>
      )}
    </div>
  );
}

function CardActions({
  aircraft: a,
  s,
  pilotView,
  onView,
  onLog,
}: AircraftCardProps) {
  return (
    <div className="ds-card-foot dash-card-actions">
      {can(s, a.uuid, "flight") && (
        <button type="button" className="button primary small" onClick={onLog}>
          <AirplaneTakeoff size={16} aria-hidden="true" /> Log flight
        </button>
      )}
      <div className="dash-card-links">
        {pilotView && can(s, a.uuid, "discrepancy") && (
          <Link className="ds-link" to="/discrepancies">
            Report a problem
          </Link>
        )}
        <button type="button" className="ds-link" onClick={onView}>
          View aircraft <ArrowRight size={15} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
