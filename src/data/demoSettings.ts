/**
 * Responsibility: The demo's setting versions and the install profile built
 *   from them, kept in its full snapshot as the server keeps its tables.
 * Layer: Data. Pure functions on the demo's full snapshot; no storage.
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
  settingEntity,
  type SettingAppend,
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
 *   `full.settingVersions`, or its default when the demo never saved it.
 */
export function demoInstallProfile(full: Snapshot): InstallProfile {
  // No field yet lists who changed a setting, so the profile is built without
  // anyone's name, as the server builds it.
  return installProfileOf(full.settingVersions ?? {}, {});
}

/**
 * Saves a new version of a demo setting with its change-log entry, as the
 * server's `appendVersion` does: both are added, or neither.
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
  const entry = settingAuditEntry(key, change, savedAt);
  // The server writes both rows in one transaction. Here both are built
  // before either is stored, so a save that fails leaves no version without
  // its entry.
  full.settingVersions = { ...history, [key]: [row, ...(history[key] ?? [])] };
  full.audit.unshift(entry);
  return version;
}

// Install-wide, so the entry names no Flight Program: only a system
// administrator in Unassigned records reads it (readsAccountWideAudit).
function settingAuditEntry<K extends SettingKey>(
  key: K,
  change: SettingAppend<K>,
  at: number,
): AuditEntry {
  return {
    uuid: crypto.randomUUID(),
    actorId: change.savedBy,
    at,
    action: change.action,
    entityUuid: settingEntity(key),
    reason: change.reason,
    before: toJson(change.before),
    after: toJson(change.after),
  };
}

function toJson(value: unknown): string | undefined {
  return value === undefined ? undefined : JSON.stringify(value);
}
