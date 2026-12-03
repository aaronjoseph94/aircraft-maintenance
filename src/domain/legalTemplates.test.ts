/**
 * Responsibility: Pins the shipped legal drafts: both open with the lawyer
 *   placeholder and hold only placeholders under their headings, the
 *   organization fill-in, and the error-report section kept word for word,
 *   and marked draft, as docs/error-reports.md has it, never approved with a
 *   vendor fact missing, and what a customer release still waits for.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: node:fs, src/domain/legalTemplates.ts, ./legalTexts,
 *   ./organization, docs/error-reports.md.
 */
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import {
  ERROR_REPORTS_TEMPLATE,
  errorReportsSection,
  fillOrganizationDetails,
  legalLaunchProblems,
  ORGANIZATION_PLACEHOLDERS,
  PRIVACY_TEMPLATE,
  TERMS_TEMPLATE,
  VENDOR_LEGAL_FACTS,
} from "./legalTemplates";
import { unfilledPlaceholders } from "./legalTexts";
import { organizationSchema } from "./organization";

const DRAFT_LINE =
  "[[DRAFT: have this text reviewed by your lawyer, then delete this line]]";
const WORDING_SECTION = "## Privacy notice wording";
const NAMES = { appName: "Skyline Records", customerName: "Skyline Aviation" };

function docSection(heading: string): string[] {
  const doc = readFileSync("docs/error-reports.md", "utf8").split("\n");
  const start = doc.indexOf(heading) + 1;
  const end = doc.findIndex((line, i) => i > start && line.startsWith("## "));
  return doc.slice(start, end);
}

function quotedParagraphUnder(heading: string): string {
  const quote = docSection(heading).find((line) => line.startsWith("> "));
  return quote!
    .slice("> ".length)
    .replace("**Error reports.** ", "")
    .replaceAll("`", "");
}

function headingUnder(heading: string): string {
  return docSection(heading).find((line) => line.startsWith("### "))!;
}

it("ships both templates with placeholders, so neither can be published untouched", () => {
  for (const template of [PRIVACY_TEMPLATE, TERMS_TEMPLATE]) {
    expect(unfilledPlaceholders(template)[0]).toBe(DRAFT_LINE);
    // A nested placeholder would hide its outer one from the finder.
    const opened = template.split("[[").length - 1;
    expect(template.match(/\[\[[^[\]]+\]\]/g)).toHaveLength(opened);
  }
});

// Nothing the product ships may reach a published text unreviewed: every
// line under a heading must be something a person replaces or deletes.
it("makes every template section body a placeholder, with no wording of its own", () => {
  for (const template of [PRIVACY_TEMPLATE, TERMS_TEMPLATE]) {
    const body = template
      .split("\n")
      .filter((line) => line.trim() && !/^#{1,2} /.test(line));
    expect(body.length).toBeGreaterThan(0);
    for (const line of body) expect(line).toMatch(/^\[\[[^[\]]+\]\]$/);
  }
});

it("asks the lawyer about the records the registered owner or operator keeps", () => {
  expect(PRIVACY_TEMPLATE).toContain(
    "14 CFR 91.417 requires the registered owner or operator to keep",
  );
});

it("cites the regulations and never an ADR or a repository path", () => {
  expect(PRIVACY_TEMPLATE).toContain("14 CFR 91.417");
  expect(TERMS_TEMPLATE).toContain("14 CFR 43.9");
  for (const template of [PRIVACY_TEMPLATE, TERMS_TEMPLATE])
    expect(template).not.toMatch(/ADR|docs\/|src\/|\.md\b/);
});

it("puts every organization placeholder in both templates", () => {
  for (const template of [PRIVACY_TEMPLATE, TERMS_TEMPLATE])
    for (const placeholder of ORGANIZATION_PLACEHOLDERS)
      expect(template).toContain(placeholder);
});

it("fills the organization's name, address and contact, and leaves every other placeholder", () => {
  const organization = organizationSchema.parse({
    name: "Skyline $& Aviation",
    website: "https://skyline.example",
    address: {
      street: "1 Hangar Way",
      city: "Wichita",
      region: "KS",
      postalCode: "67202",
      country: "US",
      contactName: "Pat Doe",
      email: "pat@skyline.example",
      phone: "316 555 0100",
    },
  });
  const text = [...ORGANIZATION_PLACEHOLDERS, "[[For your lawyer: x]]"].join(
    "\n",
  );
  expect(fillOrganizationDetails(text, organization)).toBe(
    [
      "Skyline $& Aviation",
      "1 Hangar Way, Wichita, KS, 67202, US",
      "pat@skyline.example",
      "316 555 0100",
      "https://skyline.example",
      "[[For your lawyer: x]]",
    ].join("\n"),
  );
  const filled = fillOrganizationDetails(PRIVACY_TEMPLATE, organization);
  expect(unfilledPlaceholders(filled)).not.toContain("[[organization name]]");
  expect(unfilledPlaceholders(filled)[0]).toBe(DRAFT_LINE);
});

it("leaves a placeholder the organization has no value for", () => {
  const nameOnly = organizationSchema.parse({ name: "Skyline Aviation" });
  expect(
    fillOrganizationDetails(ORGANIZATION_PLACEHOLDERS.join(" "), nameOnly),
  ).toBe(
    "Skyline Aviation [[organization address]] [[contact email]] [[contact phone]] [[website]]",
  );
});

it("keeps the error-report paragraph word for word as docs/error-reports.md drafts it", () => {
  expect(ERROR_REPORTS_TEMPLATE).toBe(quotedParagraphUnder(WORDING_SECTION));
});

it("marks the error-report section draft exactly while the doc's heading says it awaits legal review", () => {
  expect(VENDOR_LEGAL_FACTS.approved).toBe(
    !/Draft for legal review/.test(headingUnder(WORDING_SECTION)),
  );
  expect(errorReportsSection(NAMES).draft).toBe(!VENDOR_LEGAL_FACTS.approved);
});

it("fills <app name> and <customer name> from the install's name and the vendor's facts from VENDOR_LEGAL_FACTS", () => {
  const facts = {
    vendorName: "Vendor $' Co",
    sentryDataRegion: "the US",
    retentionPeriod: "90 days",
    approved: true,
  };
  const section = errorReportsSection(NAMES, facts);
  expect(section.draft).toBe(false);
  expect(section.blocks[0]).toEqual({
    type: "heading",
    level: 2,
    text: "Error reports",
  });
  const paragraph = JSON.stringify(section.blocks[1]);
  expect(paragraph).toContain("When Skyline Records meets an error");
  expect(paragraph).toContain(
    "software for Skyline Aviation, so that Vendor $' Co",
  );
  expect(paragraph).toContain("in the US, and deleted after 90 days.");
  expect(paragraph).not.toMatch(/<[a-z ]+>/i);
});

it("refuses approved wording while any vendor fact is unsettled, naming each", () => {
  const facts = {
    vendorName: null,
    sentryDataRegion: "the US",
    retentionPeriod: null,
    approved: true,
  };
  expect(() => errorReportsSection(NAMES, facts)).toThrow(
    new Error(
      "The error-report wording is marked approved but is missing: vendor name, retention period.",
    ),
  );
  expect(() =>
    errorReportsSection(NAMES, { ...facts, approved: false }),
  ).not.toThrow();
});

it("leaves a vendor fact not yet settled as its placeholder", () => {
  const shipped = JSON.stringify(errorReportsSection(NAMES).blocks);
  expect(VENDOR_LEGAL_FACTS).toEqual({
    vendorName: null,
    sentryDataRegion: null,
    retentionPeriod: null,
    approved: false,
  });
  for (const placeholder of [
    "<vendor name>",
    "<Sentry data region>",
    "<retention period>",
  ])
    expect(shipped).toContain(placeholder);
  expect(shipped).not.toContain("<app name>");
});

const SETTLED = {
  vendorName: "Vendor Co",
  sentryDataRegion: "the US",
  retentionPeriod: "90 days",
  approved: true,
};
const NOT_APPROVED =
  "A lawyer has not approved the error-report wording in the privacy notice (docs/error-reports.md).";

it("names each fact still missing and the missing approval, and nothing once all are settled", () => {
  expect(
    legalLaunchProblems({ ...SETTLED, vendorName: null, approved: false }),
  ).toEqual([NOT_APPROVED, "VENDOR_LEGAL_FACTS has no vendor name."]);
  expect(legalLaunchProblems(SETTLED)).toEqual([]);
});

it("names every unsettled fact, in the doc's order, even once approved", () => {
  expect(
    legalLaunchProblems({
      vendorName: null,
      sentryDataRegion: null,
      retentionPeriod: null,
      approved: true,
    }),
  ).toEqual([
    "VENDOR_LEGAL_FACTS has no vendor name.",
    "VENDOR_LEGAL_FACTS has no Sentry data region.",
    "VENDOR_LEGAL_FACTS has no retention period.",
  ]);
});

it("holds back a customer release of the shipped facts", () => {
  expect(legalLaunchProblems(VENDOR_LEGAL_FACTS)).toContain(NOT_APPROVED);
});

const APPROVED_BUT_MISSING_VENDOR =
  "The error-report wording is marked approved but is missing: vendor name.";
// Built from escapes: the source guard refuses raw bidi characters.
const INVISIBLE_FACTS = [
  ["zero-width space", "\u200B"],
  ["joiners", "\u200C\u200D"],
  ["word joiner", "\u2060"],
  ["byte order mark", "\uFEFF"],
  ["bidi controls", "\u202E\u2066\u200F"],
  ["no-break space", "\u00A0"],
  ["en quad to hair space", "\u2000\u2005\u200A"],
  ["ideographic space", "\u3000"],
  ["a mix with ordinary spaces", " \u200B\u00A0\t\u3000 "],
];

it.each([
  ["an empty fact", ""],
  ["a whitespace-only fact", " \t "],
  ...INVISIBLE_FACTS,
])("counts %s as missing, even once approved", (_case, vendorName) => {
  const facts = { ...SETTLED, vendorName };
  expect(legalLaunchProblems(facts)).toEqual([
    "VENDOR_LEGAL_FACTS has no vendor name.",
  ]);
  expect(() => errorReportsSection(NAMES, facts)).toThrow(
    APPROVED_BUT_MISSING_VENDOR,
  );
});

// Any <…> fails closed, even one a real fact might hold; the message says
// why, and names the field, never its value.
it.each([
  ["the paragraph's own placeholder", "<vendor name>", "<…>", "a template"],
  ["a placeholder padded with spaces", "  <vendor name> ", "<…>", "a template"],
  [
    "a fact still holding a placeholder",
    "Vendor <legal form>",
    "<…>",
    "a template",
  ],
  [
    "an address in angle brackets",
    "Acme <legal@acme.example>",
    "<…>",
    "a template",
  ],
  [
    "a lawyer placeholder from the drafts",
    "[[vendor name]]",
    "[[…]]",
    "a draft",
  ],
])(
  "refuses %s, saying why without its value",
  (_case, vendorName, marks, source) => {
    const facts = { ...SETTLED, vendorName };
    const problems = legalLaunchProblems(facts);
    expect(problems).toEqual([
      `VENDOR_LEGAL_FACTS's vendor name contains ${marks}, which reads as ${source} placeholder.`,
    ]);
    expect(problems[0]).not.toContain(vendorName.trim());
    expect(() => errorReportsSection(NAMES, facts)).toThrow(
      APPROVED_BUT_MISSING_VENDOR,
    );
  },
);
