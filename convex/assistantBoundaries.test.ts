/**
 * Responsibility: Pins where Ask AI may touch the outside world and its key,
 *   by reading the source: one guarded network call, no logging, the provider
 *   SDK imported by one adapter, the guarded call used only by the two
 *   adapters, and the key opened in one place.
 * Layer: Test. Vitest suite over raw source text; never shipped in the build.
 * Dependencies: vitest; the sources of convex/, src/, tests/, scripts/ and
 *   worker/ read as text.
 *
 * A source scan is a tripwire, not a proof: it fails when someone adds a
 * second way out, so the change is looked at on purpose.
 */
import { describe, expect, it } from "vitest";

const sources = import.meta.glob<string>(
  [
    "./**/*.ts",
    "!./_generated/**",
    "../src/**/*.{ts,tsx}",
    "../tests/**/*.ts",
    "../scripts/**/*.ts",
    "../worker/**/*.ts",
  ],
  { query: "?raw", import: "default" },
);

// Reading every source file as text is slow on a busy machine.
const SCAN_TIMEOUT_MS = 60_000;
const THIS_FILE = "./assistantBoundaries.test.ts";
const isAssistantFile = (path: string) =>
  /^\.\/assistant[A-Za-z]*\.ts$/.test(path);
const isTestFile = (path: string) => path.endsWith(".test.ts");

async function filesMatching(
  pattern: RegExp,
  where: (path: string) => boolean,
): Promise<string[]> {
  const found: string[] = [];
  for (const [path, load] of Object.entries(sources)) {
    if (path === THIS_FILE || !where(path)) continue;
    if (pattern.test(await load())) found.push(path);
  }
  return found.sort();
}

describe("Ask AI's way out", () => {
  it("calls the network from one place: the guarded fetch", async () => {
    expect(await filesMatching(/\bfetch\(/, isAssistantFile)).toEqual([
      "./assistantFetch.ts",
    ]);
  });

  it("calls it exactly once there", async () => {
    const source = await sources["./assistantFetch.ts"]();
    expect(source.match(/\bfetch\(/g)).toHaveLength(1);
  });

  it("lets only the two adapters use the guarded fetch", async () => {
    const importers = await filesMatching(
      /from "\.\/assistantFetch"/,
      (path) => path.startsWith("./") && !isTestFile(path),
    );
    expect(importers).toEqual([
      "./assistantAnthropic.ts",
      "./assistantOpenAi.ts",
    ]);
  });

  it(
    "imports the provider's SDK in one adapter only",
    async () => {
      const importers = await filesMatching(
        /["']@anthropic-ai\/sdk[/"']/,
        () => true,
      );
      expect(importers).toEqual(["./assistantAnthropic.ts"]);
    },
    SCAN_TIMEOUT_MS,
  );

  it("reads no environment variable in an Ask AI module", async () => {
    const envUsers = await filesMatching(
      /process\.env/,
      (path) => isAssistantFile(path) && !isTestFile(path),
    );
    expect(envUsers).toEqual([]);
  });
});

describe("Ask AI's logs", () => {
  it("writes nothing to the console in any Ask AI file", async () => {
    // Built from parts so this file does not contain what it looks for.
    const logging = new RegExp(`\\b${"con"}${"sole"}\\.`);
    expect(await filesMatching(logging, isAssistantFile)).toEqual([]);
  });
});

describe("Ask AI's key", () => {
  it("is opened in the ask action alone", async () => {
    const openers = await filesMatching(
      /openSecret\(/,
      (path) => path.startsWith("./") && !isTestFile(path),
    );
    const askers = await filesMatching(
      /ASSISTANT_SECRET/,
      (path) => path.startsWith("./") && !isTestFile(path),
    );
    expect(openers.filter((path) => askers.includes(path))).toEqual([
      "./assistant.ts",
    ]);
  });
});
