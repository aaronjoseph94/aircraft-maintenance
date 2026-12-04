/**
 * Responsibility: Publishes numbered versions of the privacy notice and terms
 *   of use, and serves the current one to anyone, signed in or not.
 * Layer: Server. One public query, one admin query and one admin mutation;
 *   the rules are src/domain's.
 * Dependencies: convex/values, ./_generated, ./access (admin),
 *   ./settingVersions, ./userErrors, src/domain (legalTexts,
 *   settingVersions).
 *
 * People read these texts before they can sign in, so `published` checks
 * nothing and returns only the text, its version and date: never who
 * published it, which is personal data.
 */
import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import type { QueryCtx } from "./_generated/server";
import { admin } from "./access";
import { appendVersion, latestVersion, listVersions } from "./settingVersions";
import { exposeRejections } from "./userErrors";
import {
  characterCount,
  checkPublication,
  legalTextPayloadSchema,
  publishLegalInput,
  type LegalKind,
  type LegalVersionSummary,
  type PublishedLegalText,
} from "../src/domain/legalTexts";
import {
  nextVersion,
  readPayload,
  SETTING_VERSION_LIST_MAX,
  type SettingVersion,
} from "../src/domain/settingVersions";

const legalKind = v.union(v.literal("privacyNotice"), v.literal("termsOfUse"));
const SYSTEM_SAVER = "System";
const UNKNOWN_SAVER = "Unknown user";

/**
 * The current version of a legal text, for anyone, before or after sign-in.
 *
 * @param kind - The text.
 * @returns Its newest version, text and date; null when never published or
 *   when its stored text cannot be read (logged by key and version).
 */
export const published = query({
  args: { kind: legalKind },
  handler: async (ctx, { kind }): Promise<PublishedLegalText | null> => {
    const row = await latestVersion(ctx, kind);
    const text = readText(kind, row);
    return row && text !== null
      ? { version: row.version, text, savedAt: row.savedAt }
      : null;
  },
});

/**
 * A legal text's versions, for the system administrators who publish it.
 *
 * @param kind - The text.
 * @returns At most SETTING_VERSION_LIST_MAX versions, newest first, each
 *   with its publisher's name and reason; a version whose stored text cannot
 *   be read is listed with `damaged: true`. [] when never published.
 * @throws {Error} "An active account and session are required."
 * @throws {ConvexError} "Administrator permission required."
 */
export const versions = query({
  args: { kind: legalKind },
  handler: async (ctx, { kind }): Promise<LegalVersionSummary[]> => {
    await admin(ctx);
    const rows = await listVersions(ctx, kind, SETTING_VERSION_LIST_MAX);
    const names = await saverNames(ctx, rows);
    return rows.map((row) => summaryOf(kind, row, names));
  },
});

/**
 * Publishes a new version of a legal text, with one `<kind>.published`
 * change-log row in the same transaction. Earlier versions stay as they
 * were.
 *
 * @param kind - The text.
 * @param text - The whole text; stored trimmed.
 * @param reason - What changed; stored trimmed on the version and its row.
 * @param version - The version the editor was opened on, 0 before the first.
 * @returns The new version.
 * @throws {Error} "An active account and session are required."
 * @throws {ConvexError} "Administrator permission required.";
 *   STALE_RECORD_MESSAGE for a stale `version`, checked first; then a
 *   LEGAL_REFUSALS message: empty or over-long text, the reason, placeholders
 *   left, hidden or control characters in the text or reason, or "Nothing
 *   changed since version N.". A refusal writes nothing.
 */
export const publish = mutation({
  args: {
    kind: legalKind,
    text: v.string(),
    reason: v.string(),
    version: v.number(),
  },
  handler: async (ctx, args): Promise<{ version: number }> => {
    const user = await admin(ctx);
    const input = exposeRejections(() => publishLegalInput.parse(args));
    const row = await latestVersion(ctx, input.kind);
    // An editor opened on an older version reviews the newer text first,
    // even when its own text would otherwise be refused.
    exposeRejections(() =>
      nextVersion(input.kind, row?.version ?? 0, input.version),
    );
    const current = currentText(input.kind, row);
    const { text, reason } = exposeRejections(() =>
      checkPublication(input, current),
    );
    const version = await appendVersion(ctx, input.kind, {
      expectedVersion: input.version,
      savedBy: user._id,
      reason,
      schema: legalTextPayloadSchema,
      payload: { text },
      action: `${input.kind}.published`,
      after: {
        version: input.version + 1,
        characters: characterCount(text),
        previousVersion: input.version,
      },
    });
    return { version };
  },
});

// A damaged row is reported where an operator looks, by key and version
// only, and never counts as the current text. Anyone can call published, so
// a visitor can repeat the line; it carries nothing else, and stops once an
// administrator publishes a new version over the damaged one.
function readText(kind: LegalKind, row: SettingVersion | null): string | null {
  const read = readPayload(kind, row, legalTextPayloadSchema);
  if (read.state === "damaged")
    console.error("Stored setting cannot be read.", {
      key: kind,
      version: read.error.version,
    });
  return read.state === "read" ? read.value.text : null;
}

function currentText(
  kind: LegalKind,
  row: SettingVersion | null,
): { version: number; text: string } | null {
  const text = readText(kind, row);
  return row && text !== null ? { version: row.version, text } : null;
}

function summaryOf(
  kind: LegalKind,
  row: SettingVersion,
  names: ReadonlyMap<string, string>,
): LegalVersionSummary {
  const read = readPayload(kind, row, legalTextPayloadSchema);
  return {
    version: row.version,
    savedAt: row.savedAt,
    savedByName: names.get(row.savedBy) ?? UNKNOWN_SAVER,
    reason: row.reason ?? "",
    characters: read.state === "read" ? characterCount(read.value.text) : 0,
    damaged: read.state === "damaged",
  };
}

async function saverNames(
  ctx: QueryCtx,
  rows: readonly SettingVersion[],
): Promise<Map<string, string>> {
  const names = new Map([["system", SYSTEM_SAVER]]);
  for (const savedBy of new Set(rows.map((row) => row.savedBy))) {
    const id = ctx.db.normalizeId("users", savedBy);
    const user = id && (await ctx.db.get(id));
    if (user) names.set(savedBy, user.name ?? "Unnamed user");
  }
  return names;
}
