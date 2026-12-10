/**
 * Responsibility: The system administrator's Ask AI settings and provider
 *   key: reading their status and saving them, audited; and the one answer
 *   a member Ask AI would admit may read, whether it is on and with which
 *   provider.
 * Layer: Server. Public queries, a mutation and an action over internal
 *   steps; the rules are src/domain/assistantSettings and assistantCap.
 * Dependencies: convex (access, assistantStore, programContext, secrets,
 *   userErrors, validators), src/domain (assistantCap, assistantSettings,
 *   rejection), zod.
 *
 * Mirrors convex/trackingSettings.ts: the key is sealed in an action, never
 * returned, logged or audited, and only whether one is saved leaves here.
 */
import { ConvexError, v } from "convex/values";
import { z } from "zod";
import {
  action,
  internalMutation,
  internalQuery,
  mutation,
  query,
  type MutationCtx,
} from "./_generated/server";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { admin, audit, currentUser } from "./access";
import {
  ASSISTANT_SECRET,
  availabilityOf,
  keyMatches,
  monthSpendMicros,
  readAssistant,
  type StoredAssistant,
} from "./assistantStore";
import { roleContext, roleRefusal } from "./programContext";
import { SEALED_V2, sealSecret } from "./secrets";
import { exposeRejections } from "./userErrors";
import { assistantSettingsValidator } from "./validators";
import {
  capMonth,
  capNearlyReached,
  microsToUsd,
} from "../src/domain/assistantCap";
import {
  ASSISTANT_KEY_ENTITY,
  ASSISTANT_SETTINGS_ENTITY,
  assistantBaseUrl,
  assistantKeySchema,
  assistantSettingsSchema,
  settingsAudit,
  type AssistantAvailability,
  type AssistantSettings,
  type AssistantStatus,
} from "../src/domain/assistantSettings";
import { STALE_RECORD_MESSAGE } from "../src/domain/rejection";

// assistantKeySchema caps the key at 512 ASCII characters: 745 sealed under
// the longest key id (704 of base64 ciphertext and tag, 41 of prefix and IV).
const MAX_SEALED_KEY_LENGTH = 745;

const sealedKey = z.string().max(MAX_SEALED_KEY_LENGTH).regex(SEALED_V2);

/**
 * Tells a system administrator how Ask AI is set up, without the key.
 *
 * @returns The settings, whether a key is saved for the chosen provider and
 *   API root, and this UTC month's spend against the cap.
 * @throws {ConvexError} "Administrator permission required."
 */
export const status = query({
  args: {},
  handler: async (ctx): Promise<AssistantStatus> => {
    await admin(ctx);
    const stored = await readAssistant(ctx);
    const month = capMonth(Date.now());
    const spent = await monthSpendMicros(ctx, month);
    return {
      settings: stored.settings,
      configured: keyMatches(stored),
      spentUsd: microsToUsd(spent),
      nearCap: capNearlyReached(stored.settings.monthlyCapUsd, spent),
      month,
    };
  },
});

/**
 * Tells a signed-in member whether Ask AI can answer a question for them now,
 * so the sidebar offers it only where it works. Read only.
 *
 * An account admission always refuses for its role (an aircraft owner, a
 * board member, or someone without read permission in a Flight Program) is
 * told it is off, by the rule admission uses, so it is never shown a
 * provider's name for a service it cannot use. What anyone else can learn:
 * that Ask AI is on and which provider receives their questions. Nothing else
 * leaves: not the address, model, prices, cap, spend, nor whether a key is
 * saved.
 *
 * @returns `{ on: true, provider }` when switched on with a key saved for the
 *   provider and API root in force (the checks admission makes before it
 *   counts a question) and admission would not refuse the caller for their
 *   role, otherwise `{ on: false }`.
 * @throws {Error} "An active account and session are required."
 */
export const availability = query({
  args: {},
  handler: async (ctx): Promise<AssistantAvailability> => {
    const user = await currentUser(ctx);
    const answer = availabilityOf(await readAssistant(ctx));
    if (!answer.on || roleRefusal(await roleContext(ctx, user)))
      return { on: false };
    return answer;
  },
});

/**
 * Changes the Ask AI settings: on or off, provider, model, API root, monthly
 * cap and prices. A new provider or API root leaves the saved key unusable
 * until it is entered again.
 *
 * @param settings - The settings, with the version the form was loaded with.
 * @returns null. Stores them at the next version and audits
 *   `assistant.settings.updated` with every field before and after.
 * @throws {ConvexError} "Administrator permission required."; a field's
 *   validation message, such as "Enter a monthly cap from $0 to $200.";
 *   STALE_RECORD_MESSAGE for a stale version.
 */
export const saveSettings = mutation({
  args: { settings: assistantSettingsValidator },
  handler: async (ctx, args) => {
    const user = await admin(ctx);
    const stored = await readAssistant(ctx);
    const settings = exposeRejections(() =>
      assistantSettingsSchema.parse(args.settings),
    );
    assertVersion(stored, settings.version);
    const next = { ...settings, version: settings.version + 1 };
    await writeRow(ctx, stored, { settings: next });
    await audit(
      ctx,
      user._id,
      "assistant.settings.updated",
      ASSISTANT_SETTINGS_ENTITY,
      { before: settingsAudit(stored.settings), after: settingsAudit(next) },
    );
    return null;
  },
});

/**
 * Saves the provider key, sealed, for the provider and API root the settings
 * name now. It is never returned, logged or audited.
 *
 * @param key - The key as the provider issued it.
 * @param version - The settings version the form was loaded with.
 * @returns null. Bumps the settings version and audits
 *   `assistant.key.updated` with the provider and version.
 * @throws {ConvexError} "Administrator permission required.", before the key
 *   is read; "Enter the provider's API key: 16 to 512 letters, digits or
 *   symbols, without spaces."; the sealing errors of `sealSecret`;
 *   STALE_RECORD_MESSAGE for a stale version.
 */
export const replaceKey = action({
  args: { key: v.string(), version: v.number() },
  handler: async (ctx, args): Promise<null> => {
    await ctx.runQuery(internal.assistantSettings.authorizeAdmin, {});
    const key = exposeRejections(() => assistantKeySchema.parse(args.key));
    const sealed = await sealSecret(key, ASSISTANT_SECRET);
    await ctx.runMutation(internal.assistantSettings.commitKey, {
      key: sealed,
      version: args.version,
    });
    return null;
  },
});

/**
 * Refuses anyone but a system administrator, for actions to call first.
 *
 * @throws {ConvexError} "Administrator permission required."
 */
export const authorizeAdmin = internalQuery({
  args: {},
  handler: async (ctx) => {
    await admin(ctx);
    return null;
  },
});

/**
 * Saves a key {@link replaceKey} has sealed, bound to the current provider
 * and API root.
 *
 * @returns null; audits as {@link replaceKey}.
 * @throws {ConvexError} "Administrator permission required.";
 *   STALE_RECORD_MESSAGE for a stale version.
 * @throws {z.ZodError} After the version check, for a key that is not sealed
 *   (v2) or longer than 745 characters.
 */
export const commitKey = internalMutation({
  args: { key: v.string(), version: v.number() },
  handler: async (ctx, args) => {
    const user = await admin(ctx);
    const stored = await readAssistant(ctx);
    assertVersion(stored, args.version);
    const version = args.version + 1;
    const { settings } = stored;
    await writeRow(ctx, stored, {
      settings: { ...settings, version },
      key: sealedKey.parse(args.key),
      keyProvider: settings.provider,
      keyBaseUrl: assistantBaseUrl(settings),
    });
    await audit(ctx, user._id, "assistant.key.updated", ASSISTANT_KEY_ENTITY, {
      after: { provider: settings.provider, version },
    });
    return null;
  },
});

function assertVersion(stored: StoredAssistant, version: number): void {
  if (stored.settings.version !== version)
    throw new ConvexError(STALE_RECORD_MESSAGE);
}

async function writeRow(
  ctx: MutationCtx,
  { row }: StoredAssistant,
  fields: Partial<Omit<Doc<"assistantSettings">, "_id" | "_creationTime">> & {
    settings: AssistantSettings;
  },
) {
  const updatedAt = Date.now();
  if (row) await ctx.db.patch(row._id, { ...fields, updatedAt });
  else await ctx.db.insert("assistantSettings", { ...fields, updatedAt });
}
