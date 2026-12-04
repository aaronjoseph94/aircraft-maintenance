/**
 * Responsibility: The messages alerts go out as: the daily digest email, the
 *   urgent alert email and push message, the off-site backup warning email
 *   and the warning that a program's share of urgent emails is spent, as
 *   subject, plain text and HTML.
 * Layer: Domain. Pure functions; no I/O, no React.
 * Dependencies: ./alerts, ./hiddenCharacters, ./recordsDay,
 *   ./recordsTimeZone.
 *
 * Record text and the organization's name are escaped in the HTML and
 * flattened to one line elsewhere, so they cannot add markup or headers; a
 * site URL that is not http(s) is dropped. Every email opens with the
 * organization's name once one is saved, so a reader can tell installs apart.
 */
import { IMMEDIATE_EMAILS_PER_DAY, severityLabels, type Alert } from "./alerts";
import { HIDDEN_CHARACTER_SOURCE } from "./hiddenCharacters";
import { jobTimeText } from "./recordsDay";
import { zoneLabel } from "./recordsTimeZone";

/** The most alerts one digest lists; the rest are counted, not listed. */
export const DIGEST_LIMIT = 50;

/** The most alerts one urgent email or push message lists. */
export const URGENT_LIMIT = 10;

/** Where an urgent push message opens the app. */
const URGENT_ALERTS_PATH = "/alerts";

// Push services cap a payload around 4 KB; the body stays well under it.
const PUSH_BODY_MAX_LENGTH = 400;

type DigestAlert = Pick<
  Alert,
  "key" | "title" | "detail" | "severity" | "link"
>;

/** The organization's saved name, for the line each alert email opens with. */
export interface AlertLetterhead {
  /** Untrusted: escaped and flattened; missing or blank adds no line. */
  organizationName?: string;
}

interface DigestParts {
  heading: EmailLines;
  program: string;
  base: string;
  backup: EmailLines;
  judged: string;
  groups: { label: string; rows: DigestAlert[] }[];
  moreText: string;
}

interface EmailLines {
  text: string[];
  html: string[];
}

const SEVERITY_ORDER = ["danger", "warning", "info"] as const;
const HTML_ENTITIES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};
const FOOTER = "Turn these emails off under My certifications in the app.";
const URGENT_FOOTER =
  "Turn these emails off under Settings → My account in the app.";

/**
 * One plain digest of a program's alerts, grouped by severity.
 *
 * @param alerts - The alerts, in the order to list them.
 * @param options - The program's name; the site URL to link to, used only
 *   when it is http(s); the off-site backup warning to put first, if any;
 *   the records date and zone the alerts were judged on; the organization's
 *   name to open with.
 * @returns The subject, HTML and text, and the alerts `shown`: the first
 *   {@link DIGEST_LIMIT}; the text and HTML count the rest and end with
 *   "Due dates judged on 1 Dec 2026, Central Time (America/Chicago)." before
 *   the opt-out line.
 */
export function digestEmail<T extends DigestAlert>(
  alerts: T[],
  options: AlertLetterhead & {
    programName: string;
    siteUrl?: string;
    backupWarning?: string;
    judged: { date: string; zone: string };
  },
) {
  const shown = alerts.slice(0, DIGEST_LIMIT);
  const more = alerts.length - shown.length;
  const base = siteBase(options.siteUrl);
  const parts: DigestParts = {
    heading: headingLines(options.organizationName),
    program: oneLine(options.programName),
    base,
    backup: backupLines(options.backupWarning, base),
    judged: judgedLine(options.judged),
    groups: SEVERITY_ORDER.map((severity) => ({
      label: severityLabels[severity],
      rows: shown.filter((a) => a.severity === severity),
    })).filter((g) => g.rows.length),
    moreText: more > 0 ? `and ${more} more in the app.` : "",
  };
  const subject = `${parts.program}: ${alerts.length} maintenance alert${alerts.length === 1 ? "" : "s"}`;
  return { subject, html: digestHtml(parts), text: digestText(parts), shown };
}

/**
 * The off-site backup warning on its own, for a system administrator with no
 * maintenance alerts to send that day.
 *
 * @param warning - The warning.
 * @param options - The site URL to link to Settings, used only when http(s);
 *   the organization's name to open with.
 * @returns The subject, text and HTML.
 */
export function backupWarningEmail(
  warning: string,
  options: AlertLetterhead & { siteUrl?: string },
) {
  const heading = headingLines(options.organizationName);
  const backup = backupLines(warning, siteBase(options.siteUrl));
  return {
    subject: "Off-site backup warning",
    text: [...heading.text, ...backup.text, FOOTER].join("\n"),
    html: [...heading.html, ...backup.html, `<p>${FOOTER}</p>`].join(""),
  };
}

/**
 * One urgent alert email: the alerts that need action now, sent as soon as
 * they arise rather than in the next digest.
 *
 * @param alerts - The new urgent alerts, in the order to list them.
 * @param options - The program's name; the site URL to link to, used only
 *   when it is http(s); the organization's name to open with.
 * @returns The subject ("<program>: N urgent alerts"), HTML and text, listing
 *   the first {@link URGENT_LIMIT} and counting the rest.
 */
export function urgentEmail<T extends DigestAlert>(
  alerts: T[],
  options: AlertLetterhead & { programName: string; siteUrl?: string },
) {
  const shown = alerts.slice(0, URGENT_LIMIT);
  const more = alerts.length - shown.length;
  const program = oneLine(options.programName);
  const base = siteBase(options.siteUrl);
  const heading = `${program}: ${countOf(alerts.length, "urgent alert")}`;
  const moreText = more > 0 ? `and ${more} more in the app.` : "";
  const letterhead = headingLines(options.organizationName);
  const text = [
    ...letterhead.text,
    heading,
    "",
    ...shown.map(
      (a) =>
        `- ${oneLine(a.title)}\n  ${oneLine(a.detail)}${base ? `\n  ${base}${a.link}` : ""}`,
    ),
    ...(moreText ? ["", moreText] : []),
    "",
    URGENT_FOOTER,
  ].join("\n");
  const html = [
    ...letterhead.html,
    `<p><strong>${escapeHtml(heading)}</strong></p>`,
    `<ul>${shown.map((a) => alertItemHtml(a, base)).join("")}</ul>`,
    ...(moreText ? [`<p>${escapeHtml(moreText)}</p>`] : []),
    `<p>${URGENT_FOOTER}</p>`,
  ].join("");
  return { subject: heading, html, text, shown };
}

/**
 * The warning system administrators get when a Flight Program's share of the
 * day's immediate emails holds one back (`immediateEmailShare`).
 *
 * @param programName - The program whose share is spent.
 * @param share - How many immediate emails the program may send a day.
 * @param options - The site URL to link to, used only when it is http(s);
 *   the records time zone, to say when the digest comes; the organization's
 *   name to open with.
 * @returns The subject ("System: <program> reached its share of urgent alert
 *   emails"), plain text and HTML.
 */
export function shareReachedEmail(
  programName: string,
  share: number,
  options: AlertLetterhead & { siteUrl?: string; zone: string },
) {
  const heading = headingLines(options.organizationName);
  const program = oneLine(programName);
  const base = siteBase(options.siteUrl);
  const lines = [
    `${program} has sent its ${share} immediate urgent-alert emails for today, its share of the deployment's ${IMMEDIATE_EMAILS_PER_DAY}.`,
    `Its members' further urgent alerts wait for the daily digest at ${jobTimeText("digest", options.zone)}; the bell and alerts on devices are not held back. Shares start again at 00:00 UTC.`,
    "If this happens often, review the program's alert email choices, or raise the cap as the monitoring runbook describes.",
  ];
  const link = base && `${base}/settings#system`;
  return {
    subject: `System: ${program} reached its share of urgent alert emails`,
    text: [
      ...heading.text,
      ...lines,
      ...(link ? [link] : []),
      "",
      URGENT_FOOTER,
    ].join("\n"),
    html: [
      ...heading.html,
      ...[...lines, URGENT_FOOTER].map((line) => `<p>${escapeHtml(line)}</p>`),
    ].join(""),
  };
}

/**
 * The push message for new urgent alerts, shown by the device even while the
 * app is closed.
 *
 * @param alerts - The new urgent alerts, in the order to list them.
 * @param programName - The program's name, for the title.
 * @param scope - The program's uuid (or the system scope), for the tag;
 *   the name when absent.
 * @returns The title ("<program>: N urgent alerts"), a one-line-per-alert
 *   body of at most {@link URGENT_LIMIT} titles cut to 400 characters, the
 *   app path to open, and a tag the same for every message of the program,
 *   so the device keeps one card per program.
 */
export function urgentPushPayload<T extends Pick<DigestAlert, "title">>(
  alerts: T[],
  programName: string,
  scope = programName,
): { title: string; body: string; url: string; tag: string } {
  const shown = alerts.slice(0, URGENT_LIMIT);
  const more = alerts.length - shown.length;
  const lines = shown.map((a) => oneLine(a.title));
  if (more > 0) lines.push(`and ${more} more`);
  return {
    title: `${oneLine(programName)}: ${countOf(alerts.length, "urgent alert")}`,
    body: lines.join("\n").slice(0, PUSH_BODY_MAX_LENGTH),
    url: URGENT_ALERTS_PATH,
    tag: `urgent:${scope}`,
  };
}

const countOf = (n: number, noun: string) =>
  `${n} ${noun}${n === 1 ? "" : "s"}`;
const escapeHtml = (text: string) =>
  text.replace(/[&<>"']/g, (c) => HTML_ENTITIES[c]);
const oneLine = (text: string) => text.replace(/[\r\n]+/g, " ").trim();
const siteBase = (siteUrl?: string) =>
  /^https?:\/\/[^\s"'<>]+$/i.test(siteUrl ?? "")
    ? siteUrl!.replace(/\/+$/, "")
    : "";

// The name was checked when it was saved, but it still reaches a mail header
// context here, so each run of line breaks, tabs and hidden characters
// becomes one space: the heading stays one line and cannot display reordered.
// It uses the one shared hidden-character list, so it never drifts from the
// rule that refuses those characters on save.
function headingLines(organizationName?: string): EmailLines {
  const breaks = new RegExp(
    `(?:[\\t\\n\\r]|${HIDDEN_CHARACTER_SOURCE})+`,
    "gu",
  );
  const name = organizationName?.replace(breaks, " ").trim();
  if (!name) return { text: [], html: [] };
  return {
    text: [name, ""],
    html: [`<p><strong>${escapeHtml(name)}</strong></p>`],
  };
}

/** The backup warning as an email's first lines; empty without a warning. */
function backupLines(warning: string | undefined, base: string): EmailLines {
  if (!warning) return { text: [], html: [] };
  const line = `Off-site backups: ${oneLine(warning)}`;
  const link = base && `${base}/settings#system`;
  return {
    text: [line, ...(link ? [link] : []), ""],
    html: [
      `<p><strong>Off-site backups:</strong> ${escapeHtml(oneLine(warning))}${
        link ? ` <a href="${escapeHtml(link)}">Settings → System</a>` : ""
      }</p>`,
    ],
  };
}

// "Due dates judged on 1 Dec 2026, Central Time (America/Chicago).": an email
// read in another zone or days later still says which day "overdue" meant.
function judgedLine({ date, zone }: { date: string; zone: string }) {
  const at = new Date(date + "T00:00:00Z");
  const part = (type: "day" | "month" | "year") =>
    new Intl.DateTimeFormat("en-US", {
      timeZone: "UTC",
      [type]: type === "month" ? "short" : "numeric",
    })
      .formatToParts(at)
      .find((p) => p.type === type)?.value;
  return `Due dates judged on ${part("day")} ${part("month")} ${part("year")}, ${zoneLabel(zone)}.`;
}

function digestText(parts: DigestParts) {
  const { heading, program, base, backup, judged, groups, moreText } = parts;
  return [
    ...heading.text,
    ...backup.text,
    `${program} maintenance alerts`,
    ...groups.flatMap((g) => [
      "",
      g.label.toUpperCase(),
      ...g.rows.map(
        (a) =>
          `- ${oneLine(a.title)}\n  ${oneLine(a.detail)}${base ? `\n  ${base}${a.link}` : ""}`,
      ),
    ]),
    ...(moreText ? ["", moreText] : []),
    "",
    judged,
    FOOTER,
  ].join("\n");
}

function alertItemHtml(a: DigestAlert, base: string) {
  const title = escapeHtml(a.title);
  const linked = base
    ? `<a href="${escapeHtml(base + a.link)}">${title}</a>`
    : title;
  return `<li>${linked}<br>${escapeHtml(a.detail)}</li>`;
}

function digestHtml(parts: DigestParts) {
  const { heading, program, base, backup, judged, groups, moreText } = parts;
  return [
    ...heading.html,
    ...backup.html,
    `<p>${escapeHtml(program)} maintenance alerts</p>`,
    ...groups.map(
      (g) =>
        `<h3>${escapeHtml(g.label)}</h3><ul>${g.rows
          .map((a) => alertItemHtml(a, base))
          .join("")}</ul>`,
    ),
    ...(moreText ? [`<p>${escapeHtml(moreText)}</p>`] : []),
    `<p>${escapeHtml(judged)}</p>`,
    `<p>${FOOTER}</p>`,
  ].join("");
}
