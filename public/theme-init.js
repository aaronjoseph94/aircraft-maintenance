/**
 * Responsibility: Applies the saved theme and text size before the first
 *   paint, so a reload never shows a frame in the wrong theme, size or
 *   accent, and titles the page with the install's stored name.
 * Layer: UI. Classic blocking script in index.html's <head>, before the app.
 * Dependencies: none.
 *
 * A static file, not an inline script, so the CSP's `script-src 'self'` allows
 * it. It mirrors storedChoice() and resolveTheme() in
 * src/components/design.tsx: "light" and "dark" are fixed, while "system"
 * (Match this device), nothing saved and blocked storage take the device's
 * setting. initTheme() there takes over once the app has loaded and follows
 * the device as it changes. Text size mirrors readStored() in
 * src/components/LargeText.tsx.
 */
(function () {
  var theme = null;
  try {
    var saved = localStorage.getItem("mr-theme");
    if (saved === "dark" || saved === "light") theme = saved;
  } catch {
    // Storage blocked: fall through to the device's setting.
  }
  if (!theme)
    try {
      theme = window.matchMedia("(prefers-color-scheme: dark)").matches
        ? "dark"
        : "light";
    } catch {
      // No usable matchMedia: assume the light theme.
      theme = "light";
    }
  if (theme === "dark") document.documentElement.classList.add("dark");
  try {
    if (localStorage.getItem("mr-large-text") === "on")
      document.documentElement.classList.add("large-text");
  } catch {
    // Storage blocked: normal text size.
  }
  // Titles the page from the install config src/data/installConfig.ts stores.
  // A classic script cannot import the schema, so this checks only the name,
  // as the schema does: trimmed, then 1 to APP_NAME_MAX code points. A wrong
  // title is harmless, and the app validates the copy at boot.
  var APP_NAME_MAX = 60;
  try {
    var config = JSON.parse(localStorage.getItem("mr-install-config"));
    var name =
      config && typeof config.appName === "string" ? config.appName.trim() : "";
    var length = Array.from(name).length;
    if (length >= 1 && length <= APP_NAME_MAX) document.title = name;
  } catch {
    // Storage blocked or a corrupt copy: the page keeps its built-in title.
  }
  // The accent src/components/installBranding.ts last painted, which is the
  // profile's once signed in, else the stored config's. Only the id's pattern
  // is checked: an id with no block in tokens.css shows the default.
  var ACCENT_ID = /^[a-z][a-z0-9-]{0,31}$/;
  function isAccent(id) {
    return typeof id === "string" && ACCENT_ID.test(id);
  }
  try {
    var accent = localStorage.getItem("mr-accent");
    if (!isAccent(accent)) {
      var stored = JSON.parse(localStorage.getItem("mr-install-config"));
      accent = stored && stored.accent;
    }
    if (isAccent(accent))
      document.documentElement.setAttribute("data-accent", accent);
  } catch {
    // Storage blocked or a corrupt copy: the page keeps the default accent.
  }
})();
