/**
 * Responsibility: The largest file each kind of branding image may be.
 * Layer: Domain. Constants only, with no imports, so the Worker can check
 *   Convex's answers against them without bundling the domain model.
 * Dependencies: none.
 */

/** The largest logo file, 1 MiB. */
export const LOGO_MAX_BYTES = 1_048_576;
/** The largest icon file, 256 KiB. */
export const ICON_MAX_BYTES = 262_144;
/** The largest default aircraft photo file, 1 MiB. */
export const AIRCRAFT_PHOTO_MAX_BYTES = 1_048_576;
