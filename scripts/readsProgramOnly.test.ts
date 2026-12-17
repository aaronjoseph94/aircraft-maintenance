/**
 * Responsibility: Fails when any shipped file decides read access from a
 *   group's own `read` permission instead of calling `readsProgram`, or reads
 *   a group's access flags in a file nobody reviewed, so a stored board group
 *   (ADR-0026) cannot grant access through a path nobody listed, and when a
 *   migration names a board group.
 * Layer: Test. Reads src, convex, scripts and worker from disk; never writes
 *   a file in the repository.
 * Dependencies: vitest, node:fs, node:os, node:path.
 *
 * A retired board group grants nothing, and the only thing that knows it is
 * `readsProgram` in src/domain/model.ts. A new site that tests
 * `permissions.includes("read")` would grant a board member what the group
 * must not, and no behaviour test would notice until someone wrote the
 * adversarial row for that exact path. This check reads every shipped file
 * (tests are the only ones skipped: they name the permission to expect it)
 * and fails on any such test outside the allow-list.
 *
 * It is a tripwire, not a proof. It finds a test of the string "read" in
 * every spelling that reached review: includes, indexOf and Set.has, == and
 * ===, a constant bound to "read", a template literal, and a call or
 * comparison wrapped over lines. A grant that never says "read" (a bare
 * `programAdmin` or `owner` test, a membership lookup) cannot be seen as such;
 * the second check pins which files read a group's flags at all, so a new
 * reader has to be looked at and listed with its reason. What those files do
 * with a flag is owned by the behaviour suites (the oracle tests of
 * ADR-0026), not by this scan.
 *
 * @vitest-environment node
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const REPO_ROOT = path.resolve(__dirname, "..");
// scripts and worker hold group fixtures and reports; a helper there could
// grant as easily as one under src.
const SCANNED_DIRS = ["src", "convex", "scripts", "worker"];
const SKIPPED_DIRS = new Set(["node_modules", "_generated", "dist"]);
const SOURCE_FILE = /\.(?:ts|tsx|mts|cts|js|mjs|cjs)$/;
const TEST_FILE = /\.test\.(?:ts|tsx|mts|cts|js|mjs|cjs)$/;
const PREDICATE_FILE = "src/domain/model.ts";
// A scan that finds almost nothing would pass for the wrong reason.
const MIN_FILES_SCANNED = 500;
const MIGRATIONS_FILE = "convex/migrations.ts";

// Any quote, template literals included.
const READ = "[\"'`]read[\"'`]";
const CALLS = "(?:includes|indexOf|lastIndexOf|has)";
// A type assertion after the operand is still the same test.
const CAST = "(?:\\s+(?:as|satisfies)\\s+[\\w.<>]+)?";
// Reading a file's own constant is a test too, so the names bound to "read"
// are collected from every file first.
const READ_BINDING = new RegExp(
  `(?:const|let|var)\\s+(\\w+)(?:\\s*:[^=;]+)?\\s*=\\s*${READ}${CAST}\\s*[;\\n,]`,
  "g",
);
// An object key that holds "read" (`{ view: "read" } as const`).
const READ_KEY = new RegExp(`\\b(\\w+)\\s*:\\s*${READ}${CAST}\\s*[,}\\n]`, "g");
// A read result's `state` or `status` is "read" when the row was read: not a
// permission.
const READ_RESULT = new RegExp(
  `\\.(?:state|status)\\s*[!=]==?\\s*${READ}|${READ}\\s*[!=]==?\\s*\\w+\\.(?:state|status)\\b`,
  "g",
);

/** What the scan found in one place. */
interface Hit {
  file: string;
  line: number;
  text: string;
}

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

/** A file that reads a group's `programAdmin`, `owner` or `board` flag. */
interface FlagReader {
  file: string;
  reason: string;
}

// Every non-test file that reads a group's access flags. A flag read can
// grant (an administrator group reaches every aircraft), so a new reader must
// be looked at: is it behind `readsProgram`, or does it only describe,
// validate or label a group? The test fails for a file not listed here and
// for an entry whose file no longer reads a flag.
const FLAG_READERS: readonly FlagReader[] = [
  {
    file: "convex/access.ts",
    reason: "Copies the stored flags into a Group; decides nothing.",
  },
  {
    file: "scripts/backup/exportSnapshot.ts",
    reason: "Decodes the export's group rows, board flag included.",
  },
  {
    file: "scripts/backup/recordsWorkbook.ts",
    reason: "Reports access; writes a retired group as no access.",
  },
  {
    file: "src/components/AdminPeople.tsx",
    reason: "Chip wording for a person's groups; a retired group is labelled.",
  },
  {
    file: "src/components/AdminGroupCards.tsx",
    reason: "Card wording; checks board before owner and administrator.",
  },
  {
    file: "src/components/PermissionGroupForm.tsx",
    reason: "The form's own draft of a group; saveGroup guards the result.",
  },
  {
    file: "src/components/ProgramUsers.tsx",
    reason: "Labels a person's groups; a retired group stands alone.",
  },
  {
    file: "src/components/UserProfile.tsx",
    reason: "Labels the groups on the user access form.",
  },
  {
    file: "src/domain/accountRules.ts",
    reason: "Group input rules and the Observers lookup (behind readsProgram).",
  },
  {
    file: "src/domain/adminOverview.ts",
    reason: "Counts who reaches an aircraft among groups readsProgram kept.",
  },
  {
    file: "src/domain/alerts.ts",
    reason: "Who is emailed; each test sits in a chain with readsProgram.",
  },
  {
    file: "src/domain/groupAccessReview.ts",
    reason: "Leaves a retired group out of the review: it reaches no aircraft.",
  },
  {
    file: "src/domain/groupAircraft.ts",
    reason: "The aircraft choice of a group in a form; grants nothing.",
  },
  {
    file: "src/domain/groupExtract.ts",
    reason: "The spreadsheet extract writes a retired group as no access.",
  },
  {
    file: "src/domain/model.ts",
    reason: "readsProgram itself, and can() after it.",
  },
  {
    file: "src/domain/navigation.ts",
    reason: "The menu role, derived from groups behind readsProgram.",
  },
  {
    file: "src/domain/ownerView.ts",
    reason: "Owner groups taken from reducedViewGroups, behind readsProgram.",
  },
  {
    file: "src/domain/programs.ts",
    reason:
      "groupCoversAircraft, programPermission and the scoping, each behind readsProgram.",
  },
  {
    file: "src/domain/usersByGroup.ts",
    reason: "Chart label: a retired group is named as granting no access.",
  },
  {
    file: "src/domain/trackingAccess.ts",
    reason: "Tracking visibility; readsProgram comes first in the chain.",
  },
];

const FLAGS = "programAdmin|owner|board";
const QUOTED_FLAG = `["'\`](?:${FLAGS})["'\`]`;
// How a group's flag is read: `g.owner`, `g["owner"]`, and a destructuring
// that is typed as a group, assigned from a name ending in group or from a
// `.group` path, the lone parameter of an arrow, the parameter of a function
// expression, or the head of a `for ... of`; also `Reflect.get`,
// `"owner" in g`, `hasOwn`, and a comparison with the flag's name. Other
// `owner` bindings, such as a file link's, are not a group's flag.
const FLAG_READ = new RegExp(
  [
    `\\.(?:${FLAGS})\\b`,
    `\\[\\s*${QUOTED_FLAG}\\s*\\]`,
    `\\{[^{}]*\\b(?:${FLAGS})\\b[^{}]*\\}\\s*(?::\\s*(?:Pick<|Partial<)?\\w*Group\\b|=\\s*\\w*[gG]roup\\w*\\b|=\\s*g\\b)`,
    `\\(\\s*\\{[^{}]*\\b(?:${FLAGS})\\b[^{}]*\\}\\s*\\)\\s*=>`,
    `\\{[^{}]*\\b(?:${FLAGS})\\b[^{}]*\\}\\s+of\\b`,
    `function\\s*\\w*\\s*\\(\\s*\\{[^{}]*\\b(?:${FLAGS})\\b[^{}]*\\}`,
    `\\{[^{}]*\\b(?:${FLAGS})\\b[^{}]*\\}\\s*=\\s*[\\w.?]*\\.[gG]roup\\b`,
    `Reflect\\.get\\([^)]*${QUOTED_FLAG}`,
    `${QUOTED_FLAG}\\s+in\\b`,
    `hasOwn(?:Property)?\\([^)]*${QUOTED_FLAG}`,
    `[!=]==?\\s*${QUOTED_FLAG}|${QUOTED_FLAG}\\s*[!=]==?`,
  ].join("|"),
);
// A constant that holds a flag's name, then used as `g[NAME]`.
const FLAG_BINDING = new RegExp(
  `(?:const|let|var)\\s+(\\w+)(?:\\s*:[^=;]+)?\\s*=\\s*${QUOTED_FLAG}`,
  "g",
);

/** Whether a file's text reads a group's access flag in a spelling we know. */
function readsFlag(text: string): boolean {
  const clean = withoutBlockComments(text);
  if (FLAG_READ.test(clean)) return true;
  return [...clean.matchAll(FLAG_BINDING)].some((m) =>
    new RegExp(`\\[\\s*${m[1]}\\s*\\]`).test(clean),
  );
}

// A comment between the pieces of a test, or a string built by joining two
// literals ("re" + "ad"), must not hide it.
function withoutBlockComments(text: string): string {
  return foldLiterals(text).replace(/\/\*[\s\S]*?\*\//g, (m) =>
    m.replace(/[^\n]/g, " "),
  );
}

function foldLiterals(text: string): string {
  const joined = /(["'`])([^"'`\n]*)\1\s*\+\s*(["'`])([^"'`\n]*)\3/;
  let folded = text;
  for (let next = folded.replace(joined, '"$2$4"'); next !== folded;) {
    folded = next;
    next = folded.replace(joined, '"$2$4"');
  }
  return folded;
}

function sourceFiles(root: string, dir: string): string[] {
  const full = path.join(root, dir);
  if (!existsSync(full)) return [];
  return readdirSync(full, { withFileTypes: true }).flatMap((entry) => {
    const relative = `${dir}/${entry.name}`;
    if (entry.isDirectory())
      return SKIPPED_DIRS.has(entry.name) ? [] : sourceFiles(root, relative);
    return SOURCE_FILE.test(entry.name) && !TEST_FILE.test(entry.name)
      ? [relative]
      : [];
  });
}

function lineOf(text: string, index: number): number {
  return text.slice(0, index).split("\n").length;
}

/** Names, or object keys, that hold the string "read" in any scanned file. */
function readNames(sources: readonly string[], binding: RegExp): string[] {
  const names = new Set<string>();
  for (const source of sources)
    for (const m of source.matchAll(binding)) names.add(m[1]);
  return [...names];
}

function permissionPatterns(
  names: readonly string[],
  keys: readonly string[],
): RegExp[] {
  const operand = `(?:${[
    READ,
    "permissionSchema\\.(?:enum|Enum)\\.read",
    "permissionSchema\\.options\\[\\s*0\\s*\\]",
    ...names.map((n) => `\\b${n}\\b`),
    ...keys.map((k) => `\\b\\w+\\.${k}\\b`),
  ].join("|")})${CAST}`;
  return [
    new RegExp(
      `\\.${CALLS}\\(\\s*\\(*\\s*${operand}\\s*\\)*${CAST}\\s*[,)]`,
      "g",
    ),
    new RegExp(`[!=]==?\\s*${operand}`, "g"),
    new RegExp(`${operand}\\s*[!=]==?`, "g"),
    new RegExp(`\\bcase\\s+${operand}\\s*:`, "g"),
    new RegExp(`Object\\.is\\([^;]*?${operand}\\s*[,)]`, "g"),
    new RegExp(
      `\\[\\s*${operand}\\s*(?:,[^\\]]*)?\\]\\s*\\.(?:includes|indexOf|some|every)\\(`,
      "g",
    ),
  ];
}

/**
 * The tests of a permission for "read" in one file's text, one per line.
 *
 * @param text - The file's source.
 * @param names - Names bound to "read" anywhere in the scan.
 * @param keys - Object keys that hold "read" anywhere in the scan.
 */
function testsOf(
  text: string,
  names: readonly string[] = [],
  keys: readonly string[] = [],
): number[] {
  const clean = withoutBlockComments(text).replace(READ_RESULT, (m) =>
    m.replace(/[^\n]/g, " "),
  );
  const lines = new Set<number>();
  for (const pattern of permissionPatterns(names, keys))
    for (const m of clean.matchAll(pattern))
      lines.add(lineOf(clean, m.index ?? 0));
  return [...lines].sort((a, b) => a - b);
}

function scanPermissions(root: string) {
  const files = SCANNED_DIRS.flatMap((dir) => sourceFiles(root, dir));
  const sources = files.map((f) => readFileSync(path.join(root, f), "utf8"));
  const names = readNames(sources, READ_BINDING);
  // `state: "read"` and `status: "read"` name a read result, not a permission.
  const keys = readNames(sources, READ_KEY).filter(
    (k) => k !== "state" && k !== "status",
  );
  const hits: Hit[] = files.flatMap((file, i) => {
    const lines = sources[i].split("\n");
    return testsOf(sources[i], names, keys).map((line) => ({
      file,
      line,
      text: lines[line - 1].trim(),
    }));
  });
  return { files, hits, names };
}

function scanFlagReaders(root: string): string[] {
  return SCANNED_DIRS.flatMap((dir) => sourceFiles(root, dir)).filter((file) =>
    readsFlag(readFileSync(path.join(root, file), "utf8")),
  );
}

const isAllowed = (hit: { file: string; text: string }) =>
  ALLOWED.some((a) => a.file === hit.file && hit.text.includes(a.text));

const notOwn = (hit: Hit) => hit.file !== PREDICATE_FILE;

function linesOf(file: string): string[] {
  return readFileSync(path.join(REPO_ROOT, file), "utf8").split("\n");
}

describe("the only read-access predicate", () => {
  const { files, hits } = scanPermissions(REPO_ROOT);

  it("scans the shipped source", () => {
    expect(files.length).toBeGreaterThan(MIN_FILES_SCANNED);
    expect(files).toContain(PREDICATE_FILE);
    for (const dir of SCANNED_DIRS)
      expect(
        files.some((f) => f.startsWith(`${dir}/`)),
        dir,
      ).toBe(true);
  });

  it("finds the one test of a group's read permission in readsProgram", () => {
    const own = hits.filter((hit) => hit.file === PREDICATE_FILE);
    expect(own.map((hit) => hit.text)).toEqual([
      'return !g.board && g.permissions.includes("read");',
    ]);
  });

  it("finds no other test of the permission, except the listed input checks", () => {
    const others = hits
      .filter(notOwn)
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
});

describe("what the scan counts as a test of the permission", () => {
  const found = (text: string, names: string[] = [], keys: string[] = []) =>
    testsOf(text, names, keys).length > 0;

  it.each([
    ['g.permissions.includes("read")', "includes"],
    ["g.permissions.indexOf('read') >= 0", "indexOf"],
    ['new Set(g.permissions).has("read")', "Set.has"],
    ['permissions.some((p) => p !== "read")', "!=="],
    ['if ("read" === permission) return', "literal first"],
    ['permissions.some((p) => p == "read")', "loose =="],
    ['permissions.some((p) => p != "read")', "loose !="],
    ["permissions.includes(`read`)", "template literal"],
    ['permissions.includes(\n  "read",\n)', "call over two lines"],
    ['permissions.some((p) =>\n  p ===\n    "read")', "comparison over lines"],
    ['switch (p) {\n case "read":\n return 1 }', "case"],
    ['["read", "flight"].includes(p)', "array literal"],
    ['g.permissions.includes("read" as Permission)', "as"],
    ["g.permissions.includes(permissionSchema.enum.read)", "schema enum"],
    ["g.permissions.includes(permissionSchema.Enum.read)", "schema Enum"],
    ["g.permissions.includes(permissionSchema.options[0])", "schema options"],
    ['g.permissions.includes(("read"))', "extra parentheses"],
    ['g.permissions.includes("read" /* view */)', "comment inside"],
    ['g.permissions.includes(("re" + "ad") as Permission)', "concatenation"],
    ['g.permissions.some((p) => Object.is(p, "read"))', "Object.is"],
    ['g.permissions.lastIndexOf("read") >= 0', "lastIndexOf"],
  ])("finds %s (%s)", (text) => {
    expect(found(text)).toBe(true);
  });

  it("finds a test through a constant bound to read", () => {
    expect(found("permissions.includes(READ)", ["READ"])).toBe(true);
    expect(found("p === READ_PERMISSION", ["READ_PERMISSION"])).toBe(true);
    expect(found("permissions.includes(READ)")).toBe(false);
    expect(
      found("permissions.includes(VIEW)", ["VIEW"]),
      "satisfies binding",
    ).toBe(true);
    expect(found("permissions.includes(P.view)", [], ["view"])).toBe(true);
    expect(
      [...'const V = "read" satisfies Permission;'.matchAll(READ_BINDING)].map(
        (m) => m[1],
      ),
    ).toEqual(["V"]);
    expect(
      [...'const P = { view: "read" } as const;'.matchAll(READ_KEY)].map(
        (m) => m[1],
      ),
    ).toEqual(["view"]);
    expect(
      [...'export const READ: Permission = "read";'.matchAll(READ_BINDING)].map(
        (m) => m[1],
      ),
    ).toEqual(["READ"]);
  });

  it.each([
    'return row.state === "read" ? row.value : null',
    '{loaded.status === "read" && <Row />}',
    "if (read.state === `read`) return",
    'permission === "readonly"',
    'const label = "read";',
  ])("does not count %s", (text) => {
    expect(found(text)).toBe(false);
  });
});

describe("a throwaway file that tests the permission", () => {
  const root = mkdtempSync(path.join(tmpdir(), "reads-program-only-"));
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  function plant(file: string, body: string): Hit[] {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), body);
    return scanPermissions(root).hits.filter((hit) => hit.file === file);
  }

  it.each(["src", "convex", "scripts", "worker"])(
    "is found under %s/",
    (dir) => {
      const hits = plant(`${dir}/offender.ts`, 'p.includes("read");\n');
      expect(hits.map((hit) => hit.line)).toEqual([1]);
    },
  );

  it("is found when the test names a constant defined in another file", () => {
    plant("src/constants.ts", 'export const READ_ACCESS = "read";\n');
    const hits = plant("convex/other.ts", "p.has(READ_ACCESS);\n");
    expect(hits).toHaveLength(1);
  });

  it("is found in a .mjs helper and a two-line call", () => {
    const hits = plant(
      "scripts/helper.mjs",
      "const ok = permissions.includes(\n  `read`,\n);\n",
    );
    expect(hits.map((hit) => hit.line)).toEqual([1]);
  });
});

describe("files that read a group's access flags", () => {
  const readers = scanFlagReaders(REPO_ROOT);

  it("are exactly the listed ones", () => {
    const listed = FLAG_READERS.map((r) => r.file);
    expect(readers.filter((f) => !listed.includes(f))).toEqual([]);
    expect(listed.filter((f) => !readers.includes(f))).toEqual([]);
  });

  it.each(FLAG_READERS)("has a reason for $file", (entry) => {
    expect(entry.reason.trim()).not.toBe("");
  });

  it.each([
    [
      "destructured parameter",
      "const f = ({ programAdmin }: Group) => programAdmin;",
    ],
    ["destructured assignment", "const { owner } = g;"],
    ["bracket access", 'const x = g["owner"] === true;'],
    [
      "untyped destructured callback",
      "groups.some(({ programAdmin }) => programAdmin);",
    ],
    ["named flag", 'const FLAG = "programAdmin"; const x = g[FLAG];'],
    ["Reflect.get", 'const x = Reflect.get(g, "owner");'],
    ["in operator", 'const x = "owner" in g;'],
    ["name compared", 'Object.entries(g).some(([k]) => k === "programAdmin");'],
    ["hasOwn", 'Object.hasOwn(g, "board");'],
    [
      "for-of destructuring",
      "for (const { owner } of groups) if (owner) hit();",
    ],
    [
      "function expression parameter",
      "groups.some(function ({ programAdmin }) { return programAdmin; });",
    ],
    ["destructuring from a .group path", "const { programAdmin } = row.group;"],
  ])("sees a %s", (_name, body) => {
    expect(readsFlag(body)).toBe(true);
  });

  it("does not take a file link's own owner for a group flag", () => {
    expect(readsFlag("({ scoped, owner }: Reader, id: string) => 1")).toBe(
      false,
    );
  });

  it("finds a new reader under scripts or worker", () => {
    const root = mkdtempSync(path.join(tmpdir(), "flag-readers-"));
    try {
      for (const file of ["scripts/x.mjs", "worker/y.ts"]) {
        mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
        writeFileSync(path.join(root, file), "if (g.programAdmin) grant();\n");
      }
      expect(scanFlagReaders(root).sort()).toEqual([
        "scripts/x.mjs",
        "worker/y.ts",
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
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
