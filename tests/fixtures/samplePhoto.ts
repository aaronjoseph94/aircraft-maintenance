/**
 * Responsibility: Names the image the upload specs attach as a photo.
 * Layer: Test. Upload fixture for the Playwright specs.
 * Dependencies: node:path.
 *
 * The specs assert this file's name, icon-192.png, in labels such as "Open
 * logbook photo icon-192.png", so the file may move but keeps its name.
 */
import path from "node:path";

/** Absolute path of the sample photo, resolved from the repository root. */
export const SAMPLE_PHOTO_PATH = path.resolve(
  "public/default-icons/icon-192.png",
);
