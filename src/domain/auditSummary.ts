/**
 * Responsibility: The weekly summary of the change log for Flight Program
 *   administrators: action families, per-actor counts over a period, the
 *   notable events worth a second look, the CSV rows of the table, the
 *   families as parts of a whole for the summary's bar, and the period check.
 * Layer: Domain. Pure functions; no I/O, no React.
 * Dependencies: ./model (types, localDate), ./recordsTimeZone
 *   (midnightInZone), ./rejection, ./settingVersions.
 *
 * Older `user.sign_in_refused` entries, from the sign-in ADR-0015 removed,
 * are left out: they carry the email a stranger typed, and the count of them
 * was dropped on 23 Nov 2026. The change log still lists them (ADR-0005).
 */
import { localDate, type AuditEntry } from "./model";
import { midnightInZone } from "./recordsTimeZone";
import { Rejection } from "./rejection";
import { SETTING_KEYS } from "./settingVersions";

/** The kinds of work the summary groups actions into. */
export type ActionFamily =
  | "flights"
  | "maintenance"
  | "ads"
  | "workOrders"
  | "parts"
  | "access"
  | "faa"
  | "settings"
  | "other";

/**
 * Which family an action's type (the part before the dot) belongs to. A
 * type not listed is "other".
 */
const ACTION_FAMILIES: Readonly<Record<string, ActionFamily>> = {
  flight: "flights",
  discrepancy: "flights",
  plan: "flights",
  inspection: "maintenance",
  component: "maintenance",
  ad: "ads",
  taskCard: "workOrders",
  workOrder: "workOrders",
  stock: "parts",
  partsRequest: "parts",
  po: "parts",
  inventory: "parts",
  location: "parts",
  vendor: "parts",
  user: "access",
  group: "access",
  program: "access",
  faa: "faa",
  // Install-wide rows name no Flight Program, so only a system administrator
  // in Unassigned records counts them (readsAccountWideAudit).
  ...Object.fromEntries(SETTING_KEYS.map((key) => [key, "settings" as const])),
  setupCode: "settings",
  emailSettings: "settings",
  // The AI tool connections switch and the restore-time revocation of every
  // token: install-wide rows like the other settings (ADR-0025).
  mcp: "settings",
};

/** The families in table order, with their column labels. */
export const FAMILY_LABELS: Readonly<Record<ActionFamily, string>> = {
  flights: "Flights and discrepancies",
  maintenance: "Inspections and components",
  ads: "ADs",
  workOrders: "Work orders and job cards",
  parts: "Parts and purchasing",
  access: "Users and access",
  faa: "FAA",
  settings: "Organization and system settings",
  other: "Other",
};

/** The families in table order. */
export const FAMILY_ORDER = Object.keys(FAMILY_LABELS) as ActionFamily[];

/**
 * A range of dates, inclusive. `fromMs` and `toMs`, when set, are the
 * midnights at its start and just after its end, in the records zone (or
 * this device's when that is unknown), so the days are not the server's.
 */
export interface SummaryPeriod {
  from: string;
  to: string;
  fromMs?: number;
  toMs?: number;
}

/** Why an entry is listed as notable. */
export type NotableKind =
  | "dispatch-override"
  | "permission-change"
  | "account-change"
  | "archive"
  | "correction";

/** One notable entry, without its recorded values. */
export interface NotableEvent {
  kind: NotableKind;
  uuid: string;
  at: number;
  actorId: string;
  action: string;
  entityUuid: string;
  aircraftUuid?: string;
  reason?: string;
}

/** One actor's row of the summary table. */
export interface ActorSummary {
  actorId: string;
  counts: Record<ActionFamily, number>;
  total: number;
}

/** The summary of a period's change log. */
export interface AuditSummary {
  period: SummaryPeriod;
  /** Entries in the period, older refused sign-ins left out. */
  total: number;
  /** Most active first; ties by actor id. */
  actors: ActorSummary[];
  families: Record<ActionFamily, number>;
  /** Newest first. */
  notable: NotableEvent[];
}

/** What the server returns: the summary, and whether its scan was cut short. */
export interface AuditSummaryResult {
  summary: AuditSummary;
  /** True when the scan budget ran out before the period's start, so older
   * entries in the period are not counted. */
  truncated: boolean;
  /** True when the reader sees account-wide entries (readsAccountWideAudit):
   * only then are password resets, sessions ended and permissions a system
   * administrator set among the entries. */
  accountWide: boolean;
}

const DAY_MS = 86_400_000;
const PERIOD_DAYS = { "7d": 7, "30d": 30 } as const;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const REFUSED_SIGN_IN = "user.sign_in_refused";
const DISPATCH_OVERRIDE = "flight.dispatch_override";
const ACCOUNT_ACTIONS: readonly string[] = [
  "user.created",
  "user.password_reset",
  "user.password_changed",
  "user.sessions_ended",
  "user.mcp_token_created",
  "user.mcp_token_revoked",
];
const PERMISSION_ACTIONS: readonly string[] = [
  "user.permissions_changed",
  "user.program_access_added",
  "user.program_access_changed",
];

/**
 * The family of an action.
 *
 * @param action - The stored action, such as "flight.reviewed".
 * @returns The family of its type, or "other".
 */
export function actionFamily(action: string): ActionFamily {
  return ACTION_FAMILIES[action.split(".")[0]] ?? "other";
}

/**
 * The last 7 or 30 days, ending today.
 *
 * @param kind - "7d" or "30d".
 * @param today - A local date.
 * @returns The period; "7d" on 2026-11-09 is 2026-11-03 to 2026-11-09.
 */
export function summaryPeriod(
  kind: keyof typeof PERIOD_DAYS,
  today: string,
): SummaryPeriod {
  const end = Date.parse(today + "T00:00:00Z");
  const start = end - (PERIOD_DAYS[kind] - 1) * DAY_MS;
  return { from: new Date(start).toISOString().slice(0, 10), to: today };
}

/**
 * Refuses a period the summary cannot read.
 *
 * @param period - The first and last date, as YYYY-MM-DD.
 * @throws {Rejection} "Choose a start and end date." unless both are dates;
 *   "Choose a start date on or before the end date." for a reversed period.
 */
export function assertSummaryPeriod({
  from,
  to,
}: Pick<SummaryPeriod, "from" | "to">): void {
  if (!ISO_DATE.test(from) || !ISO_DATE.test(to))
    throw new Rejection("Choose a start and end date.");
  if (from > to)
    throw new Rejection("Choose a start date on or before the end date.");
}

/**
 * The period with the device's own midnights at its start and just after its
 * end, for a summary of the reviewer's local days.
 *
 * @param period - The first and last local date.
 * @returns The period with `fromMs` and `toMs` set; on 2026-11-10 in New
 *   York, "to" 2026-11-10 gives `toMs` 2026-11-11T05:00:00Z.
 */
export function withLocalBounds({ from, to }: SummaryPeriod): SummaryPeriod {
  return { from, to, fromMs: localMidnight(from), toMs: localMidnight(to, 1) };
}

/**
 * The period with the records zone's midnights at its start and just after
 * its end, so the summary counts the same days the records zone note names
 * (R12), whatever this device's zone.
 *
 * @param period - The first and last records date.
 * @param zone - The records time zone, or undefined when the profile does
 *   not say it.
 * @returns The period with `fromMs` and `toMs` set; on 2026-12-01 in
 *   Chicago, `fromMs` 2026-12-01T06:00:00Z and `toMs` 2026-12-02T06:00:00Z.
 *   Without `zone`, {@link withLocalBounds}.
 */
export function withZoneBounds(
  period: SummaryPeriod,
  zone: string | undefined,
): SummaryPeriod {
  if (!zone) return withLocalBounds(period);
  const { from, to } = period;
  const fromMs = midnightInZone(zone, from);
  return { from, to, fromMs, toMs: midnightInZone(zone, dayAfter(to)) };
}

/**
 * Summarizes the change-log entries that fall in a period: within its
 * `fromMs` and `toMs` when set, else by the local date of each entry's `at`.
 *
 * @param entries - Entries in any order; those outside the period are
 *   ignored.
 * @param period - The dates to cover, inclusive.
 * @returns Per-actor counts per family, most active first; family totals;
 *   notable events newest first: dispatch overrides, permission changes
 *   (group saves and deletions, membership and access changes), account
 *   changes (users created, disabled, password reset, sessions ended),
 *   archives and deletions, and corrections (any other entry with a reason).
 */
export function summarizeAudit(
  entries: AuditEntry[],
  period: SummaryPeriod,
): AuditSummary {
  const counted = entries.filter(
    (a) => a.action !== REFUSED_SIGN_IN && isInPeriod(a.at, period),
  );
  return {
    period,
    total: counted.length,
    actors: summarizeActors(counted),
    families: countFamilies(counted),
    notable: counted
      .flatMap((a) => {
        const kind = notableKind(a);
        return kind ? [toNotable(a, kind)] : [];
      })
      .sort((x, y) => y.at - x.at),
  };
}

/** The summary CSV's columns, in order: the actor, each family, the total. */
export const AUDIT_SUMMARY_CSV_COLUMNS: readonly string[] = [
  "Actor",
  ...FAMILY_ORDER.map((f) => FAMILY_LABELS[f]),
  "Total",
];

/**
 * The summary table as CSV rows: one per actor, most active first, with a
 * column per family in table order and a total.
 *
 * @param summary - The summary.
 * @param nameOf - Names an actor id for the first column.
 * @returns The rows, keyed by column heading.
 */
export function auditSummaryCsvRows(
  summary: AuditSummary,
  nameOf: (actorId: string) => string,
): Record<string, unknown>[] {
  return summary.actors.map((actor) => ({
    Actor: nameOf(actor.actorId),
    ...Object.fromEntries(
      FAMILY_ORDER.map((f) => [FAMILY_LABELS[f], actor.counts[f]]),
    ),
    Total: actor.total,
  }));
}

/** One part of the summary's "changes by kind of work" bar. */
export interface FamilyShare {
  label: string;
  value: number;
}

/** The parts the bar can tell apart: the chart palette has five colours. */
const MAX_FAMILY_SHARES = 5;
const REST_LABEL = "Everything else";

/**
 * The period's entries by kind of work, as parts of one bar.
 *
 * @param families - The summary's count per family.
 * @param max - The most parts to return.
 * @returns Families with at least one entry, most first and ties in table
 *   order. When more than `max` have entries, the smallest are added up
 *   into a last part labelled "Everything else", so the values still sum
 *   to the families' total.
 */
export function familyShares(
  families: Readonly<Record<ActionFamily, number>>,
  max = MAX_FAMILY_SHARES,
): FamilyShare[] {
  const parts = FAMILY_ORDER.filter((f) => families[f] > 0)
    .map((f) => ({ label: FAMILY_LABELS[f], value: families[f] }))
    .sort((a, b) => b.value - a.value);
  if (parts.length <= max) return parts;
  const rest = parts.slice(max - 1);
  return [
    ...parts.slice(0, max - 1),
    { label: REST_LABEL, value: rest.reduce((sum, p) => sum + p.value, 0) },
  ];
}

function isInPeriod(at: number, period: SummaryPeriod): boolean {
  if (period.fromMs !== undefined && period.toMs !== undefined)
    return at >= period.fromMs && at < period.toMs;
  const day = localDate(at);
  return day >= period.from && day <= period.to;
}

function dayAfter(date: string): string {
  return new Date(Date.parse(date) + DAY_MS).toISOString().slice(0, 10);
}

// The device's midnight at the start of a date, `days` later.
function localMidnight(date: string, days = 0): number {
  const [year, month, day] = date.split("-").map(Number);
  return new Date(year, month - 1, day + days).getTime();
}

function emptyCounts(): Record<ActionFamily, number> {
  return Object.fromEntries(FAMILY_ORDER.map((f) => [f, 0])) as Record<
    ActionFamily,
    number
  >;
}

function countFamilies(entries: AuditEntry[]) {
  const counts = emptyCounts();
  for (const a of entries) counts[actionFamily(a.action)] += 1;
  return counts;
}

function summarizeActors(entries: AuditEntry[]): ActorSummary[] {
  const byActor = new Map<string, ActorSummary>();
  for (const a of entries) {
    const row = byActor.get(a.actorId) ?? {
      actorId: a.actorId,
      counts: emptyCounts(),
      total: 0,
    };
    row.counts[actionFamily(a.action)] += 1;
    row.total += 1;
    byActor.set(a.actorId, row);
  }
  return [...byActor.values()].sort(
    (x, y) => y.total - x.total || x.actorId.localeCompare(y.actorId),
  );
}

// The first matching kind wins: an override's reason is not a correction.
function notableKind(a: AuditEntry): NotableKind | undefined {
  if (a.action === DISPATCH_OVERRIDE) return "dispatch-override";
  if (ACCOUNT_ACTIONS.includes(a.action) || disablesAccount(a))
    return "account-change";
  if (a.action.startsWith("group.") || PERMISSION_ACTIONS.includes(a.action))
    return "permission-change";
  if (/\.[a-z_]*(archiv|delet)/.test(a.action)) return "archive";
  return a.reason?.trim() ? "correction" : undefined;
}

// A permissions change that turns the account off is an account change.
function disablesAccount(a: AuditEntry): boolean {
  if (a.action !== "user.permissions_changed" || !a.after) return false;
  try {
    const after: unknown = JSON.parse(a.after);
    return (
      typeof after === "object" &&
      after !== null &&
      (after as { active?: unknown }).active === false
    );
  } catch {
    // An older row whose `after` is not JSON records no account state.
    return false;
  }
}

function toNotable(a: AuditEntry, kind: NotableKind): NotableEvent {
  return {
    kind,
    uuid: a.uuid,
    at: a.at,
    actorId: a.actorId,
    action: a.action,
    entityUuid: a.entityUuid,
    aircraftUuid: a.aircraftUuid,
    reason: a.reason,
  };
}
