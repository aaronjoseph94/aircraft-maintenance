/**
 * Responsibility: The rules for the privacy notice and terms of use: their
 *   plain-text format, limits, publish refusals and the profile's stamps.
 * Layer: Domain. Pure functions shared by the browser and Convex; no I/O.
 * Dependencies: zod, ./installProfile (type), ./rejection,
 *   ./settingVersions.
 *
 * The customer is the data controller and publishes its own texts. A text is
 * rendered from these blocks as text nodes only, so stored text can never
 * become markup, and only https: and mailto: addresses become links. Hidden
 * and control characters are refused on publish and dropped on reading: they
 * can make a link show one address and open another, or a clause read in an
 * order the publisher never saw. Limits count characters (code points), so
 * an emoji counts as one.
 */
import { z } from "zod";
import type { ProfileHolder } from "./installProfile";
import { Rejection } from "./rejection";
import {
  newestVersion,
  readPayload,
  SETTING_REASON_MAX_LENGTH,
  type SettingHistory,
} from "./settingVersions";

/** The two legal texts, each a versioned install-wide setting. */
export const LEGAL_KINDS = ["privacyNotice", "termsOfUse"] as const;

/** One legal text. */
export type LegalKind = (typeof LEGAL_KINDS)[number];

/** Each text's title, as screens name it. */
export const LEGAL_TITLES: Record<LegalKind, string> = {
  privacyNotice: "Privacy notice",
  termsOfUse: "Terms of use",
};

/** Where each text is read, before and after sign-in. */
export const LEGAL_PATHS: Record<LegalKind, "/privacy" | "/terms"> = {
  privacyNotice: "/privacy",
  termsOfUse: "/terms",
};

/** The longest text, in characters (code points) after trimming. */
export const LEGAL_TEXT_MAX = 40_000;

/**
 * The longest "what changed" note, in characters (code points) after
 * trimming.
 */
export const LEGAL_REASON_MAX = SETTING_REASON_MAX_LENGTH;

/** A run of text, or a link the reader may follow. */
export type LegalInline =
  { type: "text"; text: string } | { type: "link"; href: string; text: string };

/** One block of a legal text, as it is rendered. */
export type LegalBlock =
  | { type: "heading"; level: 1 | 2; text: string }
  | { type: "paragraph"; parts: LegalInline[] }
  | { type: "bullets"; items: LegalInline[][] };

/** A publish request as the browser sends it. */
export const publishLegalInput = z.object({
  kind: z.enum(LEGAL_KINDS),
  text: z.string(),
  reason: z.string(),
  /** The version the editor was opened on; 0 before the first. */
  version: z.number().int().nonnegative(),
});

/** A parsed {@link publishLegalInput}. */
export type PublishLegalInput = z.infer<typeof publishLegalInput>;

/** A published text as anyone may read it: never who published it. */
export interface PublishedLegalText {
  version: number;
  text: string;
  savedAt: number;
}

/** One version in the administrators' list. */
export interface LegalVersionSummary {
  version: number;
  savedAt: number;
  savedByName: string;
  reason: string;
  /** The text's length; 0 when `damaged`. */
  characters: number;
  /** The stored text cannot be read; the list still shows the version. */
  damaged: boolean;
}

/** Each text's current version and date; null when not published. */
export type LegalStamps = Record<
  LegalKind,
  { version: number; savedAt: number } | null
>;

const legalStampSchema = z
  .object({ version: z.number().int().positive(), savedAt: z.number() })
  .nullable();
const legalStampsSchema = z.object({
  privacyNotice: legalStampSchema,
  termsOfUse: legalStampSchema,
});

/** A legal text's stored payload. */
export const legalTextPayloadSchema = z.object({ text: z.string() });

/** The messages a publish is refused with. */
export const LEGAL_REFUSALS = {
  empty: "Enter the text before publishing.",
  tooLong: `The text is longer than ${LEGAL_TEXT_MAX.toLocaleString("en-US")} characters.`,
  reason: `Say what changed, in up to ${LEGAL_REASON_MAX} characters.`,
  placeholders: (left: readonly string[]) =>
    `Fill in or delete these before publishing: ${left.join(", ")}.`,
  hidden: (lines: readonly number[]) =>
    `Remove the hidden or control characters on line${lines.length > 1 ? "s" : ""} ${lines.join(", ")}.`,
  hiddenReason: "Remove the hidden or control characters from what changed.",
  direction: (lines: readonly number[]) =>
    `Remove the hidden characters that change the reading direction, on line${lines.length > 1 ? "s" : ""} ${lines.join(", ")}.`,
  unchanged: (version: number) => `Nothing changed since version ${version}.`,
} as const;

/**
 * Why publishing is unavailable without the server: in the demo, which has
 * no administrator of its own, the texts stay the shipped drafts.
 */
export const LEGAL_PUBLISH_NEEDS_SERVER =
  "Publishing needs the connected app. In the demo, an install's administrator publishes its own.";

const SAFE_LINK_PROTOCOLS = new Set(["https:", "mailto:"]);
// Invisible characters that reorder or hide text: the embedding, override
// and isolate controls, the direction marks (LRM, RLM, ALM), zero-width
// characters and the byte-order mark, the line and paragraph separators, C0
// and C1 controls and DEL, a CR that is not part of a CRLF line break, and
// lone surrogates (the "u" flag keeps a valid pair, such as an emoji, whole).
const HIDDEN_CHARACTER_SOURCE =
  "[\\u202A-\\u202E\\u2066-\\u2069\\u200E\\u200F\\u061C\\u200B-\\u200D\\u2060\\uFEFF\\u2028\\u2029\\u0000-\\u0008\\u000B\\u000C\\u000E-\\u001F\\u007F-\\u009F\\uD800-\\uDFFF]|\\r(?!\\n)";
const HIDDEN_CHARACTER = new RegExp(HIDDEN_CHARACTER_SOURCE, "u");

/**
 * Splits a legal text into the blocks a reader sees. Only `# ` and `## `
 * headings, blank-line paragraphs and `- ` bullets are read; anything else,
 * HTML and other Markdown included, stays plain text. Hidden and control
 * characters are dropped, also from a text published before they were
 * refused; the stored text is never changed.
 *
 * @param text - The text as stored or typed.
 * @returns The blocks in order; lines of a paragraph are trimmed and joined
 *   with "\n". [] for blank text.
 */
export function parseLegalText(text: string): LegalBlock[] {
  const draft: Draft = { blocks: [], paragraph: [], bullets: [] };
  for (const line of linesOf(withoutHiddenCharacters(text)))
    addLine(draft, line.trim());
  flushParagraph(draft);
  flushBullets(draft);
  return draft.blocks;
}

/**
 * The `[[…]]` placeholders a text still holds, which block publishing.
 *
 * @param text - A draft, or a text about to be published.
 * @returns Each distinct placeholder once, in order of first appearance.
 */
export function unfilledPlaceholders(text: string): string[] {
  return [...new Set(text.match(/\[\[[^[\]]+\]\]/g) ?? [])];
}

/**
 * The lines of a text that hold a hidden or control character, which blocks
 * publishing.
 *
 * @param text - A draft, or a text about to be published, as typed.
 * @returns Line numbers, counting from 1 at the first line as typed, in
 *   order.
 */
export function hiddenCharacterLines(text: string): number[] {
  return linesOf(text).flatMap((line, n) =>
    HIDDEN_CHARACTER.test(line) ? [n + 1] : [],
  );
}

/**
 * A text without its hidden and control characters, for display and for the
 * editor's Remove hidden characters; tab and line breaks stay.
 *
 * @param text - Any text.
 * @returns The text with every character {@link hiddenCharacterLines} finds
 *   removed.
 */
export function withoutHiddenCharacters(text: string): string {
  return text.replace(new RegExp(HIDDEN_CHARACTER_SOURCE, "gu"), "");
}

/**
 * A text's length as the limits count it.
 *
 * @param text - Any text.
 * @returns Its code points: an emoji is one, a lone surrogate is one.
 */
export function characterCount(text: string): number {
  return [...text].length;
}

/**
 * Checks a publish request against the current version's text.
 *
 * @param input - The request.
 * @param current - The current version and its text; null when none was
 *   published or its stored text cannot be read, so it never counts as
 *   unchanged.
 * @returns The text and reason to store, trimmed.
 * @throws {Rejection} One of {@link LEGAL_REFUSALS}, checked in this order:
 *   empty text, over-long text, the reason, placeholders left, hidden
 *   characters in the text (lines counted as typed), hidden characters in
 *   the reason, unchanged.
 */
export function checkPublication(
  input: PublishLegalInput,
  current: { version: number; text: string } | null,
): { text: string; reason: string } {
  const text = input.text.trim();
  const reason = input.reason.trim();
  if (!text) throw new Rejection(LEGAL_REFUSALS.empty);
  if (characterCount(text) > LEGAL_TEXT_MAX)
    throw new Rejection(LEGAL_REFUSALS.tooLong);
  if (!reason || characterCount(reason) > LEGAL_REASON_MAX)
    throw new Rejection(LEGAL_REFUSALS.reason);
  const left = unfilledPlaceholders(text);
  if (left.length) throw new Rejection(LEGAL_REFUSALS.placeholders(left));
  const hidden = hiddenCharacterLines(input.text);
  if (hidden.length) throw new Rejection(LEGAL_REFUSALS.hidden(hidden));
  if (HIDDEN_CHARACTER.test(reason))
    throw new Rejection(LEGAL_REFUSALS.hiddenReason);
  if (current?.text === text)
    throw new Rejection(LEGAL_REFUSALS.unchanged(current.version));
  return { text, reason };
}

/**
 * Each legal text's version and date, the install profile's `legal` field.
 *
 * @param history - Each setting's newest versions, newest first.
 * @returns A stamp per kind; null for a text never published or whose newest
 *   stored text cannot be read, as the public read then answers null too.
 */
export function legalStampsFrom(history: SettingHistory): LegalStamps {
  const stamp = (kind: LegalKind) => {
    const row = newestVersion(history, kind);
    const read = readPayload(kind, row, legalTextPayloadSchema);
    return row && read.state === "read"
      ? { version: row.version, savedAt: row.savedAt }
      : null;
  };
  return {
    privacyNotice: stamp("privacyNotice"),
    termsOfUse: stamp("termsOfUse"),
  };
}

/**
 * Each legal text's version and date as the device's cached profile holds
 * them, for /about and the links shown in every view.
 *
 * @param s - A snapshot or anything else that carries the cached profile.
 * @returns The stamps; undefined when the copy lacks the field (cached by an
 *   older release) or it no longer fits, so a screen says it cannot tell
 *   rather than "not published".
 */
export function legalOf(s: ProfileHolder): LegalStamps | undefined {
  const cached = legalStampsSchema.safeParse(s.installProfile?.legal);
  return cached.success ? cached.data : undefined;
}

// A lone CR is a hidden character, not a line break: it is refused, and
// dropped before display.
function linesOf(text: string): string[] {
  return text.split(/\r?\n/);
}

interface Draft {
  blocks: LegalBlock[];
  paragraph: string[];
  bullets: LegalInline[][];
}

function addLine(draft: Draft, line: string) {
  const heading = /^(#{1,2}) +(\S.*)$/.exec(line);
  if (heading || !line) {
    flushParagraph(draft);
    flushBullets(draft);
  }
  if (heading) {
    const level = heading[1].length === 1 ? 1 : 2;
    draft.blocks.push({ type: "heading", level, text: heading[2] });
  } else if (line.startsWith("- ")) {
    flushParagraph(draft);
    draft.bullets.push(inlineParts(line.slice(2).trim()));
  } else if (line) {
    flushBullets(draft);
    draft.paragraph.push(line);
  }
}

function flushParagraph(draft: Draft) {
  if (!draft.paragraph.length) return;
  const parts = inlineParts(draft.paragraph.join("\n"));
  draft.blocks.push({ type: "paragraph", parts });
  draft.paragraph = [];
}

function flushBullets(draft: Draft) {
  if (!draft.bullets.length) return;
  draft.blocks.push({ type: "bullets", items: draft.bullets });
  draft.bullets = [];
}

// A sentence's closing punctuation after an address is not part of it.
function inlineParts(text: string): LegalInline[] {
  const parts: LegalInline[] = [];
  let rest = 0;
  for (const match of text.matchAll(/(?:https:\/\/|mailto:)[^\s<>"'`]+/g)) {
    const href = match[0].replace(/[.,;:!?)\]]+$/, "");
    if (!isSafeLink(href)) continue;
    pushText(parts, text.slice(rest, match.index));
    parts.push({ type: "link", href, text: href });
    rest = match.index + href.length;
  }
  pushText(parts, text.slice(rest));
  return parts;
}

function pushText(parts: LegalInline[], text: string) {
  const last = parts.at(-1);
  if (!text) return;
  if (last?.type === "text") last.text += text;
  else parts.push({ type: "text", text });
}

function isSafeLink(href: string): boolean {
  const url = parseUrl(href);
  if (!url) return false;
  const target = url.protocol === "https:" ? url.hostname : url.pathname;
  return SAFE_LINK_PROTOCOLS.has(url.protocol) && target.length > 0;
}

function parseUrl(href: string): URL | null {
  try {
    return new URL(href);
  } catch (error) {
    // An address that does not parse stays text; URL throws only TypeError
    // for that, so anything else is a fault and surfaces.
    if (error instanceof TypeError) return null;
    throw error;
  }
}

/** Temporary alias of {@link hiddenCharacterLines} for the editor. */
export const hiddenDirectionLines = hiddenCharacterLines;
/** Temporary alias of {@link withoutHiddenCharacters} for the editor. */
export const withoutHiddenDirection = withoutHiddenCharacters;
