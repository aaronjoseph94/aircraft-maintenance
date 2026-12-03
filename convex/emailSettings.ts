/**
 * Responsibility: The install's own Resend key: saving it only after a test
 *   email to the saving administrator, test emails, turning email off, and
 *   the one loader alert senders read it through, which alone reads the
 *   deployment's Resend variables while no settings were saved.
 * Layer: Server. Public functions for system administrators over internal
 *   steps; the key is sealed in an action and never returned.
 * Dependencies: convex/values, zod, ./_generated, ./access, ./mailer,
 *   ./organization, ./rateLimits, ./secrets, ./secretsMigration,
 *   ./userErrors, src/domain (emailSettings, rejection).
 *
 * The key is opened only by actions that send. It never goes into a
 * returned value, an audit row, an error or a log line: audits record the
 * sender address and version, which show that the key changed.
 */
import { ConvexError, v } from "convex/values";
import { z } from "zod";
import {
  action,
  internalMutation,
  internalQuery,
  mutation,
  query,
  type ActionCtx,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { admin, audit } from "./access";
import { sendOne, type Email, type MailerSettings } from "./mailer";
import { readOrganization } from "./organization";
import { consumeAll, DAY, HOUR } from "./rateLimits";
import {
  SEALED_V2,
  sealSecret,
  sealedKeyConfigured,
  type SecretContext,
} from "./secrets";
import { openStoredSecret } from "./secretsMigration";
import { exposeRejections } from "./userErrors";
import {
  chooseMailer,
  describeEmailRefusal,
  EMAIL_KEY_UNREADABLE,
  EMAIL_TESTS_PER_DAY,
  EMAIL_TESTS_PER_HOUR,
  emailKeyUnreadable,
  emailSettingsInput,
  formatSender,
  SAVE_REFUSAL_SUFFIX,
  senderAddressOf,
  type EmailSettingsStatus,
  type EmailTest,
} from "../src/domain/emailSettings";
import { STALE_RECORD_MESSAGE } from "../src/domain/rejection";

const ENTITY = "email-settings";
// emailSettingsInput caps the key at 128 ASCII characters, at most 233
// sealed under the longest key id.
const MAX_SEALED_KEY_LENGTH = 233;
const sealedKey = z.string().max(MAX_SEALED_KEY_LENGTH).regex(SEALED_V2);

const TEST_EMAIL: Email = {
  subject: "Test email from your maintenance records",
  text: "Alert email from your maintenance records can reach you. No action is needed.",
  html: "<p>Alert email from your maintenance records can reach you. No action is needed.</p>",
};

const testResult = v.object({
  at: v.number(),
  accepted: v.boolean(),
  problem: v.optional(v.string()),
});

/**
 * A saved email key that cannot be opened; see
 * {@link loadMailerSettings}.
 */
export type UnreadableEmailKey = { state: "unreadable" };

/** Where the email key is sealed: the one emailSettings row, for no program. */
export const EMAIL_SECRET: SecretContext = {
  table: "emailSettings",
  programUuid: "",
  field: "key",
};

/**
 * Where alert email comes from, the sender and the latest test, for the
 * administrators' Email sending panel.
 *
 * @returns {@link emailSettingsStatusOf}; never the key.
 * @throws {Error} "An active account and session are required."
 * @throws {ConvexError} "Administrator permission required."
 */
export const status = query({
  args: {},
  handler: async (ctx): Promise<EmailSettingsStatus> => {
    await admin(ctx);
    return emailSettingsStatusOf(ctx);
  },
});

/**
 * Saves a new key and sender once Resend accepts a test email sent with
 * them to the saving administrator, so a working key is never replaced by
 * one that cannot send. The test counts against the test allowances.
 *
 * @param apiKey - The new key, as `emailSettingsInput` accepts it.
 * @param fromAddress - The sender address at the install's own domain.
 * @param version - The settings version the form was loaded with.
 * @returns null. Seals the key, bumps the version, records the test and
 *   audits `emailSettings.updated` with the address and version only.
 * @throws {Error} "An active account and session are required."
 * @throws {ConvexError} "Administrator permission required.";
 *   STALE_RECORD_MESSAGE; "Add an email address to your account first; the
 *   test email goes to you."; an input rule's message; a sealing refusal; a
 *   test allowance's refusal; Resend's refusal (`EMAIL_REFUSALS`) followed
 *   by " Nothing was saved.". Each is thrown before anything is saved, and
 *   only Resend's refusal after a test was spent.
 */
export const save = action({
  args: { apiKey: v.string(), fromAddress: v.string(), version: v.number() },
  handler: async (ctx, args): Promise<null> => {
    const caller = await ctx.runQuery(internal.emailSettings.authorize, {
      version: args.version,
    });
    const input = exposeRejections(() => emailSettingsInput.parse(args));
    const sealed = await sealSecret(input.apiKey, EMAIL_SECRET);
    await ctx.runMutation(internal.emailSettings.spendTest, {});
    const from = formatSender(caller.organizationName, input.fromAddress);
    const outcome = await sendOne(
      { apiKey: input.apiKey, from },
      caller.email,
      TEST_EMAIL,
    );
    if (!outcome.accepted)
      throw new ConvexError(
        describeEmailRefusal(outcome.refusal) + SAVE_REFUSAL_SUFFIX,
      );
    await ctx.runMutation(internal.emailSettings.commit, {
      key: sealed,
      fromAddress: input.fromAddress,
      version: input.version,
      testedAt: Date.now(),
    });
    return null;
  },
});

/**
 * Sends a test email with the saved key to the calling administrator.
 *
 * @returns The outcome, also when Resend refuses or the saved key cannot be
 *   opened (problem {@link EMAIL_KEY_UNREADABLE}, nothing sent), so it is
 *   recorded; it is kept on the settings and audited as
 *   `emailSettings.test_sent`.
 * @throws {Error} "An active account and session are required."
 * @throws {ConvexError} "Administrator permission required."; "Add an email
 *   address to your account first; the test email goes to you."; "Enter a
 *   key under Email sending first." while no key is saved; a test
 *   allowance's refusal.
 */
export const sendTest = action({
  args: {},
  handler: async (ctx): Promise<EmailTest> => {
    const caller = await ctx.runQuery(internal.emailSettings.authorize, {});
    const row = await ctx.runQuery(internal.emailSettings.mailerRow, {});
    const choice = chooseMailer(row, {}, caller.organizationName);
    if (choice.source !== "app")
      throw new ConvexError("Enter a key under Email sending first.");
    // Spent first, so pressing the button on an unreadable key still has a
    // bounded number of audit rows.
    await ctx.runMutation(internal.emailSettings.spendTest, {});
    const apiKey = await openSavedKey(ctx, choice.sealedKey);
    const test: EmailTest =
      apiKey === undefined
        ? { at: Date.now(), accepted: false, problem: EMAIL_KEY_UNREADABLE }
        : await sendTestEmail(apiKey, choice.from, caller.email);
    await ctx.runMutation(internal.emailSettings.recordTest, {
      version: row?.version ?? 0,
      test,
    });
    return test;
  },
});

/**
 * Turns alert email off: clears the saved key and its last test, keeping
 * the sender address. The row stays, so the deployment's variables are not
 * used again either.
 *
 * @param version - The settings version the panel was loaded with.
 * @returns null. Bumps the version and audits `emailSettings.removed`.
 * @throws {Error} "An active account and session are required."
 * @throws {ConvexError} "Administrator permission required.";
 *   STALE_RECORD_MESSAGE for a stale version.
 */
export const remove = mutation({
  args: { version: v.number() },
  handler: async (ctx, args): Promise<null> => {
    const user = await admin(ctx);
    const saved = await currentRow(ctx);
    assertVersion(saved, args.version);
    const value = {
      ...(saved?.fromAddress ? { fromAddress: saved.fromAddress } : {}),
      version: args.version + 1,
      updatedAt: Date.now(),
    };
    if (saved) await ctx.db.replace(saved._id, value);
    else await ctx.db.insert("emailSettings", value);
    await audit(ctx, user._id, "emailSettings.removed", ENTITY, {
      before: saved ? auditedValue(saved) : undefined,
      after: { version: value.version },
    });
    return null;
  },
});

/**
 * Refuses anyone but a system administrator with an email address, and a
 * stale version, for actions to call before they spend a test.
 *
 * @param version - The version a save names; omitted for a test.
 * @returns The caller's id and email, and the organization's name.
 * @throws {ConvexError} "Administrator permission required.";
 *   STALE_RECORD_MESSAGE; "Add an email address to your account first; the
 *   test email goes to you."
 */
export const authorize = internalQuery({
  args: { version: v.optional(v.number()) },
  handler: async (
    ctx,
    args,
  ): Promise<{
    userId: Id<"users">;
    email: string;
    organizationName: string | null;
  }> => {
    const user = await admin(ctx);
    if (args.version !== undefined)
      assertVersion(await currentRow(ctx), args.version);
    if (!user.email)
      throw new ConvexError(
        "Add an email address to your account first; the test email goes to you.",
      );
    const organization = await readOrganization(ctx);
    return {
      userId: user._id,
      email: user.email,
      organizationName: organization?.name ?? null,
    };
  },
});

/**
 * Counts one test email against the caller's hourly and the install's
 * daily allowance, or against neither.
 *
 * @throws {ConvexError} "Administrator permission required."; "You have
 *   sent 5 test emails this hour. Try again within the hour."; "Today's
 *   test email allowance is used. Try again tomorrow."
 */
export const spendTest = internalMutation({
  args: {},
  handler: async (ctx): Promise<null> => {
    const user = await admin(ctx);
    await consumeAll(ctx, [
      {
        key: `email-test:${user._id}`,
        limit: EMAIL_TESTS_PER_HOUR,
        windowMs: HOUR,
        message: `You have sent ${EMAIL_TESTS_PER_HOUR} test emails this hour. Try again within the hour.`,
      },
      {
        key: "email-test:install",
        limit: EMAIL_TESTS_PER_DAY,
        windowMs: DAY,
        message: "Today's test email allowance is used. Try again tomorrow.",
      },
    ]);
    return null;
  },
});

/**
 * Saves a key {@link save} has tested and sealed, with its sender.
 *
 * @param key - The sealed key.
 * @param testedAt - When Resend accepted the test email.
 * @returns null. Bumps the version, records the accepted test and audits
 *   `emailSettings.updated` with the address and version, never the key.
 * @throws {ConvexError} "Administrator permission required.";
 *   STALE_RECORD_MESSAGE.
 * @throws {z.ZodError} After the version check, for an address the rules
 *   refuse or a key that is not sealed (v2) or too long.
 */
export const commit = internalMutation({
  args: {
    key: v.string(),
    fromAddress: v.string(),
    version: v.number(),
    testedAt: v.number(),
  },
  handler: async (ctx, args): Promise<null> => {
    const user = await admin(ctx);
    const saved = await currentRow(ctx);
    assertVersion(saved, args.version);
    const value = {
      key: sealedKey.parse(args.key),
      fromAddress: emailSettingsInput.shape.fromAddress.parse(args.fromAddress),
      version: args.version + 1,
      updatedAt: Date.now(),
      lastTest: { at: args.testedAt, accepted: true },
    };
    if (saved) await ctx.db.replace(saved._id, value);
    else await ctx.db.insert("emailSettings", value);
    await audit(ctx, user._id, "emailSettings.updated", ENTITY, {
      before: saved ? auditedValue(saved) : undefined,
      after: auditedValue(value),
    });
    return null;
  },
});

/**
 * Records a test email's outcome. It lands on the settings only while they
 * are the ones tested, so an old key's result never shows for a new key;
 * the audit row is written either way.
 *
 * @param version - The settings version the test was sent with.
 * @returns null. Audits `emailSettings.test_sent` with the outcome.
 * @throws {ConvexError} "Administrator permission required."
 */
export const recordTest = internalMutation({
  args: { version: v.number(), test: testResult },
  handler: async (ctx, args): Promise<null> => {
    const user = await admin(ctx);
    const saved = await currentRow(ctx);
    if (saved?.key && saved.version === args.version)
      await ctx.db.patch(saved._id, { lastTest: args.test });
    const { accepted, problem } = args.test;
    await audit(ctx, user._id, "emailSettings.test_sent", ENTITY, {
      after: problem === undefined ? { accepted } : { accepted, problem },
    });
    return null;
  },
});

/**
 * Reads the stored settings for {@link loadMailerSettings} and tests.
 * Checks no access.
 *
 * @returns The sealed key, sender and version; null when never saved.
 */
export const mailerRow = internalQuery({
  args: {},
  handler: async (
    ctx,
  ): Promise<{
    key?: string;
    fromAddress?: string;
    version: number;
  } | null> => {
    const row = await currentRow(ctx);
    if (!row) return null;
    const { key, fromAddress, version } = row;
    return { key, fromAddress, version };
  },
});

/**
 * What the Email sending panel shows; never the key. Checks no access.
 *
 * @returns The source; the saved address, or RESEND_FROM's on the
 *   variables; the From line while email is on, else null; the version (0
 *   before any save); the latest test, or null; and `keyUnreadable` when the
 *   saved key names an encryption key this deployment lacks (read from the
 *   sealed value's key id; nothing is decrypted).
 * @throws {ConvexError} A CREDENTIALS_ENCRYPTION_KEYS format error.
 */
export async function emailSettingsStatusOf(
  ctx: QueryCtx,
): Promise<EmailSettingsStatus> {
  const name = (await readOrganization(ctx))?.name ?? null;
  return statusFrom(await currentRow(ctx), name);
}

/**
 * Whether alert email can go out, exactly as the Email sending panel tells
 * it. Checks no access. Misconfigured encryption keys read as not set up
 * (the senders cannot open the key either), logged without their value.
 *
 * @returns True for saved settings with a key, unless that key is known to
 *   be unreadable (see {@link emailKeyUnreadable}); with no settings saved,
 *   true only when RESEND_API_KEY and RESEND_FROM are both set.
 */
export async function emailConfigured(ctx: QueryCtx): Promise<boolean> {
  const row = await currentRow(ctx);
  try {
    // The organization only names the sender, so it is not read: every
    // member asks this, and a damaged organization row would log each time.
    const status = statusFrom(row, null);
    return status.source !== "none" && !emailKeyUnreadable(status);
  } catch (error) {
    // Only readKeyring's format refusal is a ConvexError here.
    if (!(error instanceof ConvexError)) throw error;
    console.error("Email settings cannot be checked.", {
      setting: "emailSettings",
    });
    return false;
  }
}

/**
 * The mailer settings alert senders use: the saved key, opened, or the
 * deployment's variables while no settings were ever saved. Senders treat
 * `unreadable` as no mailer: email is skipped, pushes still go out.
 *
 * @param ctx - An action context; only `runQuery` is used.
 * @returns The key, the From line (named after the organization once it
 *   has a name) and SITE_URL; undefined while email is off;
 *   {@link UnreadableEmailKey} for a saved key that cannot be opened, which
 *   never falls back to the deployment's variables and is logged with its
 *   key id, never its value.
 */
export async function loadMailerSettings(
  ctx: Pick<ActionCtx, "runQuery">,
): Promise<MailerSettings | UnreadableEmailKey | undefined> {
  const row = await ctx.runQuery(internal.emailSettings.mailerRow, {});
  const name = await ctx.runQuery(internal.installProfile.organizationName, {});
  const environment = mailerSettings();
  const choice = chooseMailer(row, environment ?? {}, name);
  const siteUrl = process.env.SITE_URL;
  if (choice.source === "app") {
    const apiKey = await openSavedKey(ctx, choice.sealedKey);
    if (apiKey === undefined) return { state: "unreadable" };
    return { apiKey, from: choice.from, siteUrl };
  }
  if (choice.source === "environment" && environment)
    return { apiKey: environment.apiKey, from: choice.from, siteUrl };
  return undefined;
}

function statusFrom(
  row: Doc<"emailSettings"> | null,
  name: string | null,
): EmailSettingsStatus {
  const environment = mailerSettings();
  const choice = chooseMailer(row, environment ?? {}, name);
  const envAddress =
    choice.source === "environment" && environment
      ? senderAddressOf(environment.from)
      : null;
  const unreadable =
    choice.source === "app" && !sealedKeyConfigured(choice.sealedKey);
  return {
    source: choice.source,
    fromAddress: row?.fromAddress ?? envAddress,
    sender: choice.source === "none" ? null : choice.from,
    version: row?.version ?? 0,
    lastTest: row?.lastTest ?? null,
    ...(unreadable ? { keyUnreadable: true as const } : {}),
  };
}

// The deployment's Resend variables, the fallback for an install that never
// saved settings. Private to this module so every sender goes through
// loadMailerSettings, which ignores them once a row exists.
function mailerSettings(): MailerSettings | undefined {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.RESEND_FROM;
  if (!apiKey || !from) return undefined;
  return { apiKey, from, siteUrl: process.env.SITE_URL };
}

// A restored backup without the old encryption key, or a rotation that
// dropped a key id, leaves a key no one can open until an administrator
// enters it again. Only openSecret's refusal (a ConvexError) means that;
// anything else is a fault and propagates.
async function openSavedKey(
  ctx: Pick<ActionCtx, "runQuery">,
  sealed: string,
): Promise<string | undefined> {
  try {
    return await openStoredSecret(ctx, sealed, EMAIL_SECRET);
  } catch (error) {
    if (!(error instanceof ConvexError)) throw error;
    console.error("Saved setting cannot be opened.", {
      setting: "emailSettings",
      keyId: sealed.split(":")[2],
    });
    return undefined;
  }
}

async function sendTestEmail(
  apiKey: string,
  from: string,
  to: string,
): Promise<EmailTest> {
  const outcome = await sendOne({ apiKey, from }, to, TEST_EMAIL);
  if (outcome.accepted) return { at: Date.now(), accepted: true };
  const problem = describeEmailRefusal(outcome.refusal);
  return { at: Date.now(), accepted: false, problem };
}

function currentRow(
  ctx: QueryCtx | MutationCtx,
): Promise<Doc<"emailSettings"> | null> {
  return ctx.db.query("emailSettings").unique();
}

function assertVersion(
  saved: Doc<"emailSettings"> | null,
  version: number,
): void {
  if ((saved?.version ?? 0) !== version)
    throw new ConvexError(STALE_RECORD_MESSAGE);
}

function auditedValue(row: { fromAddress?: string; version: number }) {
  return { fromAddress: row.fromAddress ?? null, version: row.version };
}
