/**
 * Responsibility: Names the product once, for every user-facing string.
 * Layer: Domain. Pure constants shared by the browser, the service worker,
 *   Convex and build tooling; no I/O, no React.
 * Dependencies: none.
 *
 * "Maintenance Records" is a placeholder until the owner chooses the name.
 */

/** The product's name as users read it: page title, manifest, shell, text. */
export const PRODUCT_NAME = "Maintenance Records";

/**
 * How an export names the records system without naming the product, so a
 * customer's records never advertise it: "this records system".
 */
export const THIS_SYSTEM = "this records system";
