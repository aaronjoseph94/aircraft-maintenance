/**
 * Responsibility: Pins what the customer's install guide may link to, ask
 *   for and name, and that its last steps follow the app.
 * Layer: Test. Reads docs/guide/install-guide.md and the setup-code page;
 *   never writes a file.
 * Dependencies: vitest, node:crypto, node:fs, node:path,
 *   src/domain/gettingStarted.ts.
 *
 * Customers read the guide outside the repository, before they have an
 * install, so it links only to provider pages and its own headings, and it
 * never asks them to send a secret.
 *
 * @vitest-environment node
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  gettingStartedItems,
  type GettingStartedFacts,
} from "../src/domain/gettingStarted";

const DOCS = path.resolve(import.meta.dirname, "../docs");
const GUIDE = readFileSync(path.join(DOCS, "guide/install-guide.md"), "utf8");
const SETUP_CODE_PAGE = readFileSync(
  path.join(DOCS, "guide/setup-code.html"),
  "utf8",
);

// Every fact not known yet: the labels do not depend on the facts.
const UNKNOWN_FACTS: GettingStartedFacts = {
  organization: undefined,
  recordsDefaults: undefined,
  email: undefined,
  legal: undefined,
  programCount: undefined,
  peopleAssigned: undefined,
  latestOffsiteCopy: undefined,
  firstAircraft: undefined,
  hidden: false,
  version: 0,
};

describe("the install guide", () => {
  it("links only to provider pages and its own headings, never to repository files", () => {
    const targets = linkTargets(GUIDE);
    expect(targets.length).toBeGreaterThan(0);
    for (const target of targets)
      expect(target).toMatch(/^(https:\/\/(?!github\.com)|mailto:|#)/);
  });

  it("never asks the customer to send their Resend key, setup code or password", () => {
    const rows = handOverRows(GUIDE);
    expect(rows.length).toBeGreaterThan(0);
    expect(
      rows.filter((row) => /resend|setup code|password/i.test(row)),
    ).toEqual([]);
  });

  it("uses example addresses and placeholders only", () => {
    const hosts = hostsIn(GUIDE);
    expect(hosts).toContain("records.example.com");
    for (const host of hosts)
      expect(host).toMatch(
        /(^|\.)example\.com$|\.convex\.cloud$|^(dashboard\.convex\.dev|dash\.cloudflare\.com|resend\.com)$/,
      );
  });

  it("explains each getting-started item in step 11, in the list's order", () => {
    expect(step11Items(GUIDE)).toEqual(
      gettingStartedItems(UNKNOWN_FACTS, 0).map((item) => item.label),
    );
  });

  it("publishes the setup-code page's current SHA-256", () => {
    const hash = createHash("sha256")
      .update(SETUP_CODE_PAGE, "utf8")
      .digest("hex");
    expect(sectionOf(GUIDE, "6. Make your setup code")).toContain(hash);
  });
});

// Inline link targets, `[text](target)`, outside code.
function linkTargets(markdown: string): string[] {
  return [...withoutCode(markdown).matchAll(/\]\(([^)\s]+)/g)].map(
    (match) => match[1] ?? "",
  );
}

// The body rows of step 7's hand-over table, header and rule left out.
function handOverRows(markdown: string): string[] {
  const rows = sectionOf(markdown, "7. Hand over to your vendor")
    .split("\n")
    .filter((line) => line.startsWith("|"));
  return rows.slice(2);
}

// Every domain named anywhere, in an address, an email or plain text, code
// included. Placeholders such as `<name>` count as part of the name.
function hostsIn(markdown: string): string[] {
  return [
    ...markdown.matchAll(
      /(?<![\w.<>-])(?:[a-z0-9<>-]+\.)+(?:com|net|org|io|dev|cloud|app|co|aero)\b/gi,
    ),
  ].map((match) => match[0].toLowerCase());
}

// The bold lead of each paragraph in step 11, its closing period left out.
function step11Items(markdown: string): string[] {
  return [
    ...sectionOf(markdown, "11. Getting started").matchAll(
      /^\*\*(.+?)\.\*\*/gm,
    ),
  ].map((match) => match[1] ?? "");
}

// The text under a level-2 heading, up to the next one.
function sectionOf(markdown: string, heading: string): string {
  const start = markdown.indexOf(`\n## ${heading}\n`);
  if (start < 0) throw new Error(`The guide has no heading "${heading}".`);
  const end = markdown.indexOf("\n## ", start + 1);
  return markdown.slice(start, end < 0 ? undefined : end);
}

function withoutCode(markdown: string): string {
  return markdown.replace(/```[\s\S]*?```/g, "").replace(/`[^`\n]*`/g, "");
}
