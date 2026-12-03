---
status: accepted
date: 2026-11-02
---

# Daily backups copied off-site automatically, kept 90 days, with one per month kept forever

> Encryption and the `env/` copy are changed by [ADR-0014](0014-backups-encrypted-only-with-a-key.md): copies are encrypted only while a backup key is set.

Production data is backed up **every day**. Daily copies are kept for **90 days**, and the first copy of each month is kept **forever**. Copies leave Convex through a workflow, not a person's laptop: it exports a full snapshot, including uploaded files, each time the backup runs and uploads it to **Cloudflare R2** object storage, which the install already uses for website hosting. A stale copy alerts the install's administrators, and a failed run alerts whoever started it.

Maintenance records must survive for the life of the aircraft (14 CFR 91.417(b)(2)), and ADR-0005 relies on independent off-site copies to prove the change log was not tampered with. Convex's own scheduled backups only reach back 7 days, so they cannot meet either need alone. Background: [Convex backup and restore research](../research/convex-backup-restore.md) (dated 2026-11-01).

## The policy

| Layer                         | What                                                                                                            | Kept                                      | Purpose                                                                                                                                                                                                                                                                            |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------- | ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Convex scheduled backup (Pro) | Daily, with file storage                                                                                        | 7 days (Convex limit)                     | Fast restore of a recent mistake from the dashboard                                                                                                                                                                                                                                |
| Nightly off-site export       | Full snapshot ZIP with files, uploaded to R2 `daily/`; encrypted only while a backup key is set (ADR-0014)      | 90 days, then deleted by a lifecycle rule | Recovery from loss of the Convex account or deployment; tamper evidence                                                                                                                                                                                                            |
| Monthly archive               | The first nightly export of each month, copied to R2 `monthly/`                                                 | Forever                                   | Life-of-aircraft retention; long-range tamper evidence                                                                                                                                                                                                                             |
| Environment variables         | `npx convex env list` output, encrypted, uploaded to R2 `env/`; not saved while no backup key is set (ADR-0014) | Every version, forever                    | Backups do not contain these keys (they do hold password hashes, and sealed credentials that only `CREDENTIALS_ENCRYPTION_KEY` opens); without `CREDENTIALS_ENCRYPTION_KEY`, `JWT_PRIVATE_KEY` and `JWKS`, a restored deployment cannot decrypt saved credentials or keep sessions |

## How it runs

- A GitHub Actions workflow (run by hand until the install pipeline schedules it) runs `npx convex export --include-file-storage` with a production deploy key scoped to backups, encrypts the ZIP with `age` to a public key when one is set (ADR-0014), and uploads it to R2. The job runs on GitHub, not inside the app: Convex functions cannot run the export themselves.
- **Encryption**: superseded by ADR-0014. While a backup key is set, archives are encrypted before upload. Keep the private key in a password manager, plus a sealed copy held by someone other than the Convex administrator. Losing every copy of the key makes every archive unreadable, so escrow is checked at each rehearsal.
- **Tamper resistance**: R2 bucket lock rules stop deletion or overwrite of `daily/` objects for 90 days and of `monthly/` and `env/` objects indefinitely. The CI token can write but cannot shorten retention, so a stolen CI token cannot erase history.
- **Freshness alarm**: on success the job records the snapshot time in the app; the daily alert digest warns administrators when the newest off-site copy is older than 26 hours, and a failed workflow run emails whoever started the run ([runbook](../runbooks/backup-restore.md#who-is-told-when-it-fails)).

## Restore

- **Rehearsal every quarter** (and after any schema change that renames or removes tables): restore the newest monthly archive into a scratch deployment (ADR-0007) with the escrowed environment variables. It passes when the import succeeds, per-table row counts match the export, an administrator can sign in, and one aircraft's records and one attachment open. Record the date, the snapshot used and the time taken in the backup runbook.
- **Real restore**: take a fresh backup first (restores are destructive), restore, re-apply environment variables, then record the restore in the change log by hand (ADR-0005).

## Consequences

- Cost: R2 storage at about US$0.015 per GB-month with no download fees; small at today's data size. Convex egress grows with dataset plus files; see ADR-0007.
- The monthly archive grows forever by design. Revisit storage cost yearly.
- Archives contain personal data of program members; deletion requests cannot reach the locked monthly archive. The records-retention duty takes precedence, and the privacy notice should say so.
- There is still no point-in-time recovery: the worst case loses up to one day of entries.

## Considered options

- **Convex scheduled backups only**: rejected; 7-day retention, and a lost Convex account loses the backups too.
- **Google Drive or OneDrive** as the off-site store: workable but harder to lock against deletion from automation; R2 chosen because the install already holds a Cloudflare account. Any S3-compatible store can replace R2 without changing the policy.
- **Weekly instead of daily off-site copies**: rejected; a day is the most entries the program is willing to re-key.

## Status

Built. `.github/workflows/backup.yml` runs `scripts/backup/nightly.sh` with the secrets of the GitHub `backups` environment, by hand until the install pipeline exists. The app records each copy. The daily digest, sent at about 08:00 in the records time zone, warns at the first digest at least 2 hours after a missed run was due (08:41 UTC, the planned schedule), and Settings → System warns once the newest copy is more than 26 hours old ([alerts](../alerts.md#how-alerts-reach-people), [runbook](../runbooks/backup-restore.md#who-is-told-when-it-fails)). The monthly copy is the first successful run of each month, so a missed 1st is covered the next run. Environment variables are uploaded only when they change; the job keeps their fingerprint in an unlocked `state/` folder. Encryption is optional ([ADR-0014](0014-backups-encrypted-only-with-a-key.md)): without `BACKUP_AGE_PUBLIC_KEY` the job stores a plain export, with its sign-in tables emptied, and does not save the environment variables; adding the key turns encryption, and the `env/` copy, on.
