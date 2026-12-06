/**
 * Responsibility: Turns a Flight Program's address and contact into lines.
 * Layer: Domain. Pure functions; no I/O, no React.
 * Dependencies: src/domain/fleet.ts (Program type).
 *
 * Programs saved before structured addresses keep one free-text address,
 * often with "Contact: … Email: … Phone: …" typed after the street. Shown
 * as stored it ran as one long line, so it is split into its parts here.
 */
import type { Program } from "./fleet";

/** The labels people typed before contact details in a legacy address. */
const LEGACY_LABELS = ["Contact", "Email", "Phone"] as const;

type LegacyLabel = (typeof LEGACY_LABELS)[number];

// The capture group makes split() keep each label next to its value.
const LEGACY_LABEL = new RegExp(
  `\\s*\\b(${LEGACY_LABELS.join("|")}):\\s*`,
  "i",
);

/**
 * The program's postal address as display lines.
 *
 * @param program - The Flight Program.
 * @returns The structured address (organization, street, street 2,
 *   "city, region, postal code", country), or the legacy address split at
 *   line breaks and commas with any typed contact details removed. Empty
 *   when no address is recorded.
 */
export function programPostalLines(program: Program): string[] {
  const a = program.addressDetails;
  if (!a) return legacyPostalLines(program.address);
  return compact([
    a.organization,
    a.street,
    a.street2,
    compact([a.city, a.region, a.postalCode]).join(", "),
    a.country,
  ]);
}

/**
 * The program's contact as display lines: name, email, then phone.
 *
 * @param program - The Flight Program.
 * @returns Each recorded value once, preferring the program's own fields,
 *   then the structured address, then details typed into a legacy address.
 */
export function programContactLines(program: Program): string[] {
  const a = program.addressDetails;
  const typed = legacyContact(program.address);
  return compact([
    program.contactName || a?.contactName || typed.Contact,
    program.email || a?.email || typed.Email,
    a?.phone || typed.Phone,
  ]);
}

function legacyPostalLines(address: string): string[] {
  const postal = address.split(LEGACY_LABEL)[0] ?? "";
  return compact(postal.split(/[\n,]/).map((line) => line.trim()));
}

function legacyContact(address: string): Partial<Record<LegacyLabel, string>> {
  const parts = address.split(LEGACY_LABEL);
  const found: Partial<Record<LegacyLabel, string>> = {};
  for (let i = 1; i < parts.length - 1; i += 2) {
    found[legacyLabel(parts[i] ?? "")] = parts[i + 1]?.trim();
  }
  return found;
}

// The match is case-insensitive, so "EMAIL:" files under "Email".
function legacyLabel(typed: string): LegacyLabel {
  const label = LEGACY_LABELS.find(
    (l) => l.toLowerCase() === typed.toLowerCase(),
  );
  if (!label) throw new Error(`Unexpected address label "${typed}".`);
  return label;
}

function compact(values: (string | undefined)[]): string[] {
  return values.filter((v): v is string => Boolean(v));
}
