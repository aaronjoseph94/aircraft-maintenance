/**
 * Responsibility: Keeps public/theme-init.js, which cannot import, reading the
 *   same storage keys the app writes, titling the page from the stored
 *   install config only when the schema would accept its name, and setting
 *   the accent the app last painted, else the stored config's, and
 *   colouring the browser bar with the band once the stylesheets apply.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/design.tsx, LargeText.tsx,
 *   installBranding.ts and src/data/installConfig.ts (read as text),
 *   src/domain/installConfig.ts (APP_NAME_MAX, ACCENT_ID_PATTERN),
 *   public/theme-init.js (run in a node:vm context).
 *
 * A key renamed on one side only would flash the wrong theme or text size on
 * every reload, and no other test would notice.
 */
// @vitest-environment node
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { ACCENT_ID_PATTERN, APP_NAME_MAX } from "../domain/installConfig";

const read = (path: string) => readFileSync(path, "utf8");
const BUILT_IN_TITLE = "Built-in title";
// U+1F6E9, two UTF-16 units: the schema counts it as one character.
const SMALL_AIRPLANE = "\u{1F6E9}";
// The theme-color metas in index.html.
const SKY = "#1f5fcf";
const SKY_DARK = "#123a96";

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

  it("reads the accent key the app saves", () => {
    const key = declaredKey(
      read("src/components/installBranding.ts"),
      "ACCENT_KEY",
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

describe("the accent before the app loads", () => {
  it("checks ids with the schema's pattern", () => {
    expect(read("public/theme-init.js")).toContain(
      `/${ACCENT_ID_PATTERN.source}/`,
    );
  });

  it.each([
    ["the accent the app last painted", "plum", '{"accent":"navy"}', "plum"],
    [
      "the stored config's accent with none painted yet",
      null,
      '{"accent":"navy"}',
      "navy",
    ],
    // No CSS block matches an id this release lacks, so cobalt shows.
    ["a well-formed id this release lacks", "teal", null, "teal"],
    [
      "a painted id off the pattern, then the config's",
      "Plum!",
      '{"accent":"slate"}',
      "slate",
    ],
  ])("is %s", (_, painted, config, accent) => {
    expect(
      pageAfterInit({ "mr-accent": painted, "mr-install-config": config })
        .accent,
    ).toBe(accent);
  });

  it.each([
    ["nothing stored", {}],
    ["a corrupt config", { "mr-install-config": "{" }],
    ["an accent that is not text", { "mr-install-config": '{"accent":7}' }],
    ["an id over 32 characters", { "mr-accent": "a".repeat(33) }],
    ["blocked storage", "blocked"],
  ] as const)("is left unset with %s", (_, stored) => {
    expect(pageAfterInit(stored).accent).toBeUndefined();
  });
});

describe("the browser bar before the app loads", () => {
  it("takes the band colour of the theme and accent at the first frame", () => {
    expect(pageAfterInit({}, " #a21caf").browserBar).toEqual([
      "#a21caf",
      "#a21caf",
    ]);
  });

  it("keeps index.html's colours before the stylesheets apply", () => {
    expect(pageAfterInit({}, "").browserBar).toEqual([SKY, SKY_DARK]);
  });
});

function titleAfterInit(stored: string | null): string {
  return pageAfterInit(
    stored === "blocked" ? stored : { "mr-install-config": stored },
  ).title;
}

// Runs the script over fake storage holding these keys, then its first
// frame, with the stylesheets giving the page this --browser-bar.
function pageAfterInit(
  stored: Readonly<Record<string, string | null>> | "blocked",
  browserBar = "",
): { title: string; accent?: string; browserBar: string[] } {
  const attributes: Record<string, string> = {};
  const metas = [SKY, SKY_DARK].map((content) => ({
    content,
    setAttribute(_: string, value: string) {
      this.content = value;
    },
  }));
  const frames: (() => void)[] = [];
  const page = {
    requestAnimationFrame: (frame: () => void) => frames.push(frame),
    getComputedStyle: () => ({
      getPropertyValue: (name: string) =>
        name === "--browser-bar" ? browserBar : "",
    }),
    localStorage: {
      getItem: (key: string) => {
        if (stored === "blocked")
          throw new DOMException("Access is denied", "SecurityError");
        return stored[key] ?? null;
      },
    },
    window: { matchMedia: () => ({ matches: false }) },
    document: {
      title: BUILT_IN_TITLE,
      querySelectorAll: (selector: string) =>
        selector === 'meta[name="theme-color"]' ? metas : [],
      documentElement: {
        classList: { add: () => {} },
        setAttribute: (name: string, value: string) => {
          attributes[name] = value;
        },
      },
    },
  };
  runInNewContext(read("public/theme-init.js"), page);
  frames.forEach((frame) => frame());
  return {
    title: page.document.title,
    accent: attributes["data-accent"],
    browserBar: metas.map((meta) => meta.content),
  };
}
