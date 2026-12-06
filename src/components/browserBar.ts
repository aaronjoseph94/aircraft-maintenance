/**
 * Responsibility: Colours the mobile browser bar to match the header band in
 *   the theme and accent the page shows.
 * Layer: UI. Writes the page's theme-color <meta>s; no React.
 * Dependencies: none (reads --browser-bar from src/styles/tokens.css).
 *
 * The <meta>s in index.html hold the default accent's colours for the device
 * scheme; the app's own theme and the install's accent can differ from both.
 * public/theme-init.js mirrors this before the first frame.
 */

const THEME_COLOR_METAS = 'meta[name="theme-color"]';
const BROWSER_BAR_TOKEN = "--browser-bar";

/**
 * Sets every theme-color <meta> to the page's current `--browser-bar`, so the
 * bar follows the theme class and `data-accent` already on <html>.
 *
 * @param doc - The page. A page with no window, or before the stylesheets
 *   apply (an empty token), keeps its <meta>s as they are.
 */
export function paintBrowserBar(doc: Document = document): void {
  const view = doc.defaultView;
  if (!view) return;
  const colour = view
    .getComputedStyle(doc.documentElement)
    .getPropertyValue(BROWSER_BAR_TOKEN)
    .trim();
  if (!colour) return;
  for (const meta of doc.querySelectorAll(THEME_COLOR_METAS))
    meta.setAttribute("content", colour);
}
