/**
 * Responsibility: Keeps public/theme-init.js, which cannot import, reading the
 *   same storage keys the app writes, and titling the page from the stored
 *   install config only when the schema would accept its name.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/design.tsx, LargeText.tsx and
 *   src/data/installConfig.ts (read as text), src/domain/installConfig.ts
 *   (APP_NAME_MAX), public/theme-init.js (run in a node:vm context).
 *
 * A key renamed on one side only would flash the wrong theme or text size on
 * every reload, and no other test would notice.
 */
// @vitest-environment node
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { APP_NAME_MAX } from "../domain/installConfig";

const read = (path: string) => readFileSync(path, "utf8");
const BUILT_IN_TITLE = "Built-in title";
// U+1F6E9, two UTF-16 units: the schema counts it as one character.
const SMALL_AIRPLANE = "\u{1F6E9}";

/** The string a module declares as `const <name> = "<value>"`. */
function declaredKey(source: string, name: string): string {
  const match = new RegExp(`const ${name} = "([^"]+)"`).exec(source);
  if (!match) throw new Error(`${name} is not declared as a string constant`);
  return match[1];
}

describe("public/theme-init.js", () => {
  const script = read("public/theme-init.js");

  it("reads the theme key the app saves", () => {
    const key = declaredKey(read("src/components/design.tsx"), "THEME_KEY");
    expect(script).toContain(`localStorage.getItem("${key}")`);
  });

  it("reads the large-text key the app saves", () => {
    const key = declaredKey(
      read("src/components/LargeText.tsx"),
      "LARGE_TEXT_KEY",
    );
    expect(script).toContain(`localStorage.getItem("${key}")`);
  });

  it("reads the install config key the app stores", () => {
    const key = declaredKey(
      read("src/data/installConfig.ts"),
      "INSTALL_CONFIG_KEY",
    );
    expect(script).toContain(`localStorage.getItem("${key}")`);
  });
});

describe("the page title before the app loads", () => {
  const atLimit = SMALL_AIRPLANE.repeat(APP_NAME_MAX);

  it.each([
    ["a stored name", "Hangar Test Records", "Hangar Test Records"],
    ["a name with spaces around it", "  Hangar  ", "Hangar"],
    [`${APP_NAME_MAX} characters of two code units each`, atLimit, atLimit],
  ])("is the install's name for %s", (_, appName, title) => {
    expect(titleAfterInit(JSON.stringify({ appName }))).toBe(title);
  });

  it.each([
    ["no stored config", null],
    ["a corrupt copy", "{"],
    ["a blank name", '{"appName":"   "}'],
    [
      "a name over the limit",
      JSON.stringify({ appName: "x".repeat(APP_NAME_MAX + 1) }),
    ],
    ["a name that is not text", '{"appName":42}'],
  ])("stays built in with %s", (_, stored) => {
    expect(titleAfterInit(stored)).toBe(BUILT_IN_TITLE);
  });

  it("stays built in when storage is blocked", () => {
    expect(titleAfterInit("blocked")).toBe(BUILT_IN_TITLE);
  });
});

function titleAfterInit(stored: string | null): string {
  const page = {
    localStorage: {
      getItem: (key: string) => {
        if (stored === "blocked")
          throw new DOMException("Access is denied", "SecurityError");
        return key === "mr-install-config" ? stored : null;
      },
    },
    window: { matchMedia: () => ({ matches: false }) },
    document: {
      title: BUILT_IN_TITLE,
      documentElement: { classList: { add: () => {} } },
    },
  };
  runInNewContext(read("public/theme-init.js"), page);
  return page.document.title;
}
