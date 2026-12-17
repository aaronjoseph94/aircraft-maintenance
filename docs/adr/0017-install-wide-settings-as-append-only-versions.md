---
status: accepted
date: 2026-12-02
---

# Install-wide settings are append-only versions

> Amended by [ADR-0026](0026-retire-board-view-and-board-groups.md): the board view is retired, so "owner and board views" below means the owner portal alone; a member whose only group is a retired board group reads the install profile as any signed-in person does.

Until now everything an install could set was a deploy value: the install settings ([ADR-0016](0016-one-release-for-every-install-and-a-staging-install.md)) are written into the Worker's variables and overlay files at deploy, and changing one takes a deploy by the vendor. Customers now set their own organization details, branding, flight types, records time zone, privacy notice, terms of use and getting-started list in the app, as system administrators. These are safety-critical records, so every change is audited and none rewrites history ([ADR-0005](0005-audit-log-protection-by-access-and-backups.md)). Pilots log flights offline, so what a flight form needs must be on the device. Owner and board views must read what affects them, such as the organization's name and the records time zone, and the demo must behave the same. The obvious carrier, `operations.snapshot`, is the costliest query: at 20 fleet-years on the load test an administrator's snapshot takes about 12 s on the local backend, and a change to a row it reads re-runs the snapshot of every open session that read it.

## Decision

- **One append-only table per setting.** Nine `<setting>Versions` tables, two of them for settings this release does not offer, share one shape, `{ version, savedAt, savedBy, reason?, payload }`, indexed on `version`. `payload` is the setting's JSON, parsed by its zod schema in `src/domain`. The newest row is current, no row means the code's default, and no row is ever patched or deleted.
- **One helper that audits.** `convex/settingVersions.ts` is the only module that names a versions table. `appendVersion` refuses a save made against an older version with the stale-save message, so the review dialog applies, parses the payload with the setting's schema, and writes the row and one change-log row in the caller's transaction: an invalid payload writes neither. Each save is one system administrator's mutation, and a command reads only the setting it needs, with `latestVersion`.
- **A profile query outside the snapshot.** `installProfile.get` serves the install profile, the settings every member reads, built from each setting's newest versions by the pure `installProfileOf` in `src/domain`. A settings change re-runs only this small query.
- **Owner and board views read it.** It needs an active session, takes no Flight Program and gives every role the same answer; [CONTEXT.md](../../CONTEXT.md) invariant 2 names it. Today it holds settings' values and version numbers only: no field shows who saved a version or why. A test pins the profile's exact fields for every role.
- **Device and demo copies.** The device keeps the profile in the snapshot's IndexedDB record, with the same seven-day window and sign-out clear. Writes need a connection, and no outbox type is added. The demo keeps the versions in its own snapshot, applies the same rules and builds each view's profile with the same function.
- **Read models fall back field by field.** `installProfileOf` gives a field its default when its stored payload is damaged, as when none is stored, so one bad row never fails every member's profile; a command that edits part of that value fails on it until a corrected version is appended, and a save that replaces the whole value repairs it. On the device, screens and exports read a field through its reader, such as `flightTypesOf`, which uses the default when the field is missing or no longer fits, as in a copy cached by an older release, and never throws.
- **One change-log family.** Every setting's changes, and those of the setup code and email sending, file under "Organization and system settings". Their rows name no Flight Program, so only a system administrator in Unassigned records reads them.

## Consequences

- **Adding a setting** takes its key in `SETTING_KEYS`, which names its table and change-log entity; its table in `convex/schema.ts`; a zod payload schema; and one mutation that calls `appendVersion`.
- **Adding a profile field** takes two commits, each passing on its own. First, the field, its name in `INSTALL_PROFILE_FIELDS` and its build line through `newestValue`, all in `src/domain/installProfile.ts`; the expected profiles in `src/domain/installProfile.test.ts`; and the key list and expected profiles in `convex/installProfile.test.ts`, which state what the field may show. Second, the field's reader in its setting's own `src/domain` module, with the reader's test. The test `falls back for a damaged newest row of every setting` fails a field that can throw on a damaged row.
- **A later field may show more than values and version numbers**, widening what owner and board views read: the records time zone's change list, which shows who changed the zone and why, is the owner's decision. Each such field is its own reviewed widening, made in the commit that adds it, with the key-list test stating exactly what that field may show. It also needs the setting's `SETTING_HISTORY_DEPTH` raised in `src/domain/settingVersions.ts`, and the savers' names loaded in `convex/installProfile.ts`.
- A payload that grows never changes the Convex schema, and an older release drops keys it does not know, so a rollback deploy is not refused over a new field.
- **Flight types make a flight's `operation` free text.** Once a flight stores a custom type's label, the wider `operation` validator cannot be reverted: a revert keeps it, as the [bad-deploy](../runbooks/incident-response.md#bad-deploy) step says ("write a forward fix").
- **"Install settings" keeps its deploy-time meaning.** The settings changed in the app are the install profile and its settings' versions.

## Considered options

- **A patched row per setting**, as `addressVerificationSettings`, with the change log as its history: rejected; a setting's change list would have to read change-log rows, which owner and board views may not read.
- **The settings inside `operations.snapshot`**: rejected; it is the costliest query, and every settings row it read would re-run every open session's snapshot.
- **Payload fields as Convex columns**: rejected; nine validators to keep in step, and a rollback deploy refused once a newer release stored a field the older schema lacks.
- **The profile for administrators only**, owner and board views on defaults: rejected; the organization's name and the records time zone they show would be wrong.
- **Append-only version tables with a JSON payload, one auditing helper, and a profile query every role reads**: chosen.
