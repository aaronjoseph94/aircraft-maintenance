/**
 * Responsibility: The largest file and pixel count each kind of branding
 *   image may have.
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

// A PNG's file size says nothing of its decoded size: 1 MiB of image data can
// inflate to a gigabyte. Whatever decodes a stored image in full (the PDF
// writer) first checks its declared pixels against these. Each is four times
// what the browser prepares, so no image it made is ever turned away.
/** The most pixels a logo may declare: prepared logos are at most 1024². */
export const LOGO_MAX_PIXELS = 4 * 1024 * 1024;
/** The most pixels an icon may declare: the largest icon is 512². */
export const ICON_MAX_PIXELS = 4 * 512 * 512;
/** The most pixels a default aircraft photo may declare: it is 1280 × 500. */
export const AIRCRAFT_PHOTO_MAX_PIXELS = 4 * 1280 * 500;
