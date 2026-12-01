/**
 * Responsibility: Removes personal data and record text from error reports
 *   before they leave the device for the vendor's Sentry.
 * Layer: Data. Pure functions over Sentry's event shapes; no I/O, no SDK code.
 * Dependencies: @sentry/react (types only).
 *
 * Every install reports to the vendor, a processor of its customers' data.
 * Free text is scrubbed by shape, so record text in an error message is
 * removed only when it is quoted.
 */
import type {
  Breadcrumb,
  ErrorEvent,
  Exception,
  RequestEventData,
  StackFrame,
} from "@sentry/react";

type LogEntry = NonNullable<ErrorEvent["logentry"]>;

const EMAIL = /[\w.%+-]+@[\w-]+(?:\.[\w-]+)+/;
// 14 CFR 47.15, loosely: N, a digit other than 0, then digits and up to two
// letters, never I or O.
const US_REGISTRATION = /\bN[1-9]\d{0,4}[A-HJ-NP-Z]{0,2}\b/;
const UUID = /\b[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}\b/i;
const CONVEX_ID = /\b[\da-z]{31,37}\b/;
const NUMBER = /\d+/;
const URL_IN_TEXT = /\bhttps?:\/\/[^\s"'()<>“”]+/;
// The app quotes record text in curly quotes (“Hangar Supply Co.”). Empty
// pairs match too, so each quote mark pairs with the next one.
const QUOTED = /"[^"]*"|“[^”]*”/;
const SELECTOR_ATTRIBUTE = /\[([\w-]+)=".*?"\]/s;
// A file link carries its signed token, with the file's name inside, as one
// path segment (convex/fileTokens.ts); no route or asset name is this long.
const LONGEST_NAMED_SEGMENT = 64;
const ID_SHAPES = [UUID, CONVEX_ID, US_REGISTRATION, NUMBER];

const KEPT_CONTEXTS = ["browser", "os", "device", "react"];
const KEPT_TAGS = ["installId"];
const ADDRESS_KEYS = ["url", "from", "to"];
const KEPT_DATA = new Map<string | undefined, readonly string[]>([
  ["ui.click", ["ui.component_name"]],
  ["ui.keypress", ["ui.component_name"]],
  ["console", ["logger"]],
  ["fetch", ["url", "method", "status_code"]],
  ["xhr", ["url", "method", "status_code"]],
]);

/**
 * Replaces what can identify a person, an aircraft or a record in free text.
 *
 * @param text - A message, an exception value or a breadcrumb's text.
 * @returns The text with each http(s) URL as {@link scrubPath} leaves it,
 *   any text in straight or curly double quotes, however long, as `"[text]"`
 *   or `“[text]”`, emails as `[email]`, UUIDs and Convex ids as `[id]` and US
 *   registration marks as `[tail]`. Single-quoted names, as in
 *   "(reading 'hobbs')", stay for diagnosis.
 */
export function scrubText(text: string): string {
  return text
    .replace(everywhere(URL_IN_TEXT), (url) => scrubPath(url))
    .replace(everywhere(QUOTED), replaceQuotedText)
    .replace(everywhere(EMAIL), "[email]")
    .replace(everywhere(UUID), "[id]")
    .replace(everywhere(CONVEX_ID), "[id]")
    .replace(everywhere(US_REGISTRATION), "[tail]");
}

/**
 * Reduces a URL or a path to its route.
 *
 * @param url - An absolute URL or a path.
 * @returns The URL without its query and fragment, each path segment that is
 *   a UUID, a Convex id, a US registration mark, a number or longer than 64
 *   characters (a signed file link's token) replaced by `:id`.
 */
export function scrubPath(url: string): string {
  const [path] = url.split(/[?#]/, 1);
  return path
    .split("/")
    .map((segment) => (isIdSegment(segment) ? ":id" : segment))
    .join("/");
}

/**
 * Prepares an error event for the vendor's Sentry: what diagnosis needs
 * stays, personal data and record text go.
 *
 * @param event - The event as the SDK hands it to `beforeSend`.
 * @returns A copy without `user`, `extra`, stack-frame `vars` or logentry
 *   `params`, whose request holds only its URL and `User-Agent` header (any
 *   case), with only the browser, os, device and react contexts and the
 *   `installId` tag. The message, logentry message and exception values pass
 *   through {@link scrubText}, the transaction and request URL through
 *   {@link scrubPath}, and the breadcrumbs through {@link scrubBreadcrumb}.
 *   Scrubbing it again changes nothing, so breadcrumbs already scrubbed on
 *   the way in pass unchanged.
 */
export function scrubEvent(event: ErrorEvent): ErrorEvent {
  const scrubbed: ErrorEvent = { ...event };
  delete scrubbed.user;
  delete scrubbed.extra;
  if (event.message !== undefined) scrubbed.message = scrubText(event.message);
  if (event.logentry) scrubbed.logentry = scrubLogEntry(event.logentry);
  if (event.transaction !== undefined)
    scrubbed.transaction = scrubPath(event.transaction);
  if (event.request) scrubbed.request = scrubRequest(event.request);
  if (event.exception)
    scrubbed.exception = {
      values: event.exception.values?.map(scrubException),
    };
  if (event.contexts) scrubbed.contexts = pick(event.contexts, KEPT_CONTEXTS);
  if (event.tags) scrubbed.tags = pick(event.tags, KEPT_TAGS);
  if (event.breadcrumbs)
    scrubbed.breadcrumbs = event.breadcrumbs
      .map(scrubBreadcrumb)
      .filter((breadcrumb) => breadcrumb !== null);
  return scrubbed;
}

/**
 * Prepares a breadcrumb for an error report; fields other than its message
 * and data stay as they are.
 *
 * @param breadcrumb - As the SDK hands it to `beforeBreadcrumb`, or as an
 *   event carries it.
 * @returns `null` for `ui.input`. Otherwise its message through
 *   {@link scrubText}, after each `[attr="…"]` becomes `[attr]` for
 *   `ui.click` and `ui.keypress`; and only these data keys: the component
 *   name for those two, `logger` for `console`, `url`, `method` and
 *   `status_code` for `fetch` and `xhr`, otherwise `url`, `from` and `to`.
 *   Each `url`, `from` and `to` passes through {@link scrubPath}.
 */
export function scrubBreadcrumb(breadcrumb: Breadcrumb): Breadcrumb | null {
  const { category, message, data } = breadcrumb;
  // Sentry's typing breadcrumb names the field being filled in, never the
  // value; dropping it keeps form details out of the trail.
  if (category === "ui.input") return null;
  const scrubbed: Breadcrumb = { ...breadcrumb };
  if (message !== undefined) scrubbed.message = scrubMessage(category, message);
  if (data !== undefined) scrubbed.data = keepData(category, data);
  return scrubbed;
}

// The house style keeps the g flag off module regexes: test() and exec()
// carry a global regex's lastIndex from one call to the next.
function everywhere(pattern: RegExp): RegExp {
  return new RegExp(pattern, `${pattern.flags}g`);
}

function replaceQuotedText(quoted: string): string {
  return quoted.length > 2 ? `${quoted[0]}[text]${quoted.at(-1)}` : quoted;
}

function isIdSegment(segment: string): boolean {
  if (segment.length > LONGEST_NAMED_SEGMENT) return true;
  return ID_SHAPES.some((shape) => shape.exec(segment)?.[0] === segment);
}

function scrubLogEntry({ message }: LogEntry): LogEntry {
  return message === undefined ? {} : { message: scrubText(message) };
}

// Sentry fills the browser, os and device contexts from the User-Agent, which
// describes the browser, not the person.
function scrubRequest({ url, headers }: RequestEventData): RequestEventData {
  const scrubbed: RequestEventData = {};
  if (url !== undefined) scrubbed.url = scrubPath(url);
  const userAgent = Object.entries(headers ?? {}).filter(
    ([name]) => name.toLowerCase() === "user-agent",
  );
  if (userAgent.length > 0) scrubbed.headers = Object.fromEntries(userAgent);
  return scrubbed;
}

function scrubException(exception: Exception): Exception {
  const scrubbed: Exception = { ...exception };
  if (exception.value !== undefined)
    scrubbed.value = scrubText(exception.value);
  const frames = exception.stacktrace?.frames;
  if (frames)
    scrubbed.stacktrace = {
      ...exception.stacktrace,
      frames: frames.map(withoutVars),
    };
  return scrubbed;
}

function withoutVars(frame: StackFrame): StackFrame {
  const kept: StackFrame = { ...frame };
  delete kept.vars;
  return kept;
}

function pick<T>(
  record: Record<string, T>,
  keys: readonly string[],
): Record<string, T> {
  return Object.fromEntries(
    Object.entries(record).filter(([key]) => keys.includes(key)),
  );
}

function scrubMessage(category: string | undefined, message: string): string {
  const selector = category === "ui.click" || category === "ui.keypress";
  return scrubText(
    selector
      ? message.replace(everywhere(SELECTOR_ATTRIBUTE), "[$1]")
      : message,
  );
}

function keepData(
  category: string | undefined,
  data: Record<string, unknown>,
): Record<string, unknown> {
  const kept: Record<string, unknown> = {};
  for (const key of KEPT_DATA.get(category) ?? ADDRESS_KEYS) {
    const value = ADDRESS_KEYS.includes(key) ? addressOf(data[key]) : data[key];
    if (value !== undefined) kept[key] = value;
  }
  return kept;
}

function addressOf(value: unknown): string | undefined {
  return typeof value === "string" ? scrubPath(value) : undefined;
}
