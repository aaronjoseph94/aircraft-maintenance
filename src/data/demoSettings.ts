/**
 * Responsibility: The demo's setting versions and the install profile built
 *   from them, kept in its full snapshot as the server keeps its tables.
 * Layer: Data. Works on the demo's full snapshot in memory; a save changes
 *   it in place and reads the clock. No storage, no React.
 * Dependencies: src/domain (installProfile, settingVersions, model).
 *
 * The demo has no server, so a save here follows the rules of the server's
 * helper (convex/settingVersions.ts): the same refusals, in the same order.
 */
import {
  installProfileOf,
  type InstallProfile,
} from "../domain/installProfile";
import {
  newestVersion,
  nextVersion,
  SETTING_HISTORY_DEPTH,
  SETTING_KEYS,
  settingEntity,
  type SettingAppend,
  type SettingHistory,
  type SettingKey,
  type SettingVersion,
} from "../domain/settingVersions";
import type { AuditEntry, Snapshot } from "../domain/model";

/**
 * The install profile the demo shows every role, as the server's
 * `installProfile.get` answers.
 *
 * @param full - The full, unscoped demo snapshot.
 * @returns Each field from its setting's newest version in
 *   `full.settingVersions`, or its default when the demo never saved it;
 *   the records time zone's changes name their savers from `full.members`.
 *   The demo has no deployment zone, so a zone never saved, or damaged,
 *   reads as the default.
 */
export function demoInstallProfile(full: Snapshot): InstallProfile {
  const names = Object.fromEntries(full.members.map((m) => [m.id, m.name]));
  return installProfileOf(demoSettingHistory(full), names);
}

/**
 * The demo's setting versions as the server's profile query loads them.
 *
 * @param full - The full, unscoped demo snapshot.
 * @returns Up to SETTING_HISTORY_DEPTH rows per setting, newest first; a
 *   setting never saved has no key.
 */
export function demoSettingHistory(full: Snapshot): SettingHistory {
  const stored = full.settingVersions ?? {};
  const entries = SETTING_KEYS.map(
    (key) =>
      [key, (stored[key] ?? []).slice(0, SETTING_HISTORY_DEPTH[key])] as const,
  );
  return Object.fromEntries(entries.filter(([, rows]) => rows.length > 0));
}

/**
 * Saves a new version of a demo setting with its change-log entry, as the
 * server's `appendVersion` does: both are added, or neither. Like it, this
 * checks no permission; the calling command refuses a non-administrator
 * first.
 *
 * @param full - The full demo snapshot. The version goes first in
 *   `settingVersions[key]`, and the entry first in `audit`.
 * @param key - The setting.
 * @param change - The save; `payload` is stored as JSON as `schema` parses
 *   it. The entry is filed under `savedBy` and the setting's entity, with
 *   `action`, `reason`, `before` and `after`, and no Flight Program.
 * @returns The new version, `expectedVersion + 1`.
 * @throws {StaleRecordRejection} When `expectedVersion` is not the current
 *   version, checked before the payload; `full` is not changed.
 * @throws {z.ZodError} When `payload` does not fit `schema`; `full` is not
 *   changed.
 */
export function appendDemoSetting<K extends SettingKey>(
  full: Snapshot,
  key: K,
  change: SettingAppend<K>,
): number {
  const history = full.settingVersions ?? {};
  const current = newestVersion(history, key)?.version ?? 0;
  const version = nextVersion(key, current, change.expectedVersion);
  const payload = JSON.stringify(change.schema.parse(change.payload));
  const savedAt = Date.now();
  const { savedBy, reason } = change;
  const row: SettingVersion = { version, savedAt, savedBy, reason, payload };
  // Install-wide, so the entry names no Flight Program: only a system
  // administrator in Unassigned records reads it (readsAccountWideAudit).
  const entry: AuditEntry = {
    uuid: crypto.randomUUID(),
    actorId: savedBy,
    at: savedAt,
    action: change.action,
    entityUuid: settingEntity(key),
    reason,
    before: toJson(change.before),
    after: toJson(change.after),
  };
  // The server writes both rows in one transaction. Here both are built
  // before either is stored, so a save that fails leaves no version without
  // its entry.
  full.settingVersions = { ...history, [key]: [row, ...(history[key] ?? [])] };
  full.audit.unshift(entry);
  return version;
}

function toJson(value: unknown): string | undefined {
  return value === undefined ? undefined : JSON.stringify(value);
}
