/**
 * Responsibility: Pins the motion scale the stylesheets share: one ease-out
 *   curve for enters and one ease-in curve for exits, the duration steps, an
 *   exit keyframe that ends where its enter began, and the reduced-motion
 *   rule that stops every animation.
 * Layer: Test. Vitest suite; reads the stylesheets, never writes.
 * Dependencies: src/styles/tokens.css, node:fs, node:path.
 *
 * usePresence (src/components/presence.ts) keeps an overlay mounted until its
 * exit animation ends, so a token or keyframe that moves changes how long a
 * closing dialog stays on screen.
 */
// @vitest-environment node
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const REPO_ROOT = join(import.meta.dirname, "../..");
const tokens = readFileSync(join(REPO_ROOT, "src/styles/tokens.css"), "utf8");

const MOTION_TOKENS: [name: string, value: string][] = [
  ["ease", "cubic-bezier(0.22, 0.61, 0.36, 1)"],
  ["ease-exit", "cubic-bezier(0.4, 0, 1, 1)"],
  ["dur-snap", "0.08s"],
  ["dur-fast", "0.15s"],
  ["dur", "0.18s"],
  ["dur-slow", "0.24s"],
  ["dur-sheet", "0.28s"],
  ["dur-exit-fast", "0.14s"],
  ["dur-exit", "0.2s"],
  ["dur-theme", "0.2s"],
  ["dur-bar", "0.4s"],
];
// Each exit keyframe plays the enter it is named for, backwards.
const ENTER_AND_EXIT = ["fade", "pop", "sheet", "drop"];
const STYLE_DIRS = ["src/styles", "src/components"];
// An exit names its keyframe `*-out`, runs for an exit length and eases in.
const EXIT_ANIMATION =
  /^[a-z-]+-out var\(--dur-exit(?:-fast)?\) var\(--ease-exit\) both$/;
// The phone's Ask AI sheet sits at 31, the highest of the bars.
const HIGHEST_BAR_Z_INDEX = 31;

describe("the motion scale", () => {
  it.each(MOTION_TOKENS)("sets --%s to %s", (name, value) => {
    expect(rootToken(name)).toBe(value);
  });

  it("runs an exit faster than the enter it reverses", () => {
    expect(seconds("dur-exit")).toBeLessThan(seconds("dur-slow"));
    expect(seconds("dur-exit")).toBeLessThan(seconds("dur-sheet"));
    expect(seconds("dur-exit-fast")).toBeLessThan(seconds("dur"));
  });

  it("steps up from small things to full-screen sheets", () => {
    const steps = ["dur-snap", "dur-fast", "dur", "dur-slow", "dur-sheet"];
    const lengths = steps.map(seconds);
    expect(lengths).toEqual([...lengths].sort((a, b) => a - b));
  });
});

describe("the exit keyframes", () => {
  it.each(ENTER_AND_EXIT)("%s-out ends where its enter began", (name) => {
    expect(keyframe(`${name}-out`).to).toBe(keyframe(name).from);
  });

  it.each(ENTER_AND_EXIT)("%s-out has no starting frame", (name) => {
    expect(keyframe(`${name}-out`).from).toBeUndefined();
  });
});

describe("a closing overlay", () => {
  const closing = closingRules();

  it("plays an exit keyframe on the exit curve, never an enter", () => {
    const animations = closing.flatMap((rule) => declared(rule, "animation"));
    expect(animations.length).toBeGreaterThan(0);
    expect(animations.filter((a) => !EXIT_ANIMATION.test(a))).toEqual([]);
  });

  it("has an exit for the dialog, the menus and the All sections sheet", () => {
    expect(closing.map((rule) => rule.selector)).toEqual(
      expect.arrayContaining([
        "dialog.ds-dialog.closing::before",
        ".ds-dialog.closing .ds-dialog-panel",
        ".menu-scrim.closing",
        ":is(.menu-panel, .account-panel).closing",
        ".more-sheet.closing .ds-dialog-panel",
      ]),
    );
  });

  it("leaves a closing dialog out of the way of the page behind it", () => {
    const [dialog] = closing.filter(
      (rule) => rule.selector === "dialog.ds-dialog.closing",
    );
    expect(dialog, "no dialog.ds-dialog.closing rule").toBeDefined();
    expect(declared(dialog, "pointer-events")).toEqual(["none"]);
    expect(declared(dialog, "display")).toEqual(["grid"]);
    const [zIndex] = declared(dialog, "z-index");
    expect(Number(zIndex)).toBeGreaterThan(HIGHEST_BAR_Z_INDEX);
  });
});

it("stops every animation under prefers-reduced-motion", () => {
  const block = tokens.match(
    /@media \(prefers-reduced-motion: reduce\) \{([\s\S]*?)\n\}/,
  );
  expect(block?.[1]).toMatch(/animation:\s*none !important/);
});

/** The value of `--name` in the first `:root` block of tokens.css. */
function rootToken(name: string): string {
  const body = tokens.match(/:root \{([^}]*)\}/)?.[1] ?? "";
  const value = body.match(new RegExp(`--${name}:\\s*([^;]+);`))?.[1];
  if (!value) throw new Error(`tokens.css does not define --${name}.`);
  return value.trim();
}

function seconds(name: string): number {
  return Number.parseFloat(rootToken(name));
}

/** A keyframe's `from` and `to` declarations, whitespace collapsed. */
function keyframe(name: string): { from?: string; to?: string } {
  const body = tokens.match(
    new RegExp(`@keyframes ${name} \\{([\\s\\S]*?\\n\\})\\n`),
  )?.[1];
  if (!body) throw new Error(`tokens.css has no @keyframes ${name}.`);
  const frame = (label: string) =>
    body
      .match(new RegExp(`${label} \\{([^}]*)\\}`))?.[1]
      .replace(/\s+/g, " ")
      .trim();
  return { from: frame("from"), to: frame("to") };
}

type Rule = { selector: string; body: string };

/** Every rule, in any stylesheet, whose selector names `.closing`. */
function closingRules(): Rule[] {
  return STYLE_DIRS.flatMap(stylesheetsIn)
    .flatMap(rulesOf)
    .filter((rule) => /\.closing(?![\w-])/.test(rule.selector));
}

function stylesheetsIn(dir: string): string[] {
  return readdirSync(join(REPO_ROOT, dir), {
    recursive: true,
    encoding: "utf8",
  })
    .filter((file) => file.endsWith(".css"))
    .map((file) => readFileSync(join(REPO_ROOT, dir, file), "utf8"));
}

// Only rules that hold declarations: an at-rule's own block has no `{` in it.
function rulesOf(sheet: string): Rule[] {
  const bare = sheet.replace(/\/\*[\s\S]*?\*\//g, "");
  return [...bare.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
    selector: m[1].replace(/\s+/g, " ").trim(),
    body: m[2],
  }));
}

/** The values a rule gives `property`, whitespace collapsed. */
function declared(rule: Rule, property: string): string[] {
  const own = new RegExp(`(?:^|[;\\s])${property}:\\s*([^;]+)`, "g");
  return [...rule.body.matchAll(own)].map((m) =>
    m[1].replace(/\s+/g, " ").trim(),
  );
}
