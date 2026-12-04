/**
 * Responsibility: The organization an install serves: its stored record, the
 *   identity every role reads, its reader and how it prints, the done rule
 *   and the change list of a save.
 * Layer: Domain. Pure zod schemas and functions; no I/O, no React.
 * Dependencies: zod, ./addresses, ./fleet (websiteSchema),
 *   ./hiddenCharacters, ./installConfig,
 *   ./installProfile (type), ./organizationNames, ./settingVersions.
 *
 * The address carries a contact person's name, email and phone. Only system
 * administrators read those; owner and board views read the identity.
 */
import { z } from "zod";
import { addressSchema, type Address } from "./addresses";
import { websiteSchema } from "./fleet";
import { hasHiddenCharacter } from "./hiddenCharacters";
import { installNameSchema, isPrintableText } from "./installConfig";
import type { ProfileHolder } from "./installProfile";
import { SHORT_NAME_MAX } from "./organizationNames";
import { readPayload, type SettingVersion } from "./settingVersions";

/** The longest short name; see ./organizationNames. */
export { SHORT_NAME_MAX };

/** The longest operator certificate number, in characters after trimming. */
export const CERTIFICATE_NUMBER_MAX = 40;

const PRINTABLE_RULE = "Use no control characters or line breaks.";
const HIDDEN_RULE =
  "Remove the hidden characters, such as reading-direction marks.";

const ORGANIZATION_FIELDS = [
  "name",
  "shortName",
  "address",
  "website",
  "certificateNumber",
] as const;

/**
 * The organization as Settings saves and stores it. Blank optional text
 * reads as absent; the website is normalized as a Flight Program's is.
 *
 * @throws {z.ZodError} From `parse()`: "Use no control characters or line
 *   breaks." for a name, short name or certificate number with one, "Enter a
 *   valid website address.", the address's own messages, or zod's length
 *   messages.
 */
export const organizationSchema = z.object({
  name: installNameSchema,
  shortName: optionalLine(SHORT_NAME_MAX),
  address: addressSchema.optional(),
  website: websiteSchema.default(""),
  certificateNumber: optionalLine(CERTIFICATE_NUMBER_MAX),
});

/**
 * The organization as a save sends it: {@link organizationSchema}, with the
 * names refusing hidden characters, which would make the shell of every page
 * read differently from what is stored. Stored rows keep the tolerant rule,
 * so a name saved before this still reads.
 *
 * @throws {z.ZodError} From `parse()`: as {@link organizationSchema}, and
 *   "Remove the hidden characters, such as reading-direction marks."
 */
export const organizationInputSchema = organizationSchema.extend({
  name: installNameSchema.refine(isShownAsStored, HIDDEN_RULE),
  shortName: lineOf(SHORT_NAME_MAX)
    .refine(isShownAsStored, HIDDEN_RULE)
    .transform(blankAsAbsent)
    .optional(),
});

/** A parsed {@link organizationSchema} organization, contact included. */
export type Organization = z.infer<typeof organizationSchema>;

/** An address's postal lines, without its contact person. */
export type PostalAddress = Pick<
  Address,
  | "addressName"
  | "organization"
  | "street"
  | "street2"
  | "city"
  | "region"
  | "postalCode"
  | "country"
>;

/** What every role may read of the organization: no contact person. */
export type OrganizationIdentity = Omit<Organization, "address"> & {
  address?: PostalAddress;
};

/**
 * The administrators' read of the organization: the newest full value, and
 * what a save must name to replace it.
 */
export interface OrganizationRecord {
  /** The newest value, contact included; null when never saved or damaged. */
  organization: Organization | null;
  /** The version a save names; 0 when never saved. */
  version: number;
  /** When the newest version was saved; absent when never saved. */
  savedAt?: number;
  /** Who saved it, by name; absent when never saved or not a known person. */
  savedBy?: string;
  /** The newest version is stored but cannot be read; a save replaces it. */
  damaged: boolean;
}

/**
 * The part of the organization every role reads, owner and board views
 * included.
 *
 * @param organization - The full organization, or null when never saved.
 * @returns The name, short name, website, certificate number and postal
 *   lines; never the contact name, email or phone. Null for null.
 */
export function organizationIdentity(
  organization: Organization | null,
): OrganizationIdentity | null {
  if (!organization) return null;
  const { address, ...identity } = organization;
  return address ? { ...identity, address: postalLines(address) } : identity;
}

/**
 * The organization's identity as the device's cached profile holds it, for
 * screens and exports in every view.
 *
 * @param s - A snapshot or anything else that carries the cached profile.
 * @returns The identity; null when none was saved, the copy lacks the field
 *   (cached by an older release) or no longer fits the rules.
 */
export function organizationOf(s: ProfileHolder): OrganizationIdentity | null {
  const cached = organizationSchema.safeParse(s.installProfile?.organization);
  return cached.success ? organizationIdentity(cached.data) : null;
}

/** What an export or page prints to name the organization. */
export interface ExportIdentity {
  name: string;
  certificateNumber?: string;
}

/**
 * The organization named in one line, as every view reads it.
 *
 * @param identity - The name and, when the organization holds one, its
 *   operator certificate number.
 * @returns "Skyline, certificate number SKY123", or "Skyline" without one.
 */
export function organizationLine(identity: ExportIdentity): string {
  const { name, certificateNumber } = identity;
  return certificateNumber
    ? `${name}, certificate number ${certificateNumber}`
    : name;
}

/**
 * Who an export names: the saved organization, else the install's own name.
 *
 * @param s - A snapshot or anything else that carries the cached profile.
 * @param configName - The install config's `appName`, named until an
 *   organization is saved and has reached this device.
 * @returns The organization's name and, when saved, its certificate number;
 *   otherwise `configName` alone.
 */
export function exportIdentity(
  s: ProfileHolder,
  configName: string,
): ExportIdentity {
  const organization = organizationOf(s);
  if (!organization) return { name: configName };
  const { name, certificateNumber } = organization;
  return certificateNumber ? { name, certificateNumber } : { name };
}

/**
 * The organization's postal address as printed lines, for pages and exports
 * every view reads.
 *
 * @param identity - The organization's identity.
 * @returns The company line (left out when it repeats the organization's
 *   name, ignoring case and spaces), street, second street line, "city,
 *   region, postal code" and country, skipping blank ones; none without an
 *   address. Never a contact name, email or phone.
 */
export function organizationAddressLines(
  identity: OrganizationIdentity,
): string[] {
  const address = identity.address;
  if (!address) return [];
  const company = sameName(address.organization, identity.name)
    ? ""
    : address.organization;
  const place = [address.city, address.region, address.postalCode]
    .filter(Boolean)
    .join(", ");
  return [company, address.street, address.street2, place, address.country]
    .map((line) => line.trim())
    .filter(Boolean);
}

/**
 * Whether the organization is set up: it has a name and a way to reach it.
 *
 * @param organization - The full organization; the identity has no contact.
 * @returns True with a name and an email or a phone on the address.
 */
export function organizationDone(
  organization: Organization | null | undefined,
): boolean {
  const address = organization?.address;
  return Boolean(organization?.name && (address?.email || address?.phone));
}

/**
 * The change-log row's before and after for a save.
 *
 * @param before - The stored organization, or null for a first save.
 * @param after - The organization being saved.
 * @returns Only the fields whose values differ, each side as it was; null
 *   when nothing changed, so the save writes nothing.
 */
export function organizationChange(
  before: Organization | null,
  after: Organization,
): { before: Partial<Organization>; after: Partial<Organization> } | null {
  // Both sides come from organizationSchema, so their keys are in the same
  // order and JSON text compares their values.
  const changed = ORGANIZATION_FIELDS.filter(
    (field) => JSON.stringify(before?.[field]) !== JSON.stringify(after[field]),
  );
  if (changed.length === 0) return null;
  const side = (o: Organization | null): Partial<Organization> =>
    Object.fromEntries(
      changed.filter((f) => o?.[f] !== undefined).map((f) => [f, o?.[f]]),
    );
  return { before: side(before), after: side(after) };
}

/**
 * Reads a stored organization version for the administrators' form.
 *
 * @param row - The newest stored version, or nothing when never saved.
 * @param names - Display names by user id, for who saved it.
 * @returns The record; a damaged row reads as no organization, with its
 *   version, so a save against that version replaces it. Never throws.
 */
export function organizationRecordOf(
  row: SettingVersion | null | undefined,
  names: Readonly<Record<string, string>>,
): OrganizationRecord {
  if (!row) return { organization: null, version: 0, damaged: false };
  const read = readPayload("organization", row, organizationSchema);
  const record: OrganizationRecord = {
    organization: read.state === "read" ? read.value : null,
    version: row.version,
    savedAt: row.savedAt,
    damaged: read.state === "damaged",
  };
  const savedBy = names[row.savedBy];
  return savedBy === undefined ? record : { ...record, savedBy };
}

// Copies each postal line by name, so an address field added later stays
// private until it is chosen here on purpose.
function postalLines(address: Address): PostalAddress {
  return {
    addressName: address.addressName,
    organization: address.organization,
    street: address.street,
    street2: address.street2,
    city: address.city,
    region: address.region,
    postalCode: address.postalCode,
    country: address.country,
  };
}

function isShownAsStored(text: string): boolean {
  return !hasHiddenCharacter(text);
}

function sameName(a: string, b: string) {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

function optionalLine(max: number) {
  return lineOf(max).transform(blankAsAbsent).optional();
}

function lineOf(max: number) {
  return z.string().trim().max(max).refine(isPrintableText, PRINTABLE_RULE);
}

function blankAsAbsent(text: string): string | undefined {
  return text || undefined;
}
