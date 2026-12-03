/**
 * Responsibility: The length limits of the organization's names, shared by
 *   the stored record and the public branding.
 * Layer: Domain. Constants only; no imports, so the Worker can use them.
 * Dependencies: none.
 */

/** The longest short name, in characters after trimming. */
export const SHORT_NAME_MAX = 20;
