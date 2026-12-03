/**
 * Responsibility: Finds and drops the invisible characters that reorder or
 *   hide text, for every rule that refuses them on save and every reader
 *   that drops them when shown or names a file.
 * Layer: Domain. Pure functions shared by the browser and Convex; no I/O.
 * Dependencies: none.
 *
 * Text that reads differently from what is stored misleads a records
 * system's reader (the "Trojan Source" bidi attack, CVE-2021-42574).
 */

// The embedding, override and isolate controls, the direction marks (LRM,
// RLM, ALM), the zero-width space, word joiner and byte-order mark, the line
// and paragraph separators, C0 and C1 controls and DEL, a CR that is not part
// of a CRLF line break, lone surrogates (the "u" flag keeps a valid pair,
// such as an emoji, whole), and characters that show blank or not at all: the
// soft hyphen, the Hangul fillers, the invisible math operators and the tag
// characters, which can carry unseen text. ZWNJ and ZWJ stay: Persian, Indic
// and other scripts and emoji sequences need them, and they reorder nothing;
// so do CGJ (U+034F) and the Mongolian vowel separator (U+180E). Dropping the
// tags turns a subdivision flag, such as Scotland's, into a plain black flag.
// Tab and LF stay for multi-line texts; one-line rules refuse them apart.
/**
 * The hidden characters as a RegExp source of one character per match, for
 * a reader that replaces them rather than drops them; compile it with the
 * "u" flag, or a lone surrogate splits an emoji.
 */
export const HIDDEN_CHARACTER_SOURCE =
  "[\\u202A-\\u202E\\u2066-\\u2069\\u200E\\u200F\\u061C\\u200B\\u2060\\uFEFF\\u2028\\u2029\\u0000-\\u0008\\u000B\\u000C\\u000E-\\u001F\\u007F-\\u009F\\uD800-\\uDFFF\\u00AD\\u115F\\u1160\\u3164\\uFFA0\\u2061-\\u2064\\u{E0000}-\\u{E007F}]|\\r(?!\\n)";
const HIDDEN_CHARACTER = new RegExp(HIDDEN_CHARACTER_SOURCE, "u");

/**
 * Whether text holds a hidden or control character.
 *
 * @param text - Any text, as typed or stored.
 * @returns True for any character {@link withoutHiddenCharacters} drops.
 */
export function hasHiddenCharacter(text: string): boolean {
  return HIDDEN_CHARACTER.test(text);
}

/**
 * Text without its hidden and control characters, for display; the stored
 * text is never changed.
 *
 * @param text - Any text.
 * @returns The text with every hidden character removed; tab, LF and CRLF
 *   stay.
 */
export function withoutHiddenCharacters(text: string): string {
  return text.replace(new RegExp(HIDDEN_CHARACTER_SOURCE, "gu"), "");
}

/**
 * Record text made safe for a download's file name. A direction override
 * in a name such as a registration could make a ".pdf" read as another
 * extension, and a slash would name a folder.
 *
 * @param text - Record text, such as an aircraft's registration.
 * @param fallback - The part to use when nothing is left.
 * @returns The text without hidden characters, with every character other
 *   than an ASCII letter, digit or hyphen as "_"; `fallback` when empty.
 */
export function fileNamePart(text: string, fallback: string): string {
  return withoutHiddenCharacters(text).replace(/[^a-z0-9-]/gi, "_") || fallback;
}
