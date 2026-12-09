---
status: accepted
date: 2026-11-20
---

# Off-site backups are encrypted only when a backup key is set

> Changes [ADR-0008](0008-daily-backups-off-site-90-days-monthly-forever.md) ("Encryption" and the environment-variables row). Everything else in ADR-0008 stands, except that backups run by hand until the install pipeline exists: 90 days daily, monthly forever, the lock rules, the freshness alarm and the rehearsals.

**Without a backup key, the backup job stores its copies unencrypted instead of refusing to run. Anyone holding the R2 keys or the Cloudflare login can read every record, user, password hash and file in such a copy, but cannot sign in with a copied session.**

The backup job used to refuse to run without the age public key `BACKUP_AGE_PUBLIC_KEY`, so an install without a key pair made no off-site backup at all. A working backup was chosen over none, with encryption one secret away; whoever runs an install without a key must know what a copy holds.

## What a copy holds

The whole Convex export with its uploaded files: every aircraft record and the change log; users' names, emails and certificate numbers; licence and certificate copies and other attachments; sign-in password hashes (`authAccounts`); users' Web Push subscriptions (`pushSubscriptions`), which cannot be used to send alerts without the VAPID private key, an environment variable that is not in the export; the saved FAA, Geoapify, Aircraft Spruce and Ask AI credentials, which stay sealed with `CREDENTIALS_ENCRYPTION_KEY` (that key is not in the export); and Ask AI's usage totals for each month, Flight Program and person (calls, tokens and dollars, never a question or an answer). It also holds the AI tool connections of [ADR-0025](0025-read-only-mcp-server-with-personal-access-tokens.md): the SHA-256 hash, name and dates of each personal access token (`mcpTokens`, never the token) and the one row that holds the system administrator's switch (`mcpSettings`).

**Left out of an unencrypted copy**: the rows of the Convex Auth tables that let someone sign in with a copy. `authSessions` (live sessions), `authRefreshTokens` (a refresh token is its row id joined to its session id, so a copied row is a working token), `authVerificationCodes` (sign-in and password-reset codes) and `authVerifiers` (OAuth sign-in verifiers) are kept in the ZIP but emptied, `documents.jsonl` and `generated_schema.jsonl` alike, before it is hashed and uploaded. A plain run fails, uploading nothing, if one of those four is missing from the export or if it holds any other `auth*` table (at the top level or in a component) than those four, `authAccounts` and `authRateLimits`: a new auth table must be judged before a plain copy carries it. `users` and `authAccounts` stay: a restore needs them, and a password hash lets nobody sign in without cracking it. `authRateLimits` stays too; it holds no credential. `mcpTokens` is not a sign-in table and stays: a token is 256 random bits and the endpoint hashes what it is sent, so a copied hash can be neither reversed nor presented. A restore can still bring back a token that was revoked after the copy, so the restore runbook ends every token with `mcpTokens:revokeAll`. After restoring an unencrypted copy everyone must sign in again, which is harmless. An encrypted copy keeps the full export.

## How it works

- With `BACKUP_AGE_PUBLIC_KEY` **unset or empty**, the job uploads the ZIP as it is. The names say so: `records-<time>.unencrypted.zip` and `records-<time>.unencrypted.manifest.json`. The manifest has `"encrypted": false`, a `notice` starting `NOT ENCRYPTED` and `signInRecordsRemoved` naming the emptied tables and why, and the job summary's heading ends `NOT ENCRYPTED` and names them too. The SHA-256 check, lock rules, prefixes, heartbeat and failure behaviour are unchanged.
- **The environment variables are not saved** without a key. They hold `CREDENTIALS_ENCRYPTION_KEY`, `JWT_PRIVATE_KEY` and `JWKS`, and were only ever stored encrypted; nothing that was encrypted before is now stored in plain text. `env/` and `state/` are not touched.
- **To turn encryption on**, add the secret ([runbook](../runbooks/backup-restore.md#to-turn-encryption-on)). The next run encrypts its copy and saves `env/` at once. A value that is set but is not an age public key fails the run; it is never read as "unencrypted".

## Consequences

- Anyone holding the R2 API token or the Cloudflare login can read every record, user, email, certificate number, licence copy, password hash and file in every copy made without a key, but cannot sign in with a copied session: the session and token rows are emptied.
- Password hashes can be attacked offline; the 15-character minimum slows that, it does not stop it. A cracked password signs that person in. A token hash cannot be attacked that way: there is no short secret to guess.
- Copies are locked: `daily/` for 90 days and `monthly/` forever. Turning encryption on later does not encrypt or remove copies already made, so every unencrypted monthly copy stays readable for good.
- After losing the Convex account, a restore has no saved environment variables: administrators re-enter the saved FAA, Geoapify, Aircraft Spruce and Ask AI credentials, and new sign-in keys are made with `npm run setup:auth`. Keeping a copy of `CREDENTIALS_ENCRYPTION_KEY` in a password manager avoids the first.
- The bucket must stay private: no public access, no `r2.dev` address and no custom domain on it. The job only reads and writes objects with the R2 token; it never changes the bucket's access.
- While copies are made without a key, leaking the R2 token or the Cloudflare login exposes all records to date (SEV1 in the [incident response runbook](../runbooks/incident-response.md)).
- If a key is later added and then removed, copies silently go back to unencrypted: no separate switch is needed. The summary heading (`NOT ENCRYPTED`), a warning in the run, the object names and the manifest say so.
- An install without a backup key has no age key pair to make, store, escrow or rehearse.

## Considered options

- **Keep encryption required**: no backup runs until a key pair exists and is escrowed. Rejected: an install without a key pair would have no off-site backup at all, and a working backup, with encryption one secret away, is better than none.
