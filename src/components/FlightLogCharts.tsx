/**
 * Responsibility: The flight log's summary figures and its two weekly
 *   charts, Hobbs hours flown and flights, for the flights the log's filters
 *   list.
 * Layer: UI. Presentation over the flights it is given; no business rules.
 * Dependencies: react, src/domain/flightLog.ts (weekly figures),
 *   src/domain/model.ts (types, hours), ./charts, ./design.
 */
import type { ReactNode } from "react";
import { weeklyFlightActivity } from "../domain/flightLog";
import { hours, type Flight } from "../domain/model";
import { BarChart, type ChartSeries } from "./charts";
import { SectionHeading, StatsStrip, StatTile } from "./design";

const CHART_HEIGHT = 150;
const WEEK_LABEL = "Week starting";
const HOURS_SERIES: ChartSeries[] = [{ key: "hours", label: "Hobbs hours" }];
const FLIGHTS_SERIES: ChartSeries[] = [
  { key: "flights", label: "Flights", tone: "3" },
];
const hoursText = (hours: number) => `${hours.toFixed(1)} h`;

/**
 * Four figures over the flight log: flights, Hobbs hours, landings and the
 * flights held for review.
 *
 * @param props.flights - Every flight matching the log's filters, not only
 *   the page shown.
 * @returns The strip, or nothing when no flight is listed. A flight missing
 *   a Hobbs reading adds no hours, as in the weekly chart.
 */
export function FlightLogSummary({ flights }: { flights: readonly Flight[] }) {
  if (!flights.length) return null;
  const landings = flights.reduce((sum, f) => sum + f.landings, 0);
  const held = flights.filter((f) => f.status === "review").length;
  return (
    <StatsStrip className="rec-summary">
      <StatTile label="Flights in this view" value={flights.length} />
      <StatTile
        label="Hobbs hours"
        value={
          <>
            {hours(hobbsSeconds(flights))}
            <span className="rec-summary-unit"> h</span>
          </>
        }
      />
      <StatTile label="Landings" value={landings} />
      <StatTile
        label="Awaiting review"
        value={
          <span className="rec-summary-flag">
            {held}
            {held > 0 && (
              <span className="rec-summary-dot" aria-hidden="true" />
            )}
          </span>
        }
      />
    </StatsStrip>
  );
}

/**
 * Hobbs hours and flights per week over the twelve weeks up to the newest
 * listed flight, side by side.
 *
 * @param props.flights - Every flight matching the log's filters, not only
 *   the page shown.
 * @returns Two bar charts, each with its hidden data table, or nothing when
 *   no flight is listed.
 */
export function FlightLogCharts({ flights }: { flights: readonly Flight[] }) {
  const weeks = weeklyFlightActivity(flights);
  if (!weeks.length) return null;
  const total = weeks.reduce((sum, week) => sum + week.hours, 0);
  const count = weeks.reduce((sum, week) => sum + week.flights, 0);
  const rows = weeks.map(({ label, hours, flights }) => ({
    label,
    values: { hours, flights },
  }));
  return (
    <section
      className="rec-charts rise"
      aria-label="Flights in this view by week"
    >
      <ChartCard
        title="Hours flown"
        note={`${hoursText(total)} on the Hobbs meter over ${weeks.length} weeks`}
      >
        <BarChart
          label="Hobbs hours flown per week"
          categoryLabel={WEEK_LABEL}
          rows={rows}
          series={HOURS_SERIES}
          format={hoursText}
          height={CHART_HEIGHT}
        />
      </ChartCard>
      <ChartCard title="Flights" note={`${count} over ${weeks.length} weeks`}>
        <BarChart
          label="Flights per week"
          categoryLabel={WEEK_LABEL}
          rows={rows}
          series={FLIGHTS_SERIES}
          wholeNumbers
          height={CHART_HEIGHT}
        />
      </ChartCard>
    </section>
  );
}

function ChartCard({
  title,
  note,
  children,
}: {
  title: string;
  note: string;
  children: ReactNode;
}) {
  return (
    <div className="ds-card">
      <SectionHeading title={title} note={note} />
      {children}
    </div>
  );
}

// Meter readings are stored in seconds; hobbsOff is where the flight began
// and hobbsOn where it ended (src/domain/model.ts).
function hobbsSeconds(flights: readonly Flight[]) {
  return flights.reduce((sum, f) => {
    if (f.hobbsOff === undefined || f.hobbsOn === undefined) return sum;
    return sum + Math.max(0, f.hobbsOn - f.hobbsOff);
  }, 0);
}
