/**
 * Responsibility: Removes personal data and record text from error reports
 *   before they leave the device for the vendor's Sentry.
 * Layer: Data. Pure functions over Sentry's event shapes; no I/O, no SDK code.
 * Dependencies: @sentry/react (types only).
 *
 * Every install reports to the vendor, a processor of its customers' data, so
 * a field passes only when a keep-list names it. Refusal text is record data
 * and never passes; other free text is scrubbed by shape and from its first
 * quote mark on, so only unquoted text no rule recognises gets through.
 */
import type {
  Breadcrumb,
  Contexts,
  ErrorEvent,
  Exception,
  RequestEventData,
  StackFrame,
} from "@sentry/react";

type DebugImage = NonNullable<
  NonNullable<ErrorEvent["debug_meta"]>["images"]
>[number];

interface QuoteMarks {
  open: string;
  close: string;
}

// The Convex client logs and throws a refused call as "[CONVEX M(path)] …
// Uncaught ConvexError: <refusal>", and an error named Rejection prints as
// "Rejection: <refusal>"; everything after the colon is the refusal.
const REFUSAL = /\b(ConvexError|Rejection):[\s\S]*/;
const REFUSAL_TYPES = ["Rejection", "ConvexError"];
const CONVEX_CALL =
  /^\[CONVEX [A-Z?]\([^)\s]*\)\](?: \[Request ID: [^\]\s]*\])?/;
const URL_IN_TEXT = /\bhttps?:\/\/[^\s"'`()<>“”‘’«»]+/;
// Refusals quote record text in straight or curly quotes, iPad Smart
// Punctuation curls the double and single quotes people type, and the SDK
// quotes an event's message in backticks.
const QUOTE_MARKS: readonly QuoteMarks[] = [
  { open: '"', close: '"' },
  { open: "“", close: "”" },
  { open: "‘", close: "’" },
  { open: "«", close: "»" },
  { open: "`", close: "`" },
];
// RFC 5321 caps a local part at 64 characters; the cap also keeps the scan
// linear on a long token. ":" takes a URL's "user:password@" along.
const EMAIL =
  /[\p{L}\p{M}\p{N}._%+:-]{1,64}(?:@|%40)[\p{L}\p{M}\p{N}-]+(?:\.[\p{L}\p{M}\p{N}-]+)*/u;
// 40 or more base64 characters: a file token's payload, which holds the
// file's name, or a JWT. A relative path that long goes too.
const TOKEN = /[\w+/-]{40,}={0,2}/;
const UUID = /\b[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}\b/i;
const CONVEX_ID = /\b[\da-z]{31,37}\b/;
const NUMBER = /\d+/;
// 14 CFR 47.15, loosely and in any case: N, a digit other than 0, up to four
// more digits and up to two letters, never I or O. A group, not a lookbehind,
// keeps the character before: Safari before 16.4 cannot parse lookbehind.
const US_REGISTRATION =
  /(^|[^A-Za-z\d])N[1-9]\d{0,4}[A-HJ-NP-Z]{0,2}(?![A-Za-z\d])/i;
const USERINFO = /^([a-z][\w+.-]*:\/\/)[^/?#]*@/i;
const SELECTOR_ATTRIBUTE = /\[([\w-]+)=".*?"\]/s;
// A file link carries its signed token, with the file's name inside, as one
// path segment (convex/fileTokens.ts); no route or asset name is this long.
const LONGEST_NAMED_SEGMENT = 64;
const ID_SHAPES = [UUID, CONVEX_ID, US_REGISTRATION, NUMBER];

const EVENT_KEYS = [
  "event_id",
  "timestamp",
  "level",
  "platform",
  "environment",
  "release",
  "dist",
  "sdk",
] as const;
const MECHANISM_KEYS = [
  "handled",
  "synthetic",
  "source",
  "is_exception_group",
  "exception_id",
  "parent_id",
] as const;
const FRAME_KEYS = ["function", "lineno", "colno", "in_app"] as const;
const BREADCRUMB_KEYS = [
  "timestamp",
  "type",
  "category",
  "level",
  "event_id",
] as const;
const CONTEXT_KEYS = new Map<string, readonly string[]>([
  ["browser", ["name", "version"]],
  ["os", ["name", "version", "build", "kernel_version"]],
  ["device", ["family", "model", "brand", "arch"]],
  ["react", ["componentStack"]],
]);
const TAG_KEYS = ["installId"];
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
 * @returns The text with: everything after `ConvexError:` or `Rejection:` as
 *   `[refusal]`; URLs through {@link scrubPath}; the first opening quote mark
 *   to the last closing one, or to the end if one is left open, as `[text]`;
 *   emails as `[email]`; UUIDs and Convex ids as `[id]`; 40 or more base64
 *   characters as `[token]`; US registration marks as `[tail]`. Straight
 *   single quotes are not quote marks, so "(reading 'hobbs')" stays.
 */
export function scrubText(text: string): string {
  const shortened = text
    .replace(REFUSAL, "$1: [refusal]")
    .replace(everywhere(URL_IN_TEXT), (url) => scrubPath(url));
  return withoutQuotedText(shortened)
    .replace(everywhere(EMAIL), "[email]")
    .replace(everywhere(UUID), "[id]")
    .replace(everywhere(CONVEX_ID), "[id]")
    .replace(everywhere(TOKEN), "[token]")
    .replace(everywhere(US_REGISTRATION), "$1[tail]");
}

/**
 * Reduces a URL or a path to its route.
 *
 * @param url - An absolute URL or a path.
 * @returns The URL without its `user:password@`, query and fragment, each
 *   path segment that holds an email, or is a UUID, a Convex id, a US
 *   registration mark, a number or longer than 64 characters (a signed file
 *   link's token), replaced by `:id`.
 */
export function scrubPath(url: string): string {
  const [path] = url.replace(USERINFO, "$1").split(/[?#]/, 1);
  return path
    .split("/")
    .map((segment) => (isIdSegment(segment) ? ":id" : segment))
    .join("/");
}

/**
 * Prepares an error event for the vendor's Sentry: what diagnosis needs
 * stays, personal data and record text go. Scrubbing twice changes nothing.
 *
 * @param event - The event as the SDK hands it to `beforeSend`.
 * @returns A new event with only the fields the keep-lists above name, the
 *   request's URL and `User-Agent` and source-map `debug_meta`; any other
 *   field, or a value of the wrong type, is dropped. Free text passes through
 *   {@link scrubText}, URLs and file names through {@link scrubPath},
 *   breadcrumbs through {@link scrubBreadcrumb}. A Rejection's or
 *   ConvexError's value is `[refusal]`, after any `[CONVEX X(path)]
 *   [Request ID: …]` it starts with.
 */
export function scrubEvent(event: ErrorEvent): ErrorEvent {
  const { message, logentry, transaction, request, contexts, tags } = event;
  const errors = event.exception?.values;
  const images = event.debug_meta?.images;
  const scrubbed: ErrorEvent = {
    type: undefined,
    ...copyDefined(event, EVENT_KEYS),
  };
  if (typeof message === "string") scrubbed.message = scrubText(message);
  if (typeof logentry?.message === "string")
    scrubbed.logentry = { message: scrubText(logentry.message) };
  if (typeof transaction === "string")
    scrubbed.transaction = scrubPath(transaction);
  if (request) scrubbed.request = scrubRequest(request);
  if (Array.isArray(errors))
    scrubbed.exception = { values: errors.map(scrubException) };
  if (contexts) scrubbed.contexts = scrubContexts(contexts);
  if (tags) scrubbed.tags = copyDefined(tags, TAG_KEYS);
  if (Array.isArray(event.breadcrumbs))
    scrubbed.breadcrumbs = event.breadcrumbs
      .map(scrubBreadcrumb)
      .filter((breadcrumb) => breadcrumb !== null);
  if (Array.isArray(images))
    scrubbed.debug_meta = { images: scrubImages(images) };
  return scrubbed;
}

/**
 * Prepares a breadcrumb for an error report.
 *
 * @param breadcrumb - As the SDK hands it to `beforeBreadcrumb`, or as an
 *   event carries it.
 * @returns `null` for `ui.input`. Otherwise a new breadcrumb with only its
 *   timestamp, type, category, level and event id, its message through
 *   {@link scrubText} (each `[attr="…"]` first becomes `[attr]` for
 *   `ui.click` and `ui.keypress`), and the data keys `KEPT_DATA` names for
 *   its category, else `url`, `from` and `to`, each through {@link scrubPath}.
 */
export function scrubBreadcrumb(breadcrumb: Breadcrumb): Breadcrumb | null {
  const { category, message, data } = breadcrumb;
  // Sentry's typing breadcrumb names the field being filled in, never the
  // value; dropping it keeps form details out of the trail.
  if (category === "ui.input") return null;
  const scrubbed: Breadcrumb = copyDefined(breadcrumb, BREADCRUMB_KEYS);
  if (typeof message === "string")
    scrubbed.message = scrubMessage(category, message);
  if (isRecord(data)) scrubbed.data = keepData(category, data);
  return scrubbed;
}

// The house style keeps the g flag off module regexes: test() and exec()
// carry a global regex's lastIndex from one call to the next.
function everywhere(pattern: RegExp): RegExp {
  return new RegExp(pattern, `${pattern.flags}g`);
}

// One span from the first opening mark of any kind to the last closing mark,
// or to the end when any mark is left open: a quote mark inside record text,
// or quotes of one kind inside another, must not end the span early.
function withoutQuotedText(text: string): string {
  const present = QUOTE_MARKS.filter(({ open }) => text.includes(open));
  if (present.length === 0) return text;
  const first = present.reduce((earliest, marks) =>
    text.indexOf(marks.open) < text.indexOf(earliest.open) ? marks : earliest,
  );
  const start = text.indexOf(first.open);
  const opened = `${text.slice(0, start)}${first.open}[text]`;
  if (!present.every((marks) => isClosed(text, marks))) return opened;
  const end = Math.max(...present.map(({ close }) => text.lastIndexOf(close)));
  return `${opened}${first.close}${text.slice(end + 1)}`;
}

function isClosed(text: string, { open, close }: QuoteMarks): boolean {
  if (open === close) return text.split(open).length % 2 === 1;
  return text.lastIndexOf(open) < text.lastIndexOf(close);
}

function isIdSegment(segment: string): boolean {
  if (segment.length > LONGEST_NAMED_SEGMENT || EMAIL.test(segment))
    return true;
  return ID_SHAPES.some((shape) => shape.exec(segment)?.[0] === segment);
}

// Sentry fills the browser, os and device contexts from the User-Agent, which
// describes the browser, not the person.
function scrubRequest({ url, headers }: RequestEventData): RequestEventData {
  const scrubbed: RequestEventData = {};
  if (typeof url === "string") scrubbed.url = scrubPath(url);
  const userAgent = Object.entries(headers ?? {}).filter(
    ([name, value]) =>
      name.toLowerCase() === "user-agent" && typeof value === "string",
  );
  if (userAgent.length > 0) scrubbed.headers = Object.fromEntries(userAgent);
  return scrubbed;
}

function scrubException(exception: Exception): Exception {
  const { type, value, mechanism } = exception;
  const frames = exception.stacktrace?.frames;
  const scrubbed: Exception = {};
  if (typeof type === "string") scrubbed.type = type;
  if (typeof value === "string") scrubbed.value = scrubErrorValue(type, value);
  if (mechanism)
    scrubbed.mechanism = {
      type: mechanism.type,
      ...copyDefined(mechanism, MECHANISM_KEYS),
    };
  if (Array.isArray(frames))
    scrubbed.stacktrace = { frames: frames.map(scrubFrame) };
  return scrubbed;
}

function scrubErrorValue(type: string | undefined, value: string): string {
  if (type === undefined || !REFUSAL_TYPES.includes(type))
    return scrubText(value);
  const call = CONVEX_CALL.exec(value)?.[0];
  return call === undefined ? "[refusal]" : `${call} [refusal]`;
}

function scrubFrame(frame: StackFrame): StackFrame {
  const scrubbed: StackFrame = copyDefined(frame, FRAME_KEYS);
  if (typeof frame.filename === "string")
    scrubbed.filename = scrubPath(frame.filename);
  if (typeof frame.abs_path === "string")
    scrubbed.abs_path = scrubPath(frame.abs_path);
  return scrubbed;
}

// Sentry finds a frame's source map by matching the image's code_file to the
// frame's abs_path, so both go through scrubPath. Browser code has only
// source-map images.
function scrubImages(images: DebugImage[]): DebugImage[] {
  return images.flatMap((image): DebugImage[] =>
    image.type === "sourcemap"
      ? [
          {
            type: "sourcemap",
            code_file: scrubPath(image.code_file),
            debug_id: image.debug_id,
          },
        ]
      : [],
  );
}

function scrubContexts(contexts: Contexts): Contexts {
  const scrubbed: Contexts = {};
  for (const [name, keys] of CONTEXT_KEYS) {
    const context = contexts[name];
    if (isRecord(context)) scrubbed[name] = copyDefined(context, keys);
  }
  return scrubbed;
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

function copyDefined<T extends object, K extends keyof T>(
  source: T,
  keys: readonly K[],
): Partial<Pick<T, K>> {
  const copy: Partial<Pick<T, K>> = {};
  for (const key of keys) {
    if (source[key] !== undefined) copy[key] = source[key];
  }
  return copy;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
