# Incident response

For anything that puts production records or accounts at risk: an account taken over, a leaked secret, records shown to the wrong Flight Program, a bad release, lost or damaged data, a vulnerable dependency, a lost device. The **incident lead** is whoever administers the production Convex deployment. Vulnerability reports arrive as [SECURITY.md](../../SECURITY.md) describes.

Keep a timeline from the first minute, in UTC: what you saw, what you did, when.

## Severity

| Level | Means                                                                              | Examples                                                                                                                                                                                                                                                                                                                                                                                                         | Start                                                  |
| ----- | ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| SEV1  | Records exposed, changed or lost beyond one account, or control of production lost | A system administrator account, or the Convex, Cloudflare or GitHub account, taken over; a production deploy key, the sign-in token key (`JWT_PRIVATE_KEY`), the backup private key, or (for copies made without a backup key, ADR-0014) the R2 token or the Cloudflare login leaked; one Flight Program's records shown to another; production data lost or corrupted; the site serving code we did not publish | At once; tell the organization contact within the hour |
| SEV2  | One account or a lower-impact secret compromised, or the app unusable              | A pilot's or mechanic's account taken over; a Dropbox, R2, Resend or Ask AI provider key leaked; an AI tool token leaked; an administrator's device lost; a release that stops work; a High or Critical dependency advisory reachable in production                                                                                                                                                              | The same day                                           |
| SEV3  | Contained, or a weakness with no sign of use                                       | A credible vulnerability report; a lost pilot device with a screen lock; an advisory not reachable in production                                                                                                                                                                                                                                                                                                 | The next business day                                  |

When unsure, pick the higher level; lower it when the facts allow.

## First 15 minutes: contain

1. Start the timeline in the incident notes, which the incident lead keeps privately ([Evidence to keep](#evidence-to-keep)), never in a public issue or the repository.
2. Set the severity.
3. Contain with the matching playbook. The fastest controls:
   - one account: a system administrator disables it (Administration → Users → the user's **Edit access** → untick **Account active** → **Save user**), which ends all its sessions; for a system administrator's own account, another system administrator does it;
   - a leaked secret: revoke it at its source ([Leaked secret](#leaked-secret));
   - a leaked AI tool token: its owner revokes it in Settings, or a system administrator disables the account, or turns off **Allow MCP connections** ([Leaked AI tool token](#leaked-ai-tool-token));
   - a bad website release: roll back in Cloudflare ([Bad deploy](#bad-deploy));
   - further deploys: GitHub → Actions → **Deploy an install** → **···** → **Disable workflow**, and the same for any workflow that calls it, so nothing deploys meanwhile. A deploy run by hand also needs CI to have passed for the commit. Staging's automatic deploys also stop while the repository variable `STAGING_ENABLED` is not `true` ([installs](installs.md#the-staging-install)).
4. Keep the evidence: GitHub → Actions → **Nightly backup** → **Run workflow** makes a copy that the R2 lock rules keep for 90 days ([Evidence to keep](#evidence-to-keep)).
5. Notify as [Who to notify](#who-to-notify) says for the level.

Contain without editing or deleting production data or change-log rows: records are append-only ([ADR-0005](../adr/0005-audit-log-protection-by-access-and-backups.md)). Answer a wrong record with a correction; repair outside the app only as [Production database access](database-access.md) allows.

Rehearse a way to take the whole app offline (for example pausing a preview deployment in the Convex dashboard) before relying on it.

## Suspected account compromise

Signs: a sign-in or a change the user did not make; many recent rows in the `authRateLimits` table.

1. **Disable the user.** A system administrator: Administration → Users → the user's **Edit access** → untick **Account active** → **Save user**. Today this (`convex/admin.ts` `updateUser`, `convex/accountGuards.ts` `endSessions`, `convex/auth.ts`):
   - deletes every session and refresh token of the user. Every app function checks the session, so each of their devices loses access at its next request, although the last access token it holds (valid up to an hour) is not revoked as such;
   - refuses every later sign-in before a session is made;
   - revokes every AI tool token of the user ([Leaked AI tool token](#leaked-ai-tool-token));
   - writes `user.permissions_changed` and `user.sessions_ended` (with the number of sessions and of tokens revoked) to the change log;
   - makes a device that next connects with the app open delete its cached snapshot and kept manuals. Its pending entries stay.

   It does not wipe a device that stays offline (the cached snapshot opens until 7 days after that device's sign-in). The snapshot holds no file links, and a link already issued stops working after five minutes ([file links](../file-links.md)).

   Flight Program administrators cannot disable accounts: removing the user from their program cuts that program's access but leaves the sessions. Call a system administrator.

   No system administrator can disable their own account ("You cannot remove your own system administrator access. Ask another administrator to make this change."), so when a system administrator's own account is compromised, another system administrator disables it. The app also will not disable the last active system administrator ("Keep at least one active administrator."). If that administrator is the only one, they instead use **Reset password** on their own account, which ends every session of the account, the intruder's and their own included; they sign in again with the new password. If they cannot sign in, use [Break-glass administrator access](break-glass-admin.md).

2. **Read the sign-in log and the change log.** User events have no Flight Program: a system administrator sees them in **Change history** with **Unassigned records** chosen in the Flight Program switcher, as "User · signed in" (with the method), "User · password reset" and "User · permissions changed". For one user's full trail, the Convex administrator filters the `audit` table in the Convex dashboard (Data; looking is not an edit): `entityUuid` equal to the user's `_id` (from `users`) for events about them, `actorId` equal to it for everything they did. `at` is the time in milliseconds, UTC.
3. **Judge the damage.** The change log records writes, not reads: assume the intruder saw everything the account's groups allowed. For a system administrator account, also check what it created or changed in users, groups, Settings → System and each program's Aircraft Spruce account. Answer each wrong record with a correction and a reason.
4. **Recover.** Confirm who the person is out of band, then use **Reset password** on their row and give them the new one over a channel other than their email. Tick **Account active** again; old sessions do not come back.

The sign-in log records the method and time, not the IP address or device.

## Leaked secret

1. Revoke or replace the secret at its source (table below), then update where it is stored.
2. Ask the provider's audit or access log what the secret was used for.
3. After changing a Convex environment variable, update the kept copy of `CREDENTIALS_ENCRYPTION_KEY` if that was the one changed, and, while backup encryption is on, run the Nightly backup by hand so `env/` holds the new set ([backup runbook](backup-restore.md#when-an-environment-variable-changes)). The old value stays in older `env/` copies; that is harmless once it is revoked.

Convex commands run with the production deploy key in the shell only: `read -rs CONVEX_DEPLOY_KEY && export CONVEX_DEPLOY_KEY` before, `unset CONVEX_DEPLOY_KEY` after.

| Secret                                                                     | Where it lives                                                                                                  | A holder can                                                                                                                                                                                                                                              | Rotate                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `CONVEX_DEPLOY_KEY`                                                        | The install's GitHub environment                                                                                | Push functions, and through them read and write all data; read and change every Convex variable                                                                                                                                                           | Convex dashboard → Production → Settings → URL & Deploy Key: generate a key, replace the GitHub secret, delete the old key. Treat the Convex variables below as leaked, look for pushes or variable changes you did not make, and run **Deploy an install** for the install from `main`                                                                                                                                                                                        |
| `CONVEX_BACKUP_DEPLOY_KEY`                                                 | GitHub `backups` environment                                                                                    | Export all data and files, and run internal mutations. It cannot deploy or read variables                                                                                                                                                                 | As above, in the `backups` environment, with only the backup key's permissions; then run the Nightly backup by hand                                                                                                                                                                                                                                                                                                                                                            |
| `JWT_PRIVATE_KEY`, `JWKS`                                                  | Convex variables; R2 `env/` only while backup encryption is on                                                  | Sign access tokens (the app's session check also needs a live session id)                                                                                                                                                                                 | `npx convex env remove JWT_PRIVATE_KEY`, `npx convex env remove JWKS`, then `SITE_URL=https://app.example.com npm run setup:auth`, which makes both and keeps the other keys; without `SITE_URL` it keeps the address already set. Old tokens stop working; sessions refresh onto the new key                                                                                                                                                                                  |
| `CREDENTIALS_ENCRYPTION_KEY`, `CREDENTIALS_ENCRYPTION_KEYS`                | Convex variables; a kept copy (recommended); R2 `env/` only while backup encryption is on                       | Decrypt the saved FAA, Geoapify, Aircraft Spruce, Resend and Ask AI credentials in any copy of the data                                                                                                                                                   | [Rotating the key](credentials-key.md#rotating-the-key), then replace those credentials with each provider                                                                                                                                                                                                                                                                                                                                                                     |
| Resend API key                                                             | Sealed in the database (Settings → System → Email sending), or `RESEND_API_KEY` until a key is saved there      | Send email from the verified domain                                                                                                                                                                                                                       | Resend: create a key, enter it under Settings → System → Email sending (a test email goes to you first), delete the old key; remove `RESEND_API_KEY` if it is still set                                                                                                                                                                                                                                                                                                        |
| FAA DRS key, Geoapify key, Aircraft Spruce login                           | Sealed in the database (Settings → System, Settings → Flight Program), or `FAA_DRS_API_KEY`, `GEOAPIFY_API_KEY` | Use those services as the program                                                                                                                                                                                                                         | Replace with the provider, then save the new value in Settings (or the variable)                                                                                                                                                                                                                                                                                                                                                                                               |
| Ask AI provider key                                                        | Sealed in the database (Settings → System → Ask AI)                                                             | Ask the provider's models questions at the customer's expense, up to the provider account's own limits (the monthly cap in Settings does not stop someone who holds the key itself)                                                                       | At the provider: create a new key and delete the old one, then save the new key under Settings → System → Ask AI; compare the provider's usage page with the month's spend in Settings for calls the app did not make. Switch Ask AI off meanwhile (changing its provider, API address, model or key does the same): a question already running stops when the call it is making ends, and that call finishes, so deleting the old key at the provider is what ends it at once |
| `CLOUDFLARE_API_TOKEN`                                                     | The install's GitHub environment                                                                                | Publish any website in the install's Cloudflare account                                                                                                                                                                                                   | Cloudflare → Manage Account → Account API Tokens (or My Profile → API Tokens): roll or delete it, make a new one with only the permissions a deploy needs, replace the GitHub secret. In `npx wrangler deployments list --name <worker name>`, look for versions without a `main` commit tag; roll back, or redeploy                                                                                                                                                           |
| R2 token (`R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`)                      | GitHub `backups` environment                                                                                    | Read every backup: for copies made without a backup key (ADR-0014) that is every record, user, password hash and file (not sessions), so treat a leak as SEV1. Also add objects and change `state/`; the lock rules stop it deleting or replacing backups | Cloudflare → R2 → API tokens: a new token with object read and write on the backup bucket only, replace both secrets, delete the old token, run the Nightly backup by hand                                                                                                                                                                                                                                                                                                     |
| Backup private key (`age`), while backup encryption is on (ADR-0014)       | A password manager and a sealed copy ([To turn encryption on](backup-restore.md#to-turn-encryption-on))         | Decrypt every backup made with it, including the `monthly/` copies kept forever                                                                                                                                                                           | [Changing the backup key](backup-restore.md#changing-the-backup-key). Existing backups are locked and stay readable with the leaked key: treat it as exposure of all records to date (SEV1)                                                                                                                                                                                                                                                                                    |
| Dropbox (`DROPBOX_APP_KEY`, `DROPBOX_APP_SECRET`, `DROPBOX_REFRESH_TOKEN`) | GitHub `backups` environment                                                                                    | Read, add and delete the readable workbooks: names, emails, costs and change history                                                                                                                                                                      | Dropbox App Console → the app → **Settings**: regenerate the app secret, which stops the refresh token; repeat [steps 2 and 3](dropbox-records-copy.md#2-get-a-refresh-token). Review who the folder is shared with                                                                                                                                                                                                                                                            |
| Setup code                                                                 | Only the customer, on their own device; the install holds its fingerprint's hashes until the claim              | Claim the install as its first system administrator, while setup is open and unclaimed                                                                                                                                                                    | Before a claim: the customer makes a new code and First-time setup opens setup with its fingerprint, which retires the old one. After someone else's claim: [An install claimed by someone else](../install-setup.md#an-install-claimed-by-someone-else)                                                                                                                                                                                                                       |
| `VENDOR_SENTRY_AUTH_TOKEN`                                                 | GitHub repository secret, the vendor's                                                                          | Upload source maps and releases to the vendor's Sentry project, which every install reports to, and read its errors (no app data)                                                                                                                         | Sentry → Settings → Auth Tokens: revoke it, create a new one, and replace the secret ([monitoring](monitoring.md))                                                                                                                                                                                                                                                                                                                                                             |
| `BACKUP_HEARTBEAT_URL`                                                     | GitHub `backups` environment                                                                                    | Send fake "backup succeeded" pings, hiding a missed backup from the alert                                                                                                                                                                                 | Better Stack → the heartbeat: delete it and create a new one; replace the secret ([monitoring](monitoring.md))                                                                                                                                                                                                                                                                                                                                                                 |
| A maintainer's GitHub login or token                                       | GitHub                                                                                                          | Change `main` and run **Deploy an install** on it; with admin rights, change environments and secrets                                                                                                                                                     | Revoke the token or sessions; review the organization audit log and recent commits on `main`                                                                                                                                                                                                                                                                                                                                                                                   |

No command ends every user's sessions at once. After a signing-key leak, rotation is the fix; to end sessions as well, reset or disable users one by one.

## Leaked AI tool token

A personal access token (`amr_pat_` and 43 characters, [ADR-0025](../adr/0025-read-only-mcp-server-with-personal-access-tokens.md)) lets whoever holds it read, through `POST /mcp`, what its owner can read in the Flight Program the owner has selected. It cannot write. It needs no sign-in and lasts 90 days, so it is SEV2 for one person's token. Free text comes back as typed, contact details included, so ask the owner what the tool was allowed to read.

1. **Revoke it.** The owner opens Settings → My account → **AI tool connections (MCP)** and chooses **Revoke…** beside it; it stops at its next request. The page shows each token's name and last use (written at most every 15 minutes), not the token, which no one can read again.
2. **If the owner cannot, or the token is not known:** a system administrator disables the account or uses **Reset password** on it. Either revokes every token of that person (the change-log row, `user.sessions_ended` or `user.password_reset`, carries `mcpTokensRevoked`), and re-enabling the account does not bring them back.
3. **Many tokens, or no way to tell which:** a system administrator turns off Settings → System → **Allow MCP connections**. Every request is refused (403) while it is off, but no token is revoked, so this buys time only. To end every token, the Convex administrator runs `npx convex run --prod mcpTokens:revokeAll` (with the deploy key set as the section above says); people then create new ones. It writes `mcp.tokens.revoked_all` with the count.
4. **Find where it leaked** (a chat, a document, a ticket, a shared computer) and remove it there. The server writes no log of requests, so the use cannot be reconstructed: ask the owner for what the tool answered, and ask the tool's provider for its own history if the owner agrees.
5. **Read the trail.** User events have no Flight Program, so a system administrator sees them in Change history with **Unassigned records** chosen: `user.mcp_token_created` and `user.mcp_token_revoked` carry the token's name and the owner, never the token; `mcp.settings.updated` carries the switch before and after. The `audit` table in the Convex dashboard holds the same rows.

A token cannot be found by reading a backup: the database holds only a hash, which signs no one in ([ADR-0014](../adr/0014-backups-encrypted-only-with-a-key.md)). After a restore, revoke every token as [Real restore](backup-restore.md#real-restore-production) says.

## Cross-tenant data exposure

A member of one Flight Program saw or changed another program's records, or an owner view showed more than its whitelist. The server enforces every permission ([CONTEXT.md](../../CONTEXT.md) §5), so this is a server bug or a wrong permission group: SEV1.

1. **Wrong group or bug?** Check the user's permission groups (Administration → Users). A group opened to all aircraft by mistake is fixed in the app; then go to step 4.
2. **Contain a bug.** Disable any account that used it on purpose. Find the release that brought it (the reporter's steps, the **Deploy an install** runs) and revert it on `main` (pull request, CI, then **Deploy an install** for each install). Rolling back the website alone does not help: the data comes from Convex functions, which have no rollback.
3. **Prove the fix**: a `convex-test` case that crosses programs and fails before the fix, then the fix, then deploy.
4. **Find the extent.** Writes: Change history in each program, or the `audit` table filtered by `programUuid` and `actorId`. Reads are not logged: assume everything the faulty path returned was seen, from the release that brought it to the fix.
5. **Correct** wrong writes with corrections in the right program. Never re-tag or delete change-log rows.
6. **Notify** the affected program's Flight Program administrators and the organization contact; they decide whether to tell the people whose data was exposed.

## Bad deploy

1. Stop further deploys: Actions → **Deploy an install** → **···** → **Disable workflow**, and the same for any workflow that calls it.
2. **Screens broken**: roll the install's website back. Cloudflare dashboard → Workers & Pages → the install's Worker (its `workerName`) → **Deployments** → the previous version (its tag is the commit's first 12 characters) → **Rollback**, or:

   ```sh
   npx wrangler deployments list --name <worker name>
   npx wrangler rollback <version-id> --name <worker name> --message "Reason"
   ```

   Installed apps show the update prompt; **Reload now** loads the older version. If the newer release raised the install config's `schemaVersion`, a device that stored its config finds that copy invalid on the older release: it fetches `/config.json` again when online, and shows **Time to connect.** until then.

3. **Data or functions broken**: Convex has no rollback. Revert the commit on `main` with a pull request; when CI is green, enable **Deploy an install** and run it from `main` for each install. If the reverted schema rejects documents the newer code wrote, write a forward fix instead.

   Once an install has stored a flight with a custom flight type, it cannot roll back past the release that stores the type of operation as text: the older schema refuses that flight. Write a forward fix.

4. If data was damaged, go on to [Data loss or corruption](#data-loss-or-corruption).
5. Enable **Deploy an install**, and any workflow that calls it, again once `main` is good.

## Data loss or corruption

Records are append-only: a wrong entry is answered with a correction, never by editing history. The signed aircraft logbooks stay the maintenance record ([ADR-0004](../adr/0004-logbook-generator-and-status-record-system.md)).

1. Ask users to stop entering records for the affected aircraft or program.
2. Keep the damaged state: Convex dashboard → Backups → **Backup now** (with file storage), and run the Nightly backup by hand.
3. Only a few records wrong: correct each in the app, with a reason. Stop here.
4. Otherwise restore, following [Real restore](backup-restore.md#real-restore-production): the Convex dashboard for the last 7 days, R2 for anything older. A restore replaces everything written since its snapshot, so first list those entries (Change history, the step 2 backup) to enter them again.
5. Pending entries still on devices sync after the restore; flights that no longer match the aircraft counters wait for administrator review. Entries that had synced after the snapshot are gone and must be entered again.
6. Record the restore with `audit:recordManualEntry` ([how](database-access.md#recording-the-hand-written-change-log-entry)).
7. Check the status records of each affected aircraft against its logbooks.

### Stored flight-type list cannot be read

Users report that new flights, flight reviews and changes to **Flight types** fail with "Something went wrong. Try again, and tell an administrator if it keeps happening.", and entries wait in the Sync center. Error tracking does not show the cause: the Convex dashboard → Logs shows `The stored flightType setting, version <N>, cannot be read.` Queued flights wait unchanged on each device; nothing is lost.

1. Rebuild the whole list. Start from the newest readable row of `flightTypeVersions` (Convex dashboard → Data; read only, never edit a row), then apply the later `flightType.*` entries in Change history (family "Organization and system settings"). Keep every type the list ever had, retiring the ones not in use: stored and queued flights name their type by its label.
2. Save it, with `version` the damaged row's version and `list` the list's JSON as a string. The example shows the shape with one type only: replace it with the whole list from step 1.

   ```sh
   npx convex run --prod flightTypes:repair '{
     "list": "{\"types\":[{\"id\":\"private-91\",\"label\":\"Private (Part 91)\",\"retired\":false}],\"defaultId\":\"private-91\"}",
     "version": <N>,
     "reason": "Issue #NN: rebuilt from the change log"
   }'
   ```

   The repair writes its own change-log entry (`flightType.repaired`, by the system, with the reason), so no hand-written entry is needed. It refuses a list that breaks the list rules, a stale `version`, or a newest stored list that can still be read (change that one under **Flight types**, which retires a type and never deletes it), writing nothing.

3. Ask users to retry their waiting entries from the Sync center.

## Vulnerable dependency

1. **Where does it run?** `npm audit` lists advisories and `npm ls <package>` shows what pulls it in. Code reached from `src/` ships to browsers, from `convex/` runs on Convex; the rest is build and test tooling. `wrangler` and `esbuild` are pinned in `package.json`, so Dependabot covers them; the gitleaks version pinned in `ci.yml` is not, so raise it by hand.
2. **Is it reachable?** Is the vulnerable code called, with input an outsider controls?
3. **Fix** on a branch: the Dependabot pull request, or `npm install <package>@<fixed version>`. Run `npm run check` and `npm run test:e2e`, and for the auth library the auth `convex-test` suites. Merge, and once CI has passed run **Deploy an install** from `main` for each install.
4. **No fix yet**: turn off the feature that reaches it if you can, and record the decision in the incident notes.
5. Look in the change log for unexpected entries while it was exposed.

## Lost or stolen device

On the device: the cached snapshot of the user's active Flight Program, in browser storage, with aircraft, records, change log, costs and members; pending entries; kept manuals. The app opens the snapshot without a password until 7 days after the user signed in on that device. After that it refuses to open it, but the data stays in browser storage until the app next connects.

1. Ask which device and account, when they last signed in on it, whether it has a screen lock, and what was not synced.
2. End the account's sessions: a system administrator resets the user's password (Administration → Users → the user's **Reset password**), so the user can carry on elsewhere. Disable the user instead if the person is the risk. Either way the device can no longer load data or sync, and if it connects with the app open, the app deletes the cached snapshot and kept manuals. Either also revokes the user's AI tool tokens, which a lost computer may hold ([Leaked AI tool token](#leaked-ai-tool-token)).
3. Use the device's own remote lock or erase (Apple Find My, Google Find My Device, or the program's device management, if any).
4. Ask the user to enter again anything that had not synced.
5. Severity: SEV2 for an administrator's device or one without a screen lock, otherwise SEV3. Tell the user's Flight Program administrator.

## Evidence to keep

Incident notes, and the evidence below, are kept privately by the incident lead: never in a public issue, the repository or any shared place. Write no passwords, keys or tokens into them.

- **The timeline**, in UTC.
- **A locked backup**: run the Nightly backup by hand; the R2 lock rules keep it for 90 days. For longer, the incident lead downloads the backup file and keeps it privately with the incident notes.
- **The change log**: never edited, and in every backup. Note the rows that matter (time, action, actor id).
- **Convex function logs**: dashboard → Logs. Copy the lines you need at once.
- **GitHub**: the run logs of the **Deploy an install** and backup runs involved, and the organization audit log.
- **Cloudflare**: `npx wrangler deployments list --name <worker name>`, and the account audit log.
- **Provider logs** for a leaked secret.
- **Messages** from the reporter or users.

Detection relies on the [monitoring](monitoring.md) checks, failed-workflow emails, the daily digest and users.

## Who to notify

The people are the roles in this table. Record who fills each role, and how to reach them, privately, with the incident notes, never in the repository.

| Role                                                                        | When                                                                                  |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Incident lead                                                               | Every incident                                                                        |
| Deputy, when the lead cannot be reached                                     | After 1 hour without an answer                                                        |
| Organization contact                                                        | SEV1 within the hour; SEV2 the same day                                               |
| Reader of the security reporting address ([SECURITY.md](../../SECURITY.md)) | Every report: acknowledge within 3 business days, triage within 10                    |
| Flight Program administrators of affected programs (Administration → Users) | When their program's records or members are affected                                  |
| Affected users                                                              | When their account or data was exposed; the organization contact decides, with advice |
| Legal or insurance adviser                                                  | A SEV1 that exposed personal data                                                     |
| Providers' support (Convex, Cloudflare, GitHub, Dropbox, Resend)            | When their service was the way in, or must act                                        |

## After the incident

Within 5 business days the incident lead writes a blameless review, kept with the incident notes, with no personal data and no secrets:

- what happened and its impact: which accounts and records, for how long;
- the timeline, in UTC;
- the cause, asking "why" until you reach something you can change;
- what went well and what did not;
- actions, each with an owner and a date, including fixes to this runbook.

Rotate any break-glass credential that was used ([break-glass runbook](break-glass-admin.md#rotate-after-use)), and enable **Deploy an install** again if it was disabled.
