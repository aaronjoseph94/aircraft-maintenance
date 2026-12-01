/**
 * Responsibility: Keeps public/theme-init.js, which cannot import, reading the
 *   same storage keys the app writes.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/design.tsx and LargeText.tsx (read as text),
 *   public/theme-init.js.
 *
 * A key renamed on one side only would flash the wrong theme or text size on
 * every reload, and no other test would notice.
 */
// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(path, "utf8");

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
});
