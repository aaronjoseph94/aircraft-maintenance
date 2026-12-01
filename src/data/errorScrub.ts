/**
 * Responsibility: Removes personal data and record text from error reports
 *   before they leave the device for the vendor's Sentry.
 * Layer: Data. Pure functions over Sentry's event shapes; no I/O, no SDK code.
 * Dependencies: @sentry/react (types only).
 *
 * Every install reports to the vendor, a processor of its customers' data, so
 * free text is denied by default: only an engine or DOM error's message is
 * kept, with its quoted values replaced. A field passes only when a keep-list
 * names it and its value has the expected type.
 */
import type {
  Breadcrumb,
  Contexts,
  ErrorEvent,
  Exception,
  RequestEventData,
  SdkInfo,
  StackFrame,
} from "@sentry/react";

type DebugImage = NonNullable<
  NonNullable<ErrorEvent["debug_meta"]>["images"]
>[number];
type LogEntry = NonNullable<ErrorEvent["logentry"]>;
type Mechanism = NonNullable<Exception["mechanism"]>;
type Kind = "string" | "number" | "boolean";
type Fields<T> = readonly (readonly [keyof T & string, Kind])[];

interface QuoteKind {
  open: string;
  close: string;
}

const TEXT = "[text]";
/** What a refusal's text, written for the user, becomes in a report. */
export const REFUSAL = "[refusal]";
const VALUE = "[value]";
const CUSTOM_CATEGORY = "custom";

// Errors the JavaScript engine or the DOM raises write their own message; an
// app's or a library's error message is free text.
const ENGINE_ERRORS = new Set([
  "TypeError",
  "RangeError",
  "ReferenceError",
  "SyntaxError",
  "URIError",
  "EvalError",
  "InternalError",
  "ChunkLoadError",
  "DOMException",
  "AbortError",
  "ConstraintError",
  "DataCloneError",
  "DataError",
  "EncodingError",
  "HierarchyRequestError",
  "IndexSizeError",
  "InvalidAccessError",
  "InvalidCharacterError",
  "InvalidModificationError",
  "InvalidStateError",
  "NamespaceError",
  "NetworkError",
  "NoModificationAllowedError",
  "NotAllowedError",
  "NotFoundError",
  "NotReadableError",
  "NotSupportedError",
  "OperationError",
  "QuotaExceededError",
  "ReadOnlyError",
  "SecurityError",
  "TimeoutError",
  "TransactionInactiveError",
  "UnknownError",
  "VersionError",
  "WrongDocumentError",
]);
const REFUSAL_TYPES = new Set(["Rejection", "ConvexError"]);
// How the Convex client starts a failed call's message: the function and the
// request id, which name no record.
const CONVEX_CALL =
  /^\[CONVEX [A-Za-z?]\([^)\s]*\)\](?: \[Request ID: [^\]\s]*\])?/;
// The SDK describes an earlier event in its breadcrumb as "<type>: <value>".
const EVENT_DESCRIPTION = /^([\w$.]+): ([\s\S]*)$/;
// The Convex client writes a refusal after "ConvexError:", and an error named
// Rejection prints as "Rejection: <refusal>"; the rest is the refusal.
const REFUSAL_CUT = /\b(ConvexError|Rejection):[\s\S]*/;

const URL_IN_TEXT = /(\bhttps?:\/\/[^\s"'`()<>]+)/;
const ORIGIN = /^[a-z][\w+.-]*:\/\/[^/?#]*/i;
// Vite's hashed chunks name no one, so the page's own stay readable.
const ASSET_PATH = /^\/assets\/[\w.-]+$/;
const RELATIVE_URL = /(^|[\s(])(\/[^\s"'`()<>?#]*)[?#][^\s"'`()<>]*/;
// Engines quote values in straight single or double quotes and the SDK in
// backticks; the rest are the quotes people type, iPad Smart Punctuation's
// among them.
const QUOTE_KINDS: readonly QuoteKind[] = [
  { open: '"', close: '"' },
  { open: "'", close: "'" },
  { open: "`", close: "`" },
  { open: "“", close: "”" },
  { open: "‘", close: "’" },
  { open: "„", close: "“" },
  { open: "«", close: "»" },
  { open: "‹", close: "›" },
  { open: "「", close: "」" },
];
const QUOTE_CHARS = new Set(
  QUOTE_KINDS.flatMap(({ open, close }) => [open, close]),
);
const APOSTROPHES = new Set(["'", "’"]);
const WORD_CHAR = /[\p{L}\p{N}]/u;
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
// A data: URL's payload and parameters can hold a file's text, so only a
// media type of RFC 6838's top-level types is kept.
const DATA_URL =
  /^data:(?:(?:application|audio|example|font|haptics|image|message|model|multipart|text|video)\/[\w.+-]+)?/i;
// In a message, a data: address runs to the next space.
const DATA_IN_TEXT = /\bdata:\S+/i;
// A file link carries its signed token, with the file's name inside, as one
// path segment (convex/fileTokens.ts); no route or asset name is this long.
const LONGEST_NAMED_SEGMENT = 64;
const ID_SHAPES = [UUID, CONVEX_ID, US_REGISTRATION, NUMBER];

// The SDK joins a click target's elements with " > " and writes each
// attribute as [name="value"] without escaping the value.
const ELEMENT_SEPARATOR = " > ";
// A head may hold the placeholders the id rules write, so that a second
// scrub keeps it whole.
const ELEMENT_HEAD = /[A-Za-z](?:[^\s[\]">]|\[(?:id|tail|email|token)\])*/;
const ATTRIBUTE_NAME = /[\w-]+/;
// htmlTreeAsString describes at most five elements (MAX_TRAVERSE_HEIGHT).
const MOST_ELEMENTS = 5;
// The app's tags, ids and classes are far shorter. A longer run is not one
// of them, and scrubbing it would stall the click that recorded it.
const LONGEST_ELEMENT_HEAD = 256;

const EVENT_FIELDS: Fields<ErrorEvent> = [
  ["event_id", "string"],
  ["timestamp", "number"],
  ["level", "string"],
  ["platform", "string"],
  ["environment", "string"],
  ["release", "string"],
  ["dist", "string"],
];
const SDK_FIELDS: Fields<SdkInfo> = [
  ["name", "string"],
  ["version", "string"],
];
const MECHANISM_FIELDS: Fields<Mechanism> = [
  ["handled", "boolean"],
  ["synthetic", "boolean"],
  ["source", "string"],
  ["is_exception_group", "boolean"],
  ["exception_id", "number"],
  ["parent_id", "number"],
];
const FRAME_FIELDS: Fields<StackFrame> = [
  ["function", "string"],
  ["lineno", "number"],
  ["colno", "number"],
  ["in_app", "boolean"],
];
const BREADCRUMB_FIELDS: Fields<Breadcrumb> = [
  ["timestamp", "number"],
  ["type", "string"],
  ["level", "string"],
  ["event_id", "string"],
];
const CONTEXT_FIELDS = new Map([
  ["browser", strings("name", "version")],
  ["os", strings("name", "version", "build", "kernel_version")],
  ["device", strings("family", "model", "brand", "arch")],
  ["react", strings("componentStack")],
]);
const TAG_FIELDS = strings("installId");
const ADDRESS_KEYS = ["url", "from", "to"];
const REQUEST_FIELDS: Fields<Record<string, unknown>> = [
  ...strings("url", "method"),
  ["status_code", "number"],
];
const BREADCRUMB_DATA = new Map([
  ["ui.click", []],
  ["ui.keypress", []],
  ["console", []],
  ["fetch", REQUEST_FIELDS],
  ["xhr", REQUEST_FIELDS],
]);
// The categories the browser SDK writes, and ui.keypress for older SDKs.
const SDK_CATEGORIES = new Set([
  "ui.click",
  "ui.input",
  "ui.keypress",
  "console",
  "fetch",
  "xhr",
  "navigation",
  "sentry.event",
  "sentry.transaction",
]);
const SELECTOR_CATEGORIES = new Set(["ui.click", "ui.keypress"]);

/**
 * Scrubs an engine or DOM error's message, the one free text an event keeps.
 *
 * @param text - The message of a TypeError, a DOMException or the like.
 * @param origin - The page's origin, as `location.origin` gives it.
 * @returns The text with `[refusal]` after `ConvexError:` or `Rejection:`;
 *   `[value]` from the first opening quote mark (not an apostrophe, as in
 *   can't) to the last closing one, or to the end; each `data:` address, to
 *   the next space, cut to its media type; each URL but the page's own
 *   `/assets/` chunks cut to its origin; and `[email]`, `[id]` (UUIDs,
 *   Convex ids), `[token]` (40+ base64 characters) and `[tail]`.
 */
export function scrubText(text: string, origin?: string): string {
  const shortened = text.replace(REFUSAL_CUT, `$1: ${REFUSAL}`);
  return withoutQuotedText(shortened)
    .replace(everywhere(DATA_IN_TEXT), (address) => scrubPath(address))
    .split(URL_IN_TEXT)
    .map((part, index) =>
      index % 2 === 1 ? scrubLinkedUrl(part, origin) : scrubWords(part),
    )
    .join("");
}

/**
 * Reduces a URL or a path to its route.
 *
 * @param url - An absolute URL or a path.
 * @returns A `data:` URL's media type only (bare `data:` without one);
 *   otherwise the URL without its `user:password@`, query and fragment, each
 *   path segment that holds an email, or is a UUID, a Convex id, a US
 *   registration mark, a number or longer than 64 characters (a signed file
 *   link's token), as `:id`, and the ids inside any other segment replaced
 *   as {@link scrubText} replaces them (`report-[id].pdf`).
 */
export function scrubPath(url: string): string {
  const dataUrl = DATA_URL.exec(url);
  if (dataUrl) return dataUrl[0];
  const [path] = url.replace(USERINFO, "$1").split(/[?#]/, 1);
  return path
    .split("/")
    .map((segment) =>
      isIdSegment(segment) ? ":id" : scrubIdentifiers(segment),
    )
    .join("/");
}

/**
 * Prepares an error event for the vendor's Sentry; scrubbing twice changes
 * nothing.
 *
 * @param event - The event as the SDK hands it to `beforeSend`.
 * @returns A new event of keep-listed fields with values of the expected
 *   type. Message and logentry are `[text]`. A value that starts with
 *   `[CONVEX X(path)] [Request ID: …]` keeps only that and `[refusal]`,
 *   whatever its type; else an engine or DOM error's value goes through
 *   {@link scrubText} with the origin of `request.url`, a Rejection's or
 *   ConvexError's is `[refusal]` and any other is `[text]`.
 */
export function scrubEvent(event: ErrorEvent): ErrorEvent {
  const { message, logentry, transaction, request, contexts, tags } = event;
  const scrubbed: ErrorEvent = {
    type: undefined,
    ...copyFields(event, EVENT_FIELDS),
  };
  if (typeof message === "string") scrubbed.message = TEXT;
  if (isRecord(logentry)) scrubbed.logentry = scrubLogEntry(logentry);
  if (typeof transaction === "string")
    scrubbed.transaction = scrubPath(transaction);
  if (isRecord(event.sdk)) scrubbed.sdk = copyFields(event.sdk, SDK_FIELDS);
  if (isRecord(request)) scrubbed.request = scrubRequest(request);
  if (isRecord(contexts)) scrubbed.contexts = scrubContexts(contexts);
  if (isRecord(tags)) scrubbed.tags = copyFields(tags, TAG_FIELDS);
  const origin = originOf(request?.url);
  const errors = records(event.exception?.values);
  if (errors)
    scrubbed.exception = {
      values: errors.map((error) => scrubException(error, origin)),
    };
  const breadcrumbs = records(event.breadcrumbs);
  if (breadcrumbs)
    scrubbed.breadcrumbs = breadcrumbs
      .map(scrubBreadcrumb)
      .filter((breadcrumb) => breadcrumb !== null);
  const images = records(event.debug_meta?.images);
  if (images) scrubbed.debug_meta = { images: images.flatMap(scrubImage) };
  return scrubbed;
}

/**
 * Prepares a breadcrumb for an error report.
 *
 * @param breadcrumb - As `beforeBreadcrumb` gets it, or as an event holds it.
 * @returns `null` for `ui.input`; otherwise a new breadcrumb of keep-listed,
 *   typed fields, its category `custom` unless the SDK writes it. A click
 *   keeps its target's tags, ids and classes, a console line no message, an
 *   earlier event's description its scrubbed value; other messages are
 *   `[text]`. Data keeps the keys `BREADCRUMB_DATA` names, or else `url`,
 *   `from` and `to`; each address goes through {@link scrubPath}.
 */
export function scrubBreadcrumb(breadcrumb: Breadcrumb): Breadcrumb | null {
  const category = categoryOf(breadcrumb.category);
  // Sentry's typing breadcrumb names the field being filled in, never the
  // value; dropping it keeps form details out of the trail.
  if (category === "ui.input") return null;
  const scrubbed: Breadcrumb = {
    ...copyFields(breadcrumb, BREADCRUMB_FIELDS),
    category,
  };
  const message =
    typeof breadcrumb.message === "string"
      ? scrubMessage(category, breadcrumb.message)
      : undefined;
  if (message) scrubbed.message = message;
  const data = isRecord(breadcrumb.data)
    ? keepData(category, breadcrumb.data)
    : {};
  if (Object.keys(data).length > 0) scrubbed.data = data;
  return scrubbed;
}

// The house style keeps the g flag off module regexes: test() and exec()
// carry a global regex's lastIndex from one call to the next.
function everywhere(pattern: RegExp): RegExp {
  return new RegExp(pattern, `${pattern.flags}g`);
}

// Separate quoted runs cannot be told apart once a value holds a quote mark
// (an inch mark, an escaped JSON quote), so one span runs from the first
// opening mark of any kind to the last closing mark, or to the end when any
// kind is left open.
function withoutQuotedText(text: string): string {
  const marks = quoteMarks(text);
  const present = QUOTE_KINDS.filter(({ open }) => marks.has(open));
  if (present.length === 0) return text;
  const first = present.reduce((earliest, kind) =>
    firstMark(marks, kind.open) < firstMark(marks, earliest.open)
      ? kind
      : earliest,
  );
  const start = firstMark(marks, first.open);
  const opened = `${text.slice(0, start)}${first.open}${VALUE}`;
  if (!present.every((kind) => isClosed(marks, kind))) return opened;
  const end = Math.max(...present.map(({ close }) => lastMark(marks, close)));
  return `${opened}${first.close}${text.slice(end + 1)}`;
}

function quoteMarks(text: string): Map<string, number[]> {
  const marks = new Map<string, number[]>();
  for (let at = 0; at < text.length; at++) {
    if (!QUOTE_CHARS.has(text[at]) || isApostrophe(text, at)) continue;
    const positions = marks.get(text[at]) ?? [];
    positions.push(at);
    marks.set(text[at], positions);
  }
  return marks;
}

// An apostrophe between two letters (can't, Dana’s) is not a quote mark.
function isApostrophe(text: string, at: number): boolean {
  return (
    APOSTROPHES.has(text[at]) &&
    WORD_CHAR.test(text[at - 1] ?? "") &&
    WORD_CHAR.test(text[at + 1] ?? "")
  );
}

function isClosed(marks: Map<string, number[]>, kind: QuoteKind): boolean {
  if (kind.open === kind.close)
    return (marks.get(kind.open)?.length ?? 0) % 2 === 0;
  return lastMark(marks, kind.open) < lastMark(marks, kind.close);
}

function firstMark(marks: Map<string, number[]>, char: string): number {
  return marks.get(char)?.[0] ?? -1;
}

function lastMark(marks: Map<string, number[]>, char: string): number {
  return marks.get(char)?.at(-1) ?? -1;
}

function scrubWords(text: string): string {
  return scrubIdentifiers(
    text.replace(
      everywhere(RELATIVE_URL),
      (_match, before: string, path: string) => `${before}${scrubPath(path)}`,
    ),
  );
}

function scrubIdentifiers(text: string): string {
  return text
    .replace(everywhere(EMAIL), "[email]")
    .replace(everywhere(UUID), "[id]")
    .replace(everywhere(CONVEX_ID), "[id]")
    .replace(everywhere(TOKEN), "[token]")
    .replace(everywhere(US_REGISTRATION), "$1[tail]");
}

function isIdSegment(segment: string): boolean {
  if (segment.length > LONGEST_NAMED_SEGMENT || EMAIL.test(segment))
    return true;
  return ID_SHAPES.some((shape) => shape.exec(segment)?.[0] === segment);
}

function scrubLogEntry({ message, params }: LogEntry): LogEntry {
  const scrubbed: LogEntry = {};
  if (typeof message === "string") scrubbed.message = TEXT;
  if (Array.isArray(params)) scrubbed.params = params.map(() => TEXT);
  return scrubbed;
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

function scrubContexts(contexts: Contexts): Contexts {
  const scrubbed: Contexts = {};
  for (const [name, fields] of CONTEXT_FIELDS) {
    const context = contexts[name];
    if (isRecord(context)) scrubbed[name] = copyFields(context, fields);
  }
  return scrubbed;
}

function scrubException(exception: Exception, origin?: string): Exception {
  const { type, value, mechanism } = exception;
  const scrubbed: Exception = {};
  if (typeof type === "string") scrubbed.type = type;
  if (typeof value === "string")
    scrubbed.value = scrubErrorValue(scrubbed.type, value, origin);
  if (typeof mechanism?.type === "string")
    scrubbed.mechanism = {
      type: mechanism.type,
      ...copyFields(mechanism, MECHANISM_FIELDS),
    };
  const frames = records(exception.stacktrace?.frames);
  if (frames) scrubbed.stacktrace = { frames: frames.map(scrubFrame) };
  return scrubbed;
}

// The Convex rule runs first, whatever the type: an error typed as an engine
// error can carry a refusal too.
function scrubErrorValue(
  type: string | undefined,
  value: string,
  origin?: string,
): string {
  const call = CONVEX_CALL.exec(value)?.[0];
  if (call !== undefined) return `${call} ${REFUSAL}`;
  if (type !== undefined && ENGINE_ERRORS.has(type))
    return scrubText(value, origin);
  return type !== undefined && REFUSAL_TYPES.has(type) ? REFUSAL : TEXT;
}

function scrubLinkedUrl(url: string, origin: string | undefined): string {
  const prefix = ORIGIN.exec(url)?.[0] ?? "";
  const ownChunk =
    prefix.toLowerCase() === origin?.toLowerCase() &&
    ASSET_PATH.test(url.slice(prefix.length));
  return ownChunk ? url : prefix.replace(USERINFO, "$1");
}

function originOf(url: unknown): string | undefined {
  if (typeof url !== "string") return undefined;
  return ORIGIN.exec(url)?.[0].toLowerCase();
}

function scrubFrame(frame: StackFrame): StackFrame {
  const scrubbed: StackFrame = copyFields(frame, FRAME_FIELDS);
  if (typeof frame.filename === "string")
    scrubbed.filename = scrubPath(frame.filename);
  if (typeof frame.abs_path === "string")
    scrubbed.abs_path = scrubPath(frame.abs_path);
  return scrubbed;
}

// Sentry finds a frame's source map by matching the image's code_file to the
// frame's abs_path, so both go through scrubPath. Browser code has only
// source-map images.
function scrubImage(image: DebugImage): DebugImage[] {
  const { type, code_file, debug_id } = image;
  if (type !== "sourcemap" || typeof code_file !== "string") return [];
  if (typeof debug_id !== "string") return [];
  return [{ type, code_file: scrubPath(code_file), debug_id }];
}

function categoryOf(category: unknown): string {
  return typeof category === "string" && SDK_CATEGORIES.has(category)
    ? category
    : CUSTOM_CATEGORY;
}

function scrubMessage(category: string, message: string): string | undefined {
  if (category === "console") return undefined;
  if (SELECTOR_CATEGORIES.has(category)) return reducedSelector(message);
  if (category === "sentry.event") return scrubDescription(message);
  return TEXT;
}

function scrubDescription(description: string): string {
  const match = EVENT_DESCRIPTION.exec(description);
  if (!match) return TEXT;
  const [, type, value] = match;
  return `${type}: ${scrubErrorValue(type, value)}`;
}

// A value can hold `"]` or " > ", so one left-to-right scan keeps each
// element's tag, id and classes, skips its attributes, and stops at the first
// place that is not certainly an element's end.
function reducedSelector(selector: string): string {
  const head = new RegExp(ELEMENT_HEAD, "y");
  const name = new RegExp(ATTRIBUTE_NAME, "y");
  const kept: string[] = [];
  let at = 0;
  while (at < selector.length && kept.length < MOST_ELEMENTS) {
    const headEnd = matchEnd(head, selector, at);
    const attributes = selector[headEnd] === "[";
    if (!isElementHead(selector, at, headEnd, attributes)) break;
    kept.push(selector.slice(at, headEnd));
    const end = attributes ? attributesEnd(selector, headEnd, name) : headEnd;
    if (end === -1 || !selector.startsWith(ELEMENT_SEPARATOR, end)) break;
    at = end + ELEMENT_SEPARATOR.length;
  }
  return scrubIdentifiers(kept.join(ELEMENT_SEPARATOR));
}

// A head is trusted only when attributes or the element's end follow it: a
// value holding " > " leaves record text where the next head would start.
function isElementHead(
  text: string,
  start: number,
  end: number,
  attributes: boolean,
): boolean {
  const length = end - start;
  if (length === 0 || length > LONGEST_ELEMENT_HEAD) return false;
  return (
    attributes || end === text.length || text.startsWith(ELEMENT_SEPARATOR, end)
  );
}

// The index after the [name="value"] attributes that start at `from`, or -1
// when a value's first `"` is not followed by `]`: that value holds a `"`,
// and where it ends cannot be told.
function attributesEnd(text: string, from: number, name: RegExp): number {
  let at = from;
  while (text[at] === "[") {
    const nameEnd = matchEnd(name, text, at + 1);
    if (nameEnd === at + 1 || !text.startsWith('="', nameEnd)) return -1;
    const valueEnd = text.indexOf('"', nameEnd + 2);
    if (valueEnd === -1 || text[valueEnd + 1] !== "]") return -1;
    at = valueEnd + 2;
  }
  return at;
}

function matchEnd(sticky: RegExp, text: string, at: number): number {
  sticky.lastIndex = at;
  return sticky.test(text) ? sticky.lastIndex : at;
}

function keepData(
  category: string,
  data: Record<string, unknown>,
): Record<string, unknown> {
  const fields = BREADCRUMB_DATA.get(category) ?? strings(...ADDRESS_KEYS);
  const kept = copyFields(data, fields);
  for (const key of ADDRESS_KEYS) {
    const address = kept[key];
    if (typeof address === "string") kept[key] = scrubPath(address);
  }
  return kept;
}

function copyFields<T extends object>(
  source: T,
  fields: Fields<T>,
): Partial<T> {
  const copy: Partial<T> = {};
  for (const [key, kind] of fields) {
    if (typeof source[key] === kind) copy[key] = source[key];
  }
  return copy;
}

function strings(...keys: string[]): Fields<Record<string, unknown>> {
  return keys.map((key) => [key, "string"] as const);
}

function records<T>(list: T[] | undefined): (T & object)[] | undefined {
  if (!Array.isArray(list)) return undefined;
  return list.filter((item): item is T & object => isRecord(item));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
