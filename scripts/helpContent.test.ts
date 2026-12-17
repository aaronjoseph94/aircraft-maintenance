/**
 * Responsibility: Fails when src/domain/helpSections.ts no longer matches the
 *   user wiki, and pins how a wiki page becomes plain-text sections.
 * Layer: Test. Reads docs/wiki and the generated module; never writes.
 * Dependencies: vitest, node:fs, node:path, prettier, scripts/helpContent.ts,
 *   src/domain (accountRules, model).
 *
 * @vitest-environment node
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { format, resolveConfig } from "prettier";
import { describe, expect, it } from "vitest";
import {
  NO_NEW_BOARD_GROUPS,
  RETIRED_BOARD_GROUP,
} from "../src/domain/accountRules";
import { RETIRED_BOARD_LABEL, RETIRED_BOARD_MEANS } from "../src/domain/model";
import {
  HELP_MODULE,
  helpModuleSource,
  slug,
  splitSections,
} from "./helpContent";

const REPO_ROOT = path.resolve(__dirname, "..");

it("keeps the generated help module in step with docs/wiki", async () => {
  const target = path.join(REPO_ROOT, HELP_MODULE);
  const options = await resolveConfig(target);
  const expected = await format(helpModuleSource(REPO_ROOT), {
    ...options,
    filepath: target,
  });
  // Run `npm run generate:help` when this fails.
  expect(readFileSync(target, "utf8")).toBe(expected);
});

it("leaves the sidebar out, since it only repeats the page list", () => {
  expect(helpModuleSource(REPO_ROOT)).not.toContain("_Sidebar.md");
});

it("holds no diagram source, which reads as noise in a search result", () => {
  const source = helpModuleSource(REPO_ROOT);
  expect(source).not.toContain("mermaid");
  expect(source).not.toContain("flowchart");
});

// ADR-0026: the shipped guide is safety text about access, so it must not
// describe the retired board view, and the texts it quotes from the app are
// the app's own constants, not retyped copies.
describe("the retired board view in the guide", () => {
  it("is described by no help section", () => {
    expect(helpModuleSource(REPO_ROOT)).not.toMatch(/board view/i);
  });

  it("links no page under its old name", () => {
    expect(helpModuleSource(REPO_ROOT)).not.toContain("Owner-and-Board");
  });

  it.each([
    RETIRED_BOARD_LABEL,
    RETIRED_BOARD_MEANS,
    NO_NEW_BOARD_GROUPS,
    RETIRED_BOARD_GROUP,
  ])("quotes the app's own text %j in Administration", (text) => {
    const page = readFileSync(
      path.join(REPO_ROOT, "docs/wiki/Administration.md"),
      "utf8",
    ).replace(/\s+/g, " ");
    expect(page).toContain(text);
  });
});

describe("splitSections", () => {
  const PAGE = [
    "# Settings",
    "",
    "[User guide](Home.md)",
    "",
    "**Settings** changes how the",
    "app behaves.",
    "",
    "![A screenshot](images/settings.png)",
    "",
    "## Who sees what?",
    "",
    "| Section | Who |",
    "| ------- | --- |",
    "| System  | [Admins](Administrator.md) |",
    "",
    "1. Open **Settings**,",
    "   then **System**.",
    "2. Save.",
    "",
    "### Empty",
  ].join("\n");

  it("splits the intro and each heading into plain-text sections", () => {
    expect(splitSections("Settings.md", PAGE)).toEqual([
      {
        page: "Settings",
        file: "Settings.md",
        heading: "Settings",
        anchor: "settings",
        text: "Settings changes how the app behaves.",
      },
      {
        page: "Settings",
        file: "Settings.md",
        heading: "Who sees what?",
        anchor: "who-sees-what",
        text: [
          "Section · Who",
          "System · Admins",
          "1. Open Settings, then System.",
          "2. Save.",
        ].join("\n"),
      },
    ]);
  });

  it("leaves a mermaid diagram out and keeps the prose around it", () => {
    const page = [
      "# Alerts",
      "",
      "## How an alert travels",
      "",
      "Each alert reaches you like this:",
      "",
      "```mermaid",
      "flowchart TD",
      "  A[Something needs attention] --> B[Alert under the bell]",
      "```",
      "",
      "Open the bell to read it.",
      "",
      "## Only a diagram",
      "",
      "```mermaid",
      "flowchart TD",
      "  A --> B",
      "```",
    ].join("\n");
    const [travels, ...rest] = splitSections("Alerts.md", page);
    expect(travels.text).toBe(
      "Each alert reaches you like this:\nOpen the bell to read it.",
    );
    expect(rest).toEqual([]);
  });

  it("anchors a heading as GitHub does", () => {
    expect(slug("Flight Programs and switching")).toBe(
      "flight-programs-and-switching",
    );
    expect(slug("What's 91.417?")).toBe("whats-91417");
  });
});
