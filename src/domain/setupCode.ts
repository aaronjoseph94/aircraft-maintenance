/**
 * Responsibility: The one-time setup code that claims a new install: making
 *   it, reading it as typed, its fingerprint, and the claim's messages.
 * Layer: Domain. Web Crypto only, so the browser, Node and Convex mutations
 *   share it; no other I/O, no React.
 * Dependencies: ./rejection.
 *
 * The first 15 characters (75 bits) select the code and the last 10 (50 bits)
 * verify it; only a selector match counts an attempt, so a stranger cannot
 * spend the hourly allowance. The public fingerprint gives the code up only
 * after a 75-bit search for the selector (tens of thousands of GPU-years), so
 * a fast hash is enough. Each selector character a person learns cuts that
 * search by 5 bits: with five known, the rest falls offline in a GPU-day or
 * two, past the attempt limit. Every part of the code is secret.
 */
import { Rejection } from "./rejection";

/** Characters in a code: 125 random bits at 5 bits each. */
export const SETUP_CODE_LENGTH = 25;
/** The leading characters that select the code (75 bits). */
export const SETUP_SELECTOR_LENGTH = 15;
/** How long setup stays open after the deploy step opens it. */
export const SETUP_WINDOW_MS = 7 * 24 * 3_600_000;
/** Wrong codes allowed per hour, counted only once the selector matches. */
export const SETUP_ATTEMPTS_PER_HOUR = 5;
/** The longest code input accepted, spaces and hyphens included. */
export const SETUP_CODE_INPUT_MAX = 64;

/**
 * Where an install stands: `waiting` for the deploy step to open setup,
 * `open` for a claim, or `ready` once it has an account.
 */
export type SetupStatus = "ready" | "open" | "waiting";

/**
 * A claim's answer: `closed` when the install already has an account,
 * `waiting` when no unexpired code is pending, `invalid` when the code does
 * not match the pending one.
 */
export type ClaimOutcome =
  { ok: true } | { ok: false; reason: "closed" | "waiting" | "invalid" };

/** A code's two SHA-256 digests, unpadded base64url: all the server keeps. */
export interface SetupCodeHashes {
  selectorHash: string;
  codeHash: string;
}

/** A claim whose code matched no pending code. */
export const SETUP_INVALID =
  "That setup code was not accepted. Check it, or ask for a new one.";
/** A claim, or the setup screen, while no unexpired code is pending. */
export const SETUP_WAITING =
  "This install is not open for setup. Ask whoever deployed it to open setup again.";
/** A claim, or the setup screen, once the install has an account. */
export const SETUP_CLOSED = "This install is already set up. Sign in.";
/** The setup screen without a connection: claiming needs the server. */
export const SETUP_OFFLINE = "Connect to the internet to set up this install.";
/** A claim after the hour's allowance of wrong codes is spent. */
export const SETUP_TOO_MANY_ATTEMPTS =
  "Too many attempts with this setup code. Try again within the hour.";
/** Opening setup on an install that has accounts or was claimed. */
export const SETUP_HAS_ACCOUNTS =
  "This install already has accounts; setup stays closed.";
/** A fingerprint the deploy step cannot read. */
export const FINGERPRINT_INVALID =
  "That is not a setup-code fingerprint. Copy it again from the setup-code page.";

// Crockford base32: no I, L, O or U, so a code reads aloud and copies by hand.
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const BITS_PER_CHARACTER = 5;
const CHARACTER_MASK = BigInt(ALPHABET.length - 1);
const RANDOM_BYTES = 16;
// "sc1" names this scheme so a later one can be told apart.
const FINGERPRINT_SCHEME = "sc1";
// A SHA-256 digest is 32 bytes: 43 base64url characters unpadded.
const DIGEST_CHARACTERS = 43;
const DIGEST = `([A-Za-z0-9_-]{${DIGEST_CHARACTERS}})`;
const FINGERPRINT_PATTERN = new RegExp(
  String.raw`^${FINGERPRINT_SCHEME}\.${DIGEST}\.${DIGEST}$`,
);

/**
 * Makes a new setup code from 125 random bits, formatted for a person to copy.
 * Make codes in the browser or Node only, never in a Convex query or
 * mutation, which must stay deterministic.
 *
 * @param random - Returns 16 random bytes, given an array of that size to
 *   fill; tests pass a fixed source. Defaults to `crypto.getRandomValues`.
 * @returns The code in five groups of five, such as
 *   `000G4-0R40M-30E20-9185G-R38E1`.
 * @throws Error when the source returns other than 16 bytes.
 */
export function generateSetupCode(
  random: (bytes: Uint8Array<ArrayBuffer>) => Uint8Array = (bytes) =>
    crypto.getRandomValues(bytes),
): string {
  const bytes = random(new Uint8Array(RANDOM_BYTES));
  if (bytes.length !== RANDOM_BYTES)
    throw new Error(`A setup code needs ${RANDOM_BYTES} random bytes.`);
  return formatSetupCode(encodeLeadingBits(bytes));
}

/**
 * Reads a setup code as a person typed or pasted it: any case or width, with
 * spaces, dashes or invisible formatting marks anywhere, and I, L or O for the
 * 1 and 0 they resemble. Look-alike letters from other scripts do not read.
 *
 * @param input - The text entered.
 * @returns The 25-character code, or null when the input is longer than
 *   SETUP_CODE_INPUT_MAX or does not read as a code.
 */
export function normalizeSetupCode(input: string): string | null {
  if (input.length > SETUP_CODE_INPUT_MAX) return null;
  const code = input
    .normalize("NFKC")
    .toUpperCase()
    .replace(/[\s\p{Pd}\p{Cf}]/gu, "")
    .replace(/[IL]/g, "1")
    .replace(/O/g, "0");
  return isNormalized(code) ? code : null;
}

/**
 * Splits a normalized code into five groups of five, as people read it.
 *
 * @param code - A code from normalizeSetupCode.
 * @returns The code with a hyphen after every fifth character but the last.
 */
export function formatSetupCode(code: string): string {
  return code.replace(/(.{5})(?=.)/g, "$1-");
}

/**
 * Hashes a code for storage: SHA-256 of `selector|` and its first 15
 * characters, and of `code|` and the whole code.
 *
 * @param code - A code from normalizeSetupCode.
 * @returns Both digests in unpadded base64url.
 * @throws Error when the code is not normalized, since its hashes could never
 *   match.
 */
export async function setupCodeHashes(code: string): Promise<SetupCodeHashes> {
  if (!isNormalized(code))
    throw new Error("A setup code must be normalized before it is hashed.");
  const [selectorHash, codeHash] = await Promise.all([
    sha256Base64Url(`selector|${code.slice(0, SETUP_SELECTOR_LENGTH)}`),
    sha256Base64Url(`code|${code}`),
  ]);
  return { selectorHash, codeHash };
}

/**
 * Writes the fingerprint the customer hands to whoever deploys the install.
 * It may travel openly, as long as no part of the code does.
 *
 * @param h - The code's hashes.
 * @returns `sc1.<selectorHash>.<codeHash>`.
 */
export function fingerprintOf(h: SetupCodeHashes): string {
  return `${FINGERPRINT_SCHEME}.${h.selectorHash}.${h.codeHash}`;
}

/**
 * Reads a fingerprint as pasted into the deploy step, ignoring spaces and
 * line breaks around it.
 *
 * @param text - The fingerprint as pasted.
 * @returns The hashes it carries.
 * @throws Rejection with FINGERPRINT_INVALID for another prefix, a digest of
 *   another length, or a character outside base64url.
 */
export function parseFingerprint(text: string): SetupCodeHashes {
  const match = FINGERPRINT_PATTERN.exec(text.trim());
  if (!match) throw new Rejection(FINGERPRINT_INVALID);
  const [, selectorHash, codeHash] = match;
  return { selectorHash, codeHash };
}

/**
 * Compares two digests in a time that does not depend on their content, so a
 * wrong guess's timing does not show how much of it matched.
 *
 * @param a - A digest from setupCodeHashes or a stored row.
 * @param b - The digest to compare it with.
 * @returns Whether both are 43 characters long and identical; false for any
 *   other length, so a deleted hash passed as "" never matches.
 */
export function sameDigest(a: string, b: string): boolean {
  // A digest's length is public, so refusing another length at once leaks
  // nothing.
  if (a.length !== DIGEST_CHARACTERS || b.length !== DIGEST_CHARACTERS)
    return false;
  let difference = 0;
  for (let i = 0; i < a.length; i++)
    difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return difference === 0;
}

function isNormalized(code: string): boolean {
  return (
    code.length === SETUP_CODE_LENGTH &&
    [...code].every((character) => ALPHABET.includes(character))
  );
}

// The first 125 of the 128 bits, most significant first: the guide's generator
// page must read its bytes the same way to show the same code.
function encodeLeadingBits(bytes: Uint8Array): string {
  let value = 0n;
  for (const byte of bytes) value = (value << 8n) | BigInt(byte);
  value >>= BigInt(bytes.length * 8 - SETUP_CODE_LENGTH * BITS_PER_CHARACTER);
  let code = "";
  for (let index = SETUP_CODE_LENGTH - 1; index >= 0; index--) {
    const shift = BigInt(index * BITS_PER_CHARACTER);
    code += ALPHABET.charAt(Number((value >> shift) & CHARACTER_MASK));
  }
  return code;
}

async function sha256Base64Url(text: string): Promise<string> {
  const data = new TextEncoder().encode(text);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  return btoa(String.fromCharCode(...digest))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}
