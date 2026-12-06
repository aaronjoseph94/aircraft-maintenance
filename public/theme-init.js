/**
 * Responsibility: Applies the saved theme and text size before the first
 *   paint, so a reload never shows a frame in the wrong theme, size or
 *   accent, titles the page with the install's stored name, and colours the
 *   browser bar to match.
 * Layer: UI. Classic blocking script in index.html's <head>, before the app.
 * Dependencies: none.
 *
 * A static file, not an inline script, so the CSP's `script-src 'self'` allows
 * it. It mirrors storedChoice() and resolveTheme() in
 * src/components/design.tsx: "light" and "dark" are fixed, while "system"
 * (Match this device), nothing saved and blocked storage take the device's
 * setting. initTheme() there takes over once the app has loaded and follows
 * the device as it changes. Text size mirrors readStored() in
 * src/components/LargeText.tsx. The browser bar mirrors paintBrowserBar() in
 * src/components/browserBar.ts.
 */
// Strict, so the block's functions and bindings stay out of the page's
// globals without wrapping the script in one long function.
"use strict";
{
  const root = document.documentElement;
  if (storedTheme() === "dark") root.classList.add("dark");
  try {
    if (localStorage.getItem("mr-large-text") === "on")
      root.classList.add("large-text");
  } catch {
    // Storage blocked: normal text size.
  }
  const config = storedConfig();
  applyTitle(config);
  let accent = rememberedAccent();
  if (!isAccent(accent)) accent = config && config.accent;
  if (isAccent(accent)) root.setAttribute("data-accent", accent);
  // The stylesheets load after this script, and the first frame waits for
  // them, so the band's colour can be read just before that frame.
  requestAnimationFrame(paintBrowserBar);

  function storedTheme() {
    try {
      const saved = localStorage.getItem("mr-theme");
      if (saved === "dark" || saved === "light") return saved;
    } catch {
      // Storage blocked: fall through to the device's setting.
    }
    try {
      return window.matchMedia("(prefers-color-scheme: dark)").matches
        ? "dark"
        : "light";
    } catch {
      // No usable matchMedia: assume the light theme.
      return "light";
    }
  }

  // The install config src/data/installConfig.ts stores. A classic script
  // cannot import the schema, so each use checks only the field it reads; a
  // wrong title or accent is harmless, and the app validates the copy at boot.
  function storedConfig() {
    try {
      return JSON.parse(localStorage.getItem("mr-install-config"));
    } catch {
      // Storage blocked or a corrupt copy: nothing stored.
      return null;
    }
  }

  // As the schema does: trimmed, then 1 to APP_NAME_MAX code points.
  function applyTitle(config) {
    const APP_NAME_MAX = 60;
    const name =
      config && typeof config.appName === "string" ? config.appName.trim() : "";
    const length = Array.from(name).length;
    if (length >= 1 && length <= APP_NAME_MAX) document.title = name;
  }

  // The accent src/components/installBranding.ts last painted, which is the
  // profile's once signed in, else the stored config's.
  function rememberedAccent() {
    try {
      return localStorage.getItem("mr-accent");
    } catch {
      // Storage blocked: the stored config's accent, if any, else the default.
      return null;
    }
  }

  // Both theme-color metas take the band colour of the theme and accent set
  // above; before the stylesheets apply, they keep index.html's defaults.
  function paintBrowserBar() {
    const colour = getComputedStyle(root)
      .getPropertyValue("--browser-bar")
      .trim();
    if (!colour) return;
    for (const meta of document.querySelectorAll('meta[name="theme-color"]'))
      meta.setAttribute("content", colour);
  }

  // Only the id's pattern is checked: an id with no block in tokens.css shows
  // the default.
  function isAccent(id) {
    const ACCENT_ID = /^[a-z][a-z0-9-]{0,31}$/;
    return typeof id === "string" && ACCENT_ID.test(id);
  }
}
