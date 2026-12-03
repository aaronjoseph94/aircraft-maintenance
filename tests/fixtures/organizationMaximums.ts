/**
 * Responsibility: The longest organization name and certificate number the
 *   fields take, for tests that check an export prints them whole.
 * Layer: Test. Fixture for vitest suites and Playwright specs.
 * Dependencies: none.
 */

/** A 60-character organization name, the longest the field takes. */
export const MAX_NAME =
  "Mission Aviation Fellowship of North America Flight Ops Wing";
/** A 40-character certificate number, the longest the field takes. */
export const MAX_CERTIFICATE = "MAFA-135-CERT-2026-WICHITA-KS-0000000042";
/** The longest organization line: the name and the certificate number. */
export const MAX_ORGANIZATION_LINE = `${MAX_NAME}, certificate number ${MAX_CERTIFICATE}`;
/** A 60-character name of the widest letter, which wraps only mid-word. */
export const WIDE_NAME = "W".repeat(MAX_NAME.length);
