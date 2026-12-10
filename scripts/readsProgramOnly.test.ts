/**
 * Responsibility: Fails when any shipped file under src/ or convex/ decides
 *   read access from a group's own `read` permission instead of calling
 *   `readsProgram`, so a stored board group (ADR-0026) cannot grant access
 *   through a path nobody listed, and when a migration names a board group.
 * Layer: Test. Reads src and convex from disk; never writes a file.
 * Dependencies: vitest, node:fs, node:path.
 *
 * A retired board group grants nothing, and the only thing that knows it is
 * `readsProgram` in src/domain/model.ts. A new site that tests
 * `permissions.includes("read")` would grant a board member what the group
 * must not, and no behaviour test would notice until someone wrote the
 * adversarial row for that exact path. This check reads every shipped file
 * (tests are the only ones skipped: they name the permission to expect it)
 * and fails on any such test outside the allow-list.
 *
 * @vitest-environment node
 */
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const REPO_ROOT = path.resolve(__dirname, "..");
const SCANNED_DIRS = ["src", "convex"];
const SKIPPED_DIRS = new Set(["node_modules", "_generated"]);
const SOURCE_FILE = /\.(?:ts|tsx)$/;
const TEST_FILE = /\.test\.(?:ts|tsx)$/;
const PREDICATE_FILE = "src/domain/model.ts";
// A scan that finds almost nothing would pass for the wrong reason.
const MIN_FILES_SCANNED = 500;
const MIGRATIONS_FILE = "convex/migrations.ts";

// The ways source asks whether a permission list holds "read": a call to
// includes or indexOf, and an equality either way round.
const PERMISSION_TESTS = [
  /\.(?:includes|indexOf)\(\s*["']read["']\s*\)/,
  /[!=]==\s*["']read["']/,
  /["']read["']\s*[!=]==/,
];
// A read result's `state` or `status` is "read" when the row was read: not a
// permission.
const READ_RESULT = String.raw`\.(?:state|status)\s*[!=]==\s*["']read["']`;

/** A line that tests a permission for "read" and is let through, and why. */
interface Allowed {
  file: string;
  text: string;
  reason: string;
}

// Each entry is one line of one file. The test below fails when an entry
// matches nothing, so the list cannot outlive the code it excuses. Anything
// else is a read-access check that must call `readsProgram`.
const ALLOWED: readonly Allowed[] = [
  {
    file: "src/domain/accountRules.ts",
    text: '!input.permissions.includes("read") && input.permissions.length',
    reason:
      "normalizeGroup checks the form's own input (a group that writes must also read); it grants nothing.",
  },
  {
    file: "src/domain/ownerView.ts",
    text: 'p !== "read"',
    reason:
      "validateOwnerGroup refuses an owner group that lists a permission other than read; it grants nothing.",
  },
];

function sourceFiles(dir: string): string[] {
  return readdirSync(path.join(REPO_ROOT, dir), {
    withFileTypes: true,
  }).flatMap((entry) => {
    const relative = `${dir}/${entry.name}`;
    if (entry.isDirectory())
      return SKIPPED_DIRS.has(entry.name) ? [] : sourceFiles(relative);
    return SOURCE_FILE.test(entry.name) && !TEST_FILE.test(entry.name)
      ? [relative]
      : [];
  });
}

function linesOf(file: string): string[] {
  return readFileSync(path.join(REPO_ROOT, file), "utf8").split("\n");
}

function testsPermission(line: string): boolean {
  const withoutResults = line.replace(new RegExp(READ_RESULT, "g"), "");
  return PERMISSION_TESTS.some((pattern) => pattern.test(withoutResults));
}

function permissionTests() {
  const files = SCANNED_DIRS.flatMap(sourceFiles);
  const hits = files.flatMap((file) =>
    linesOf(file)
      .map((text, index) => ({ file, line: index + 1, text: text.trim() }))
      .filter((hit) => testsPermission(hit.text)),
  );
  return { files, hits };
}

const isAllowed = (hit: { file: string; text: string }) =>
  ALLOWED.some((a) => a.file === hit.file && hit.text.includes(a.text));

describe("the only read-access predicate", () => {
  const { files, hits } = permissionTests();

  it("scans the shipped source", () => {
    expect(files.length).toBeGreaterThan(MIN_FILES_SCANNED);
    expect(files).toContain(PREDICATE_FILE);
  });

  it("finds the one test of a group's read permission in readsProgram", () => {
    const own = hits.filter((hit) => hit.file === PREDICATE_FILE);
    expect(own.map((hit) => hit.text)).toEqual([
      'return !g.board && g.permissions.includes("read");',
    ]);
  });

  it("finds no other test of the permission, except the listed input checks", () => {
    const others = hits
      .filter((hit) => hit.file !== PREDICATE_FILE)
      .filter((hit) => !isAllowed(hit))
      .map((hit) => `${hit.file}:${hit.line}: ${hit.text}`);
    expect(others).toEqual([]);
  });

  it.each(ALLOWED)("still needs the allowance for $file ($text)", (entry) => {
    expect(hits.some((hit) => hit.file === entry.file && isAllowed(hit))).toBe(
      true,
    );
    expect(entry.reason).not.toBe("");
  });

  it("knows what it counts: each shape of test is found, a read result is not", () => {
    expect(testsPermission('g.permissions.includes("read")')).toBe(true);
    expect(testsPermission("g.permissions.indexOf('read') >= 0")).toBe(true);
    expect(testsPermission('permissions.some((p) => p !== "read")')).toBe(true);
    expect(testsPermission('if ("read" === permission) return')).toBe(true);
    expect(
      testsPermission('return row.state === "read" ? row.value : null'),
    ).toBe(false);
    expect(testsPermission('{loaded.status === "read" && <Row />}')).toBe(
      false,
    );
    expect(testsPermission('permission === "readonly"')).toBe(false);
  });
});

describe("board rows stay as stored", () => {
  it("names no board group in any migration", () => {
    const named = linesOf(MIGRATIONS_FILE)
      .map((text, index) => ({ line: index + 1, text }))
      .filter((hit) => /board/i.test(hit.text));
    expect(named).toEqual([]);
  });
});
