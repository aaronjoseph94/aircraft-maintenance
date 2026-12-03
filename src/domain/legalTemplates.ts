/**
 * Responsibility: The shipped drafts of the privacy notice and terms of use,
 *   their organization fill-in, the fixed error-report section, and what a
 *   customer release waits for in it.
 * Layer: Domain. Pure text and functions shared by the browser and Convex.
 * Dependencies: ./addresses (formatAddress), ./legalTexts, ./organization.
 *
 * The drafts are outlines for the customer's lawyer, not legal wording: every
 * section body is a placeholder, so nothing can be published until a person
 * has written or deleted it. The error-report paragraph is the vendor's, kept
 * word for word as docs/error-reports.md drafts it, because it states a
 * product fact the customer cannot switch off.
 */
import { formatAddress } from "./addresses";
import { parseLegalText, type LegalBlock } from "./legalTexts";
import type { Organization } from "./organization";

/** The placeholders "Fill in organization details" replaces. */
export const ORGANIZATION_PLACEHOLDERS = [
  "[[organization name]]",
  "[[organization address]]",
  "[[contact email]]",
  "[[contact phone]]",
  "[[website]]",
] as const;

const DRAFT_LINE =
  "[[DRAFT: have this text reviewed by your lawyer, then delete this line]]";

const CONTACT_SECTION = `[[organization name]]
[[organization address]]
[[contact email]]
[[contact phone]]
[[website]]`;

/** The privacy notice an install starts from: an outline to be reviewed. */
export const PRIVACY_TEMPLATE = `${DRAFT_LINE}

# Privacy notice

## Who is responsible for your information

[[organization name]]
[[organization address]]

[[For your lawyer: say who is responsible for the personal information this app holds]]

## What this app keeps

[[For your lawyer: describe what the app keeps: accounts (name, email address and sign-in details), certifications, maintenance records, the sign-in log, copies kept on devices so the app works offline, and push notification subscriptions]]

## Why it is kept

[[For your lawyer: say why it is kept, including the maintenance records 14 CFR 91.417 requires the registered owner or operator to keep]]

## Who receives it

[[For your lawyer: name the services that host and run this app: Convex (data storage), Cloudflare (serving the app and storing files) and Resend (email), and any other service the install sends copies to, such as a records copy or a backup store]]

[[your vendor's deploy and backup access]]

## How long it is kept

[[For your lawyer: say how long each kind of information is kept]]

## Your choices

[[For your lawyer: describe the choices and rights people have]]

## Security

[[For your lawyer: describe how the information is protected]]

## Contact

${CONTACT_SECTION}

## Changes to this notice

[[For your lawyer: say how changes to this notice are published]]
`;

/** The terms of use an install starts from: an outline to be reviewed. */
export const TERMS_TEMPLATE = `${DRAFT_LINE}

# Terms of use

## Who may use this app

[[For your lawyer: say who may use this install]]

## The signed entry is the record

[[For your lawyer: say that the maintenance entry a person signs in this app is the maintenance record, as 14 CFR 43.9 describes]]

## Accuracy

[[For your lawyer: say who is responsible for the accuracy of the entries they make and sign]]

## Account security

[[For your lawyer: describe what people must do to keep their account secure]]

## Acceptable use

[[For your lawyer: describe acceptable use]]

## Offline devices

[[For your lawyer: explain that entries made while a device is offline are kept on it and sent once it reconnects]]

## Every change is logged under your name

[[For your lawyer: explain that every change is recorded with the name of the person who made it, and that records are corrected by adding to them, never by editing their history]]

## Contact

${CONTACT_SECTION}

## Changes to these terms

[[For your lawyer: say how changes to these terms are published]]
`;

/** The vendor's facts the error-report paragraph names. */
export interface VendorLegalFacts {
  vendorName: string | null;
  sentryDataRegion: string | null;
  retentionPeriod: string | null;
  /** A lawyer has approved the paragraph's wording. */
  approved: boolean;
}

/**
 * The vendor's facts as settled so far. `approved` mirrors the "Draft for
 * legal review" heading in docs/error-reports.md, and a test keeps them in
 * step.
 */
export const VENDOR_LEGAL_FACTS: VendorLegalFacts = {
  vendorName: null,
  sentryDataRegion: null,
  retentionPeriod: null,
  approved: false,
};

/** The error-report paragraph, with the doc's `<…>` placeholders. */
export const ERROR_REPORTS_TEMPLATE =
  "When <app name> meets an error on your device, it sends an error report to <vendor name>, which supplies and maintains the software for <customer name>, so that <vendor name> can find and fix the fault. A report describes the error, the screen it happened on and the last steps taken in the app before it (such as which button was pressed), and names your browser, operating system and device model. The app is designed to remove your name, email address and user account, anything typed into a form, and the text of records before a report leaves your device. The app sends nothing else to <vendor name>: no record of your visits, no performance data and no recordings of your screen. Reports are stored for <vendor name> by its error-tracking service, Sentry, in <Sentry data region>, and deleted after <retention period>. Your device's IP address reaches Sentry with each report, and Sentry is set not to store it.";

/**
 * Replaces the organization placeholders with the organization's details.
 *
 * @param text - A draft.
 * @param organization - The full organization, contact included.
 * @returns The text with each placeholder the organization has a value for
 *   replaced everywhere; the address is its postal lines on one line. Every
 *   other placeholder stays, so publishing still refuses it.
 */
export function fillOrganizationDetails(
  text: string,
  organization: Organization,
): string {
  const { address } = organization;
  const values: Record<(typeof ORGANIZATION_PLACEHOLDERS)[number], string> = {
    "[[organization name]]": organization.name,
    "[[organization address]]": address ? postalLine(address) : "",
    "[[contact email]]": address?.email ?? "",
    "[[contact phone]]": address?.phone ?? "",
    "[[website]]": organization.website,
  };
  return replaceAll(text, values);
}

/**
 * The error-report section that follows every privacy notice.
 *
 * @param names - The install's name and the customer organization's name.
 * @param facts - The vendor's facts; a null fact stays as its `<…>`
 *   placeholder.
 * @returns An "Error reports" heading and the paragraph; `draft` while the
 *   wording is not approved, so readers see it labelled as such.
 * @throws {Error} "The error-report wording is marked approved but is
 *   missing: <facts>." when `approved` is set while any fact is unsettled
 *   (null, blank or holding a placeholder), so approved wording never shows a
 *   placeholder or a gap unlabelled.
 */
export function errorReportsSection(
  names: { appName: string; customerName: string },
  facts: VendorLegalFacts = VENDOR_LEGAL_FACTS,
): { blocks: LegalBlock[]; draft: boolean } {
  assertSettledIfApproved(facts);
  const paragraph = replaceAll(ERROR_REPORTS_TEMPLATE, {
    "<app name>": names.appName,
    "<customer name>": names.customerName,
    "<vendor name>": facts.vendorName ?? "",
    "<Sentry data region>": facts.sentryDataRegion ?? "",
    "<retention period>": facts.retentionPeriod ?? "",
  });
  return {
    blocks: parseLegalText(`## Error reports\n\n${paragraph}`),
    draft: !facts.approved,
  };
}

/**
 * What a customer release of the app still waits for in the error-report
 * paragraph: every customer's privacy notice shows it, so none ships until a
 * lawyer has approved it and the facts it names are settled.
 *
 * @param facts - The vendor's facts, as `VENDOR_LEGAL_FACTS` holds them.
 * @returns One sentence per problem, the missing approval first, then each
 *   unsettled fact in the paragraph's order; empty only when `approved` is
 *   true and all three facts are set. A blank fact, or one holding a `<…>` or
 *   `[[…]]` placeholder, is unsettled.
 */
export function legalLaunchProblems(facts: VendorLegalFacts): string[] {
  const unapproved = facts.approved
    ? []
    : [
        "A lawyer has not approved the error-report wording in the privacy notice (docs/error-reports.md).",
      ];
  return [
    ...unapproved,
    ...missingFacts(facts).map((fact) => `VENDOR_LEGAL_FACTS has no ${fact}.`),
  ];
}

const FACT_NAMES = {
  vendorName: "vendor name",
  sentryDataRegion: "Sentry data region",
  retentionPeriod: "retention period",
} as const;

function assertSettledIfApproved(facts: VendorLegalFacts) {
  if (!facts.approved) return;
  const missing = missingFacts(facts);
  if (missing.length)
    throw new Error(
      `The error-report wording is marked approved but is missing: ${missing.join(", ")}.`,
    );
}

// The unsettled facts' names, in the paragraph's order.
function missingFacts(facts: VendorLegalFacts): string[] {
  return (Object.keys(FACT_NAMES) as (keyof typeof FACT_NAMES)[])
    .filter((fact) => !isSettled(facts[fact]))
    .map((fact) => FACT_NAMES[fact]);
}

// Blank text, or a placeholder left from the doc (`<…>`) or the drafts
// (`[[…]]`), would print in every customer's privacy notice as if it were
// the fact, so it counts as unsettled.
function isSettled(fact: string | null): boolean {
  const text = fact?.trim() ?? "";
  return text !== "" && !/<[^<>]*>|\[\[[^[\]]*\]\]/.test(text);
}

// A replacement function, so a "$&" or "$'" in a name is kept as typed; an
// empty value leaves its placeholder in place.
function replaceAll(text: string, values: Record<string, string>): string {
  let result = text;
  for (const [placeholder, value] of Object.entries(values))
    if (value) result = result.replaceAll(placeholder, () => value);
  return result;
}

function postalLine(address: NonNullable<Organization["address"]>): string {
  const postal = { ...address, contactName: "", email: "", phone: "" };
  return formatAddress(postal).split("\n").join(", ");
}
