/**
 * Responsibility: The rules for an install's own Resend key and sender: the
 *   input, the sender line, Resend's refusals in fixed words, and which
 *   mailer sends.
 * Layer: Domain. Pure zod schema and functions; no I/O, no React.
 * Dependencies: zod.
 *
 * The key never appears in a message here: a refusal names what to fix, not
 * what was entered, so it is safe to show, store and log.
 */
import { z } from "zod";

/** Test emails each system administrator may send per hour. */
export const EMAIL_TESTS_PER_HOUR = 5;
/** Test emails the whole install may send per day (UTC). */
export const EMAIL_TESTS_PER_DAY = 20;

const KEY_MIN = 20;
const KEY_MAX = 128;
const KEY_REFUSAL = "Enter a Resend API key. It starts with re_.";
// RFC 5321's limit on a forward path, the most a mail server must accept.
const ADDRESS_MAX = 254;
const ADDRESS_REFUSAL = "Enter the sender's email address.";
// Resend's shared test domain only delivers to the account owner, so alerts
// sent from it would never reach the install's people.
const RESEND_TEST_DOMAIN = "@resend.dev";

/**
 * A new key and sender address from Settings. `version` is the stored
 * settings' version, so a stale form is refused.
 */
export const emailSettingsInput = z.object({
  apiKey: z
    .string()
    .min(KEY_MIN, KEY_REFUSAL)
    .max(KEY_MAX, KEY_REFUSAL)
    .regex(/^re_[A-Za-z0-9_-]+$/, KEY_REFUSAL),
  fromAddress: z
    .email(ADDRESS_REFUSAL)
    .max(ADDRESS_MAX, ADDRESS_REFUSAL)
    .refine((address) => !address.toLowerCase().endsWith(RESEND_TEST_DOMAIN), {
      message: "Use an address at your own verified domain.",
    }),
  version: z.number().int().nonnegative(),
});

/** What {@link emailSettingsInput} accepts. */
export type EmailSettingsInput = z.infer<typeof emailSettingsInput>;

/**
 * The From line for alert email: the name quoted before the address.
 *
 * @param name - The organization's name, or null before it has one.
 * @param address - The sender address.
 * @returns `"Name" <address>` with CR, LF, `"`, `\`, `<` and `>` removed
 *   from the name, so it cannot end the quotes or add a header; the bare
 *   address when no name, or nothing of it, is left.
 */
export function formatSender(name: string | null, address: string): string {
  const safe = (name ?? "").replace(/[\r\n"\\<>]/g, "").trim();
  return safe ? `"${safe}" <${address}>` : address;
}

/**
 * The address in a From line written as `Name <address>` or as the bare
 * address, such as the deployment's RESEND_FROM.
 *
 * @returns The address between the last angle brackets, else the trimmed
 *   line.
 */
export function senderAddressOf(from: string): string {
  return /<([^<>]+)>\s*$/.exec(from)?.[1].trim() ?? from.trim();
}

/** Why Resend did not take an email: its HTTP answer, or none at all. */
export type EmailRefusal =
  | { kind: "http"; status: number; errorName?: string }
  | { kind: "unreachable" };

/** Resend's refusals in the words administrators read. */
export const EMAIL_REFUSALS = {
  invalidKey:
    "Resend did not accept this API key. Use a key with sending access from your own Resend account.",
  unverifiedDomain:
    "Resend refused the sender address because its domain is not verified in Resend yet.",
  refusedSender:
    "Resend refused the sender address. Use an address at your own verified domain.",
  rateLimited:
    "Resend is limiting requests from this key. Try again in a minute.",
  quotaReached:
    "Resend's sending quota for this account is used up. Try again after it resets, or raise it in Resend.",
  refusedRequest:
    "Resend refused the test email. Check the key and the sender address.",
  unreachable: "Resend could not be reached. Try again later.",
} as const;

/** Added to a refusal when it stopped a save. */
export const SAVE_REFUSAL_SUFFIX = " Nothing was saved.";

const HTTP_BAD_REQUEST = 400;
const HTTP_UNAUTHORIZED = 401;
const HTTP_FORBIDDEN = 403;
const HTTP_UNPROCESSABLE = 422;
const HTTP_TOO_MANY = 429;
const HTTP_SERVER_ERRORS = 500;
const QUOTA_ERRORS = ["daily_quota_exceeded", "monthly_quota_exceeded"];

/**
 * Words Resend's answer by its error table
 * (resend.com/docs/api-reference/errors).
 *
 * @returns One of {@link EMAIL_REFUSALS}: any 401, or a 403 other than
 *   `validation_error`, is the key; a 403 `validation_error` the domain; a
 *   422 or 400 `validation_error` the sender; a 429 the rate, or the quota
 *   for `daily_`/`monthly_quota_exceeded`; any other 4xx refusedRequest;
 *   5xx, any other status and no answer unreachable.
 */
export function describeEmailRefusal(refusal: EmailRefusal): string {
  if (refusal.kind === "unreachable") return EMAIL_REFUSALS.unreachable;
  const { status, errorName } = refusal;
  const validation = errorName === "validation_error";
  if (status === HTTP_UNAUTHORIZED) return EMAIL_REFUSALS.invalidKey;
  if (status === HTTP_FORBIDDEN)
    return validation
      ? EMAIL_REFUSALS.unverifiedDomain
      : EMAIL_REFUSALS.invalidKey;
  if (status === HTTP_UNPROCESSABLE) return EMAIL_REFUSALS.refusedSender;
  if (status === HTTP_BAD_REQUEST && validation)
    return EMAIL_REFUSALS.refusedSender;
  if (status === HTTP_TOO_MANY)
    return QUOTA_ERRORS.includes(errorName ?? "")
      ? EMAIL_REFUSALS.quotaReached
      : EMAIL_REFUSALS.rateLimited;
  if (status >= HTTP_BAD_REQUEST && status < HTTP_SERVER_ERRORS)
    return EMAIL_REFUSALS.refusedRequest;
  return EMAIL_REFUSALS.unreachable;
}

/**
 * Where alert email comes from: the key saved in the app, the deployment's
 * variables (only while no settings were ever saved), or nowhere.
 */
export type EmailSource = "app" | "environment" | "none";

/**
 * What administrators are told when the saved key cannot be opened, as after
 * a backup restored without the old encryption key; it is also the problem a
 * test records then.
 */
export const EMAIL_KEY_UNREADABLE =
  "The saved email key cannot be read. Enter it again.";

/** The outcome of the latest test email; `problem` is a refusal's words. */
export interface EmailTest {
  at: number;
  accepted: boolean;
  problem?: string;
}

/** What administrators see about email sending; never the key. */
export interface EmailSettingsStatus {
  source: EmailSource;
  /** The saved sender address, or RESEND_FROM's on the variables. */
  fromAddress: string | null;
  /** The From line alert email uses; null while email is off. */
  sender: string | null;
  /** The settings version a save or removal must name; 0 before any. */
  version: number;
  lastTest: EmailTest | null;
  /** Present when the saved key's encryption key is not configured. */
  keyUnreadable?: true;
}

/**
 * Whether the saved key cannot be opened, so alert email is skipped although
 * a key is saved.
 *
 * @returns True on the saved key when status flags it, or when the last test
 *   failed with {@link EMAIL_KEY_UNREADABLE}, which also catches a key sealed
 *   under the same key id with other key material.
 */
export function emailKeyUnreadable(status: EmailSettingsStatus): boolean {
  if (status.source !== "app") return false;
  return (
    status.keyUnreadable === true ||
    status.lastTest?.problem === EMAIL_KEY_UNREADABLE
  );
}

/** The mailer alert email uses, with the saved key still sealed. */
export type MailerChoice =
  | { source: "app"; sealedKey: string; from: string }
  | { source: "environment"; from: string }
  | { source: "none" };

/**
 * Chooses the mailer: a saved row wins, and the deployment's variables count
 * only while no row exists, so removing the key turns email off for good.
 *
 * @param row - The stored settings, or null when never saved.
 * @param environment - RESEND_API_KEY and RESEND_FROM.
 * @param organizationName - The organization's name, or null before it has
 *   one.
 * @returns `app` for a row with a key; `environment` with no row and both
 *   variables set; else `none`. The sender is named after the organization
 *   once it has a name; before that, the bare saved address or RESEND_FROM
 *   as set.
 */
export function chooseMailer(
  row: { key?: string; fromAddress?: string } | null,
  environment: { apiKey?: string; from?: string },
  organizationName: string | null,
): MailerChoice {
  if (row) {
    if (!row.key || !row.fromAddress) return { source: "none" };
    const from = formatSender(organizationName, row.fromAddress);
    return { source: "app", sealedKey: row.key, from };
  }
  const { apiKey, from } = environment;
  if (!apiKey || !from) return { source: "none" };
  if (!organizationName) return { source: "environment", from };
  const named = formatSender(organizationName, senderAddressOf(from));
  return { source: "environment", from: named };
}
