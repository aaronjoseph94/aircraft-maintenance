/**
 * Responsibility: Pins the release build's stamp (where the release id comes
 *   from, and which ids it refuses) and the move of its source maps out of
 *   the published folder.
 * Layer: Test. Calls scripts/releaseBuild.ts on temporary folders.
 * Dependencies: vitest, node:fs, node:os, node:path, scripts/releaseBuild.ts.
 *
 * @vitest-environment node
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { moveSourceMaps, releaseIdFrom } from "./releaseBuild";

const SHA = "0123456789abcdef0123456789abcdef01234567";
const RELEASE_ID_RULE =
  '1 to 64 letters, digits, ".", "_" or "-", starting with a letter or digit, and not "latest"';

describe("releaseIdFrom", () => {
  it("prefers RELEASE_ID, then GITHUB_SHA, then development", () => {
    expect(releaseIdFrom({ RELEASE_ID: "v1.2.0", GITHUB_SHA: SHA })).toBe(
      "v1.2.0",
    );
    expect(releaseIdFrom({ GITHUB_SHA: SHA })).toBe(SHA);
    expect(releaseIdFrom({})).toBe("development");
  });

  it("treats an empty variable as unset", () => {
    expect(releaseIdFrom({ RELEASE_ID: "", GITHUB_SHA: SHA })).toBe(SHA);
    expect(releaseIdFrom({ RELEASE_ID: "", GITHUB_SHA: "" })).toBe(
      "development",
    );
  });

  it("accepts up to 64 of the allowed characters", () => {
    const longest = `${"a".repeat(60)}._-9`;
    expect(releaseIdFrom({ RELEASE_ID: longest })).toBe(longest);
  });

  it("accepts capitals, and the reserved name inside a longer id", () => {
    expect(releaseIdFrom({ RELEASE_ID: "V1.2.0-RC.1" })).toBe("V1.2.0-RC.1");
    expect(releaseIdFrom({ RELEASE_ID: "latest-build" })).toBe("latest-build");
  });

  it.each([
    ["an id with a space", "v1 beta"],
    ["an id with markup", '"><script>'],
    ["an id with a slash", "release/1"],
    ["an id of 65 characters", "a".repeat(65)],
    ["a lone dot", "."],
    ["two dots", ".."],
    ["a leading hyphen, which reads as a flag", "-rc"],
    ["Sentry's reserved name", "latest"],
    ["the reserved name in any case", "Latest"],
  ])("refuses %s, naming the variable", (_case, id) => {
    expect(() => releaseIdFrom({ RELEASE_ID: id })).toThrow(
      `RELEASE_ID is not a release id: use ${RELEASE_ID_RULE}.`,
    );
    expect(() => releaseIdFrom({ GITHUB_SHA: id })).toThrow(
      `GITHUB_SHA is not a release id: use ${RELEASE_ID_RULE}.`,
    );
  });
});

describe("moveSourceMaps", () => {
  let root: string;
  let outDir: string;

  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), "release-build-"));
    outDir = path.join(root, "dist");
    write(outDir, "a.js", "code a");
    write(outDir, "a.js.map", "map a");
    write(outDir, "assets/b.js", "code b");
    write(outDir, "assets/b.js.map", "map b");
  });

  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it("moves every map to the same path beside the folder, keeping the code", () => {
    write(outDir, "z.css.map", "map z");
    expect(moveSourceMaps(outDir)).toEqual([
      "a.js.map",
      "assets/b.js.map",
      "z.css.map",
    ]);
    const maps = `${outDir}-sourcemaps`;
    expect(readFileSync(path.join(maps, "a.js.map"), "utf8")).toBe("map a");
    expect(readFileSync(path.join(maps, "assets/b.js.map"), "utf8")).toBe(
      "map b",
    );
    expect(existsSync(path.join(outDir, "a.js.map"))).toBe(false);
    expect(existsSync(path.join(outDir, "assets/b.js.map"))).toBe(false);
    expect(readFileSync(path.join(outDir, "a.js"), "utf8")).toBe("code a");
    expect(readFileSync(path.join(outDir, "assets/b.js"), "utf8")).toBe(
      "code b",
    );
  });

  it("moves nothing on a second run and keeps the maps already moved", () => {
    moveSourceMaps(outDir);
    expect(moveSourceMaps(outDir)).toEqual([]);
    expect(existsSync(path.join(`${outDir}-sourcemaps`, "a.js.map"))).toBe(
      true,
    );
  });

  it("replaces a map an earlier build left under the same name", () => {
    write(`${outDir}-sourcemaps`, "a.js.map", "stale map a");
    moveSourceMaps(outDir);
    expect(
      readFileSync(path.join(`${outDir}-sourcemaps`, "a.js.map"), "utf8"),
    ).toBe("map a");
  });
});

function write(dir: string, file: string, text: string): void {
  mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  writeFileSync(path.join(dir, file), text);
}
