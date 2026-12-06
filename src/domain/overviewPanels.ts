/**
 * Responsibility: Decides what the Overview's maintenance outlook and AD
 *   cards list and how many rows a page of each holds.
 * Layer: Domain. Pure functions; no I/O, no React.
 * Dependencies: ./airworthiness, ./adOwnership, ./faaCandidateReview,
 *   ./model (types).
 *
 * On wide screens the two cards sit side by side at one height, so they page
 * at one shared size instead of scrolling inside the card.
 */
import { adAircraftUuid } from "./adOwnership";
import { adStatus, SETTLED_AD_STATUSES, type AD } from "./airworthiness";
import { monitoringReviewCandidates } from "./faaCandidateReview";
import type { Snapshot } from "./model";

/** Rows a paired card shows at least, so a short list still reads as a card. */
export const PAIRED_ROWS_MIN = 3;
/** Rows a paired card shows at most before it pages. */
export const PAIRED_ROWS_MAX = 6;
/** Rows a page holds where the cards stack (tablets and phones). */
export const STACKED_ROWS = 5;

const AD_ALERT_RANK: Readonly<Record<string, number>> = {
  Overdue: 0,
  "Due soon": 1,
};
const AD_ALERT_RANK_REST = 2;

/** One page of a card's rows. */
export interface PanelPage<Row> {
  /** The page shown, from 1, after clamping. */
  page: number;
  pageCount: number;
  rows: Row[];
  /** "Showing 4–6 of 8", as the app's other pagers word it. */
  rangeText: string;
}

/**
 * The ADs that still need someone's attention, most urgent first.
 *
 * @param s - The scoped snapshot.
 * @param aircraftUuid - One aircraft's ADs; every aircraft when omitted.
 * @returns Unsettled ADs (not in {@link SETTLED_AD_STATUSES}): overdue first,
 *   then due soon, then the rest (needs review, due not set, counter
 *   unavailable), each group in recorded order.
 */
export function adAlertRecords(s: Snapshot, aircraftUuid?: string): AD[] {
  const rank = (r: AD) => AD_ALERT_RANK[adStatus(s, r)] ?? AD_ALERT_RANK_REST;
  return (s.airworthiness ?? [])
    .filter(
      (r) =>
        (!aircraftUuid || adAircraftUuid(s, r) === aircraftUuid) &&
        !SETTLED_AD_STATUSES.includes(adStatus(s, r)),
    )
    .sort((x, y) => rank(x) - rank(y));
}

/**
 * How many FAA documents found by monitoring still wait for a reviewer.
 *
 * @param s - The scoped snapshot.
 * @param aircraftUuid - One aircraft's monitors; every aircraft when omitted.
 */
export function pendingFaaReviews(s: Snapshot, aircraftUuid?: string): number {
  return (s.faaMonitors ?? [])
    .filter((m) => !aircraftUuid || m.aircraftUuid === aircraftUuid)
    .reduce(
      (n, m) =>
        n +
        monitoringReviewCandidates(s, m.aircraftUuid, m.candidates).filter(
          (c) => !c.reviewReason,
        ).length,
      0,
    );
}

/**
 * The one page size two side-by-side cards share, so both are the same
 * height with no scrolling inside either.
 *
 * @param first - Rows the first card lists.
 * @param second - Rows the second card lists.
 * @returns The shorter list's length, clamped to {@link PAIRED_ROWS_MIN} to
 *   {@link PAIRED_ROWS_MAX}; the shorter card then fits on one page and the
 *   longer pages at its size. With an empty card, the maximum.
 */
export function pairedPageSize(first: number, second: number): number {
  const shorter = Math.min(first, second);
  if (shorter === 0) return PAIRED_ROWS_MAX;
  return Math.min(PAIRED_ROWS_MAX, Math.max(PAIRED_ROWS_MIN, shorter));
}

/**
 * Cuts one page of a card's rows.
 *
 * @param rows - The whole list, already in display order.
 * @param page - Asked for from 1; outside the list it is clamped to the
 *   nearest real page.
 * @param size - Rows a page holds, at least 1.
 */
export function panelPage<Row>(
  rows: readonly Row[],
  page: number,
  size: number,
): PanelPage<Row> {
  const pageCount = Math.max(1, Math.ceil(rows.length / size));
  const shown = Math.min(pageCount, Math.max(1, Math.floor(page) || 1));
  const start = (shown - 1) * size;
  const visible = rows.slice(start, start + size);
  return {
    page: shown,
    pageCount,
    rows: visible,
    rangeText: rangeText(start, visible.length, rows.length),
  };
}

function rangeText(start: number, count: number, total: number): string {
  if (count === 0) return `Showing 0 of ${total}`;
  const first = start + 1;
  const last = start + count;
  const range = first === last ? `${first}` : `${first}–${last}`;
  return `Showing ${range} of ${total}`;
}
