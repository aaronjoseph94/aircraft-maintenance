/**
 * Responsibility: Reads the versions of install-wide settings, appends a
 *   version with its change-log row, and reports a stored value that cannot
 *   be read.
 * Layer: Server. Convex helpers; the version rule is src/domain's.
 * Dependencies: ./_generated, ./access (admin, audit), ./userErrors,
 *   src/domain/settingVersions.
 *
 * The only module that names a versions table. It inserts and never patches,
 * replaces or deletes a row, so no save can rewrite a setting's history.
 */
import { admin, audit } from "./access";
import { exposeRejections } from "./userErrors";
import {
  nextVersion,
  SETTING_HISTORY_DEPTH,
  SETTING_KEYS,
  SETTING_VERSION_LIST_MAX,
  settingEntity,
  settingTable,
  type SettingAppend,
  type SettingHistory,
  type SettingKey,
  type SettingTable,
  type SettingVersion,
} from "../src/domain/settingVersions";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";

/**
 * A setting's current version.
 *
 * @param ctx - Query or mutation context.
 * @param key - The setting.
 * @returns The newest stored version, or null when the setting was never
 *   saved (its default applies).
 */
export async function latestVersion(
  ctx: QueryCtx | MutationCtx,
  key: SettingKey,
): Promise<SettingVersion | null> {
  const [newest] = await newestRows(ctx, key, 1);
  return newest ?? null;
}

// Rows already reported by this server isolate. Read models run for
// anonymous callers too, so one damaged row must not log on every request.
const reportedDamage = new Set<string>();

/**
 * Logs that a setting's newest stored value cannot be read, once per server
 * isolate for each row, naming its key and version only: the payload may
 * hold a contact person.
 *
 * @param key - The setting.
 * @param row - The damaged row.
 */
export function reportDamagedSetting(
  key: SettingKey,
  row: SettingVersion,
): void {
  const id = `${key}:${row.version}:${row.savedAt}`;
  if (reportedDamage.has(id)) return;
  reportedDamage.add(id);
  console.error("Stored setting cannot be read.", {
    key,
    version: row.version,
  });
}

/**
 * Saves a new version of a setting and its change-log row, in the calling
 * mutation's transaction: both are written, or neither.
 *
 * @param ctx - Mutation context; writes the version and the audit row.
 * @param key - The setting.
 * @param change - The save; `payload` is stored as JSON as `schema` parses
 *   it, and the audit row takes `action`, `reason`, `before` and `after`.
 * @returns The new version, `expectedVersion + 1`.
 * @throws {ConvexError} STALE_RECORD_MESSAGE when `expectedVersion` is not
 *   the current version; nothing is written.
 * @throws {z.ZodError} When `payload` does not fit `schema`; nothing is
 *   written. A fault, not a refusal: parse the user's input inside
 *   `exposeRejections` first to show its message.
 */
export async function appendVersion<K extends SettingKey>(
  ctx: MutationCtx,
  key: K,
  change: SettingAppend<K> & { savedBy: Id<"users"> | "system" },
): Promise<number> {
  const current = (await latestVersion(ctx, key))?.version ?? 0;
  const version = exposeRejections(() =>
    nextVersion(key, current, change.expectedVersion),
  );
  const payload = JSON.stringify(change.schema.parse(change.payload));
  await ctx.db.insert(settingTable(key), {
    version,
    savedAt: Date.now(),
    savedBy: change.savedBy,
    reason: change.reason,
    payload,
  });
  // Install-wide, so the row names no Flight Program: only a system
  // administrator in Unassigned records reads it (readsAccountWideAudit).
  await audit(ctx, change.savedBy, change.action, settingEntity(key), {
    reason: change.reason,
    before: change.before,
    after: change.after,
  });
  return version;
}

/**
 * The newest versions of every setting, as the install profile reads them.
 *
 * @param ctx - Query context.
 * @returns Up to SETTING_HISTORY_DEPTH rows per setting, newest first; a
 *   setting never saved has no key.
 */
export async function loadSettingHistory(
  ctx: QueryCtx,
): Promise<SettingHistory> {
  const entries = await Promise.all(
    SETTING_KEYS.map(
      async (key) =>
        [key, await newestRows(ctx, key, SETTING_HISTORY_DEPTH[key])] as const,
    ),
  );
  return Object.fromEntries(entries.filter(([, rows]) => rows.length > 0));
}

/**
 * A setting's stored versions, with who saved each one and why, for the
 * history a system administrator reads.
 *
 * @param limit - The most versions to return: a whole number from 1 to
 *   SETTING_VERSION_LIST_MAX.
 * @returns At most `limit` versions, newest first, with payloads as stored
 *   and unparsed; [] for a setting never saved. Read each row with
 *   `readPayload`, so a damaged row shows as damaged and the list still loads.
 * @throws {RangeError} For any other limit, naming the setting.
 * @throws {Error} "An active account and session are required."
 * @throws {ConvexError} "Administrator permission required."
 */
export async function listVersions(
  ctx: QueryCtx,
  key: SettingKey,
  limit: number,
): Promise<SettingVersion[]> {
  if (!Number.isInteger(limit) || limit < 1 || limit > SETTING_VERSION_LIST_MAX)
    throw new RangeError(
      `A ${key} version list takes 1 to ${SETTING_VERSION_LIST_MAX} versions, not ${limit}.`,
    );
  // Raw rows name who saved each version and why, so this history reader is
  // for system administrators only. latestVersion and loadSettingHistory
  // return the same fields unchecked; their callers choose what to show.
  await admin(ctx);
  return newestRows(ctx, key, limit);
}

async function newestRows(
  ctx: QueryCtx | MutationCtx,
  key: SettingKey,
  count: number,
): Promise<SettingVersion[]> {
  const docs = await ctx.db
    .query(settingTable(key))
    .withIndex("version")
    .order("desc")
    .take(count);
  return docs.map(toSettingVersion);
}

// Drops the document's system fields, so callers hold only the version.
function toSettingVersion(doc: Doc<SettingTable>): SettingVersion {
  const { version, savedAt, savedBy, reason, payload } = doc;
  return { version, savedAt, savedBy, reason, payload };
}
