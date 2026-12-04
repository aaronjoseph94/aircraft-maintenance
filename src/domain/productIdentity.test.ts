/**
 * Responsibility: Pins the product name, the words exports use in its place,
 *   which modules may name the product, and what counts as naming it, so
 *   each is a deliberate change.
 * Layer: Test. Reads src, convex, worker, scripts and vite.config.ts from
 *   disk; never writes.
 * Dependencies: vitest, node:fs, node:path, src/domain/productIdentity.ts.
 *
 * Each customer runs its own install under its own name, so the product's
 * name belongs only in last-resort defaults and the records-copy line.
 *
 * @vitest-environment node
 */
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { PRODUCT_NAME, THIS_SYSTEM } from "./productIdentity";

const REPO_ROOT = path.resolve(__dirname, "../..");
const SCANNED_ROOTS = ["src", "convex", "worker", "scripts"];
// Root files that run in the build, which the folders above do not cover.
const SCANNED_ROOT_FILES = ["vite.config.ts"];
const SOURCE_FILE = /\.(?:[cm]?js|tsx?)$/;
const TEST_FILE = /\.test\.tsx?$/;
const GENERATED_DIR = "convex/_generated/";

// The only non-test modules that may name the product, each with its reason.
// A module that stops naming it leaves this list in the same commit.
const MAY_NAME_THE_PRODUCT: Record<string, string> = {
  "src/domain/productIdentity.ts": "defines the name",
  "src/domain/installConfig.ts":
    "the config's appName when an install sets none",
  "worker/brandingSource.ts":
    "the Worker's name when its APP_NAME variable is missing or unreadable",
  "scripts/devInstallConfig.ts":
    "the local development manifest, which belongs to no customer",
  "src/components/installBranding.ts":
    "the shell's and sign-in card's name before the install config loads or when it cannot be read, or when a name is all hidden characters",
  "src/domain/recordsPackage.ts":
    "the records-copy line names the system that made the copy",
  "vite.config.ts":
    "index.html's title and description before the install's branding applies",
  "scripts/backup/recordsWorkbook.ts":
    "'What this file is' names the system, and the title falls back to it without an organization",
};

describe("PRODUCT_NAME", () => {
  it("is the placeholder name until the owner chooses one", () => {
    expect(PRODUCT_NAME).toBe("Maintenance Records");
  });

  it("is named only by the modules listed with a reason", () => {
    expect(modulesNamingTheProduct()).toEqual(
      Object.keys(MAY_NAME_THE_PRODUCT).sort(),
    );
  });
});

describe("the product-name guard", () => {
  it.each([
    'export * from "./productIdentity";',
    'export * as identity from "../domain/productIdentity";',
    "export  *  as  identity  from './productIdentity'",
    "const name = identity.PRODUCT_NAME;",
  ])("counts %s as naming the product", (source) => {
    expect(namesTheProduct(source)).toBe(true);
  });

  it("does not count a module that imports other names from it", () => {
    expect(
      namesTheProduct('import { THIS_SYSTEM } from "./productIdentity";'),
    ).toBe(false);
  });
});

describe("THIS_SYSTEM", () => {
  it("names the records system without the product's name", () => {
    expect(THIS_SYSTEM).toBe("this records system");
  });
});

// Matching the identifier, not just the import line, also catches a namespace
// import (`identity.PRODUCT_NAME`) and a named re-export; a star re-export,
// plain or as a namespace, hands the name on without spelling it, so it
// counts too.
function modulesNamingTheProduct(): string[] {
  return SCANNED_ROOTS.flatMap((root) =>
    readdirSync(path.join(REPO_ROOT, root), {
      recursive: true,
      encoding: "utf8",
    }).map((file) => `${root}/${file.split(path.sep).join("/")}`),
  )
    .concat(SCANNED_ROOT_FILES)
    .filter((file) => SOURCE_FILE.test(file) && !TEST_FILE.test(file))
    .filter((file) => !file.startsWith(GENERATED_DIR))
    .filter((file) =>
      namesTheProduct(readFileSync(path.join(REPO_ROOT, file), "utf8")),
    )
    .sort();
}

function namesTheProduct(source: string): boolean {
  return (
    /\bPRODUCT_NAME\b/.test(source) ||
    /export\s*\*\s*(?:as\s+\w+\s+)?from\s*["'][^"']*productIdentity["']/.test(
      source,
    )
  );
}
