# Break-glass administrator access

How system administrator access comes back when no administrator can sign in. Any system administrator can reset another's password or restore their access, so with several administrators this is unlikely. It uses only what the app and Convex offer today; what is missing is marked "Gap:". If an intruder may be involved, run [incident response](incident-response.md) alongside this.

## What exists today

- Any system administrator can reset another's password, clear a lock or restore access in Administration → Users.
- **Change password** in Settings → My account needs a signed-in session and the current password, so it is no way back for an administrator who is locked out or has forgotten theirs; that is a reset by another administrator, or break-glass.
- Every account signs in with a password, the only sign-in method ([ADR-0015](../adr/0015-remove-google-and-microsoft-sign-in.md)); no outside identity provider can lock anyone out.
- 10 failed password sign-ins within an hour lock an account; one attempt returns every 6 minutes, and a system administrator's **Reset password** clears the lock at once. Anyone who knows the email can cause a lock.
- The app will not disable or demote the last active system administrator ("Keep at least one active administrator."), and no system administrator can disable or demote their own account ("You cannot remove your own system administrator access. Ask another administrator to make this change."): another administrator does it.
- The one-time setup code ([Install setup](../install-setup.md)) creates the first administrator only on an install with no account. Once any account exists, opening setup stops with "This install already has accounts; setup stays closed.", so it cannot recover production.
- One command resets a password from outside the app: `breakGlass:resetAdministratorPassword`, run with the deploy key ([below](#reset-with-the-deploy-key)). It resets only an active system administrator's password, signs that account out everywhere and records the reset in the change log as `deploy`. No command restores administrator rights. The auth library's internal store, which the deploy key can also run, refuses to create an administrator and refuses to set any password unless a system administrator is signed in, so it is not a way round either audited reset.
- `admin:unauditedAdministrators` lists every active system administrator whose newest flag change is not an audited grant, as a direct table edit leaves them. Run it after any repair below.
- The Convex account's administrator can edit production data in the Convex dashboard. That is a direct edit: allowed only as a repair the app cannot make, and recorded in the change log ([Production database access](database-access.md)).
- **The deploy key is a root credential.** Whoever holds it, and anyone signed in to the Convex dashboard, can still write any table directly (a dashboard edit, `convex import`) with no change-log row. The checks above close the auth library's route, not a stolen deploy key: keep the key where only the deploy steps read it, and rotate it after any doubt ([incident response](incident-response.md)).

## The break-glass account

No separate account: the break-glass administrator is a named person's own system administrator account, kept active and a **Global administrator (all aircraft and settings)**; each [test](#test-twice-a-year) checks it. Choose someone other than the Convex account's administrator, and record who it is privately, not in the repository.

## When no administrator can sign in

Start at the first row that fits.

| Situation                                            | Do this                                                                                                                                                               |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| An administrator is locked out after failed sign-ins | Another system administrator resets their password. If there is none, stop trying and wait: one attempt returns every 6 minutes and the lock is gone within the hour. |
| An administrator forgot their password               | Another system administrator resets it.                                                                                                                               |
| No other administrator can sign in                   | [Use the break-glass account](#use-the-break-glass-account).                                                                                                          |
| Nobody can sign in to any account                    | [Reset with the deploy key](#reset-with-the-deploy-key).                                                                                                              |
| The break-glass account fails too                    | [Repair in the Convex dashboard](#repair-in-the-convex-dashboard).                                                                                                    |

### Use the break-glass account

The break-glass administrator, with their own account:

1. Sign in at <https://app.example.com> on a device you control.
2. Restore access in Administration → Users: **Reset password** on the administrator's row (it also clears a lock and ends their sessions), or their **Edit access** to tick **Account active** or **Global administrator**. Give a new password over a channel other than their email.
3. Note what you did in the incident timeline. The change log already holds the sign-in and every change.

### Repair in the Convex dashboard

The last resort, by the Convex account's administrator.

1. Sign in to the Convex dashboard. If you cannot, use the Convex account's recovery.
2. Write down the problem and the exact change, in an issue or the incident timeline ([direct edits](database-access.md#direct-edits-to-production-data-are-banned)).
3. Take a backup: Convex dashboard → Backups → **Backup now**, and note its time.
4. Make the smallest edit, in Production → Data. Copy each document's JSON before you change it.
   - **Locked only**: no edit. Wait an hour. If the lock keeps coming back, someone is guessing: run [incident response](incident-response.md#suspected-account-compromise).
   - **Someone can still sign in**: in `users`, open the active account of a person who can still sign in and set `isAdmin` to `true`. That person signs in and resets the administrator's password in Administration. The restored administrator then signs in and unticks **Global administrator** on that person's account ([Rotate after use](#rotate-after-use), step 2); nobody can untick their own, and the change log records it.
   - **An administrator was disabled**: set `active` to `true` on their `users` document. Their sessions ended when they were disabled; they sign in again.
   - **Nobody can sign in to any account**: no dashboard edit. The dashboard cannot set a password (`authAccounts` holds only its hash), so [reset with the deploy key](#reset-with-the-deploy-key). If the administrator was disabled, set `active` to `true` first, as above. Never edit `authAccounts`.

5. As soon as your own administrator account works again, record the edit with it (`actorEmail` must be your own active system administrator account; [details](database-access.md#recording-the-hand-written-change-log-entry)):

   ```sh
   npx convex run --prod audit:recordManualEntry '{
     "actorEmail": "<your administrator email>",
     "reason": "Break-glass: no system administrator could sign in (incident YYYY-MM-DD)",
     "description": "Set isAdmin to true on users <_id> in the Convex dashboard.",
     "entityUuid": "<_id of the user changed>",
     "before": { "isAdmin": false },
     "after": { "isAdmin": true }
   }'
   ```

6. Run `npx convex run --prod admin:unauditedAdministrators`. It lists the account you made an administrator with `"grantedBy": "manual_entry"` once step 5 records it, and with `"none"` before. Any other account it lists: see [its answers](#reset-with-the-deploy-key) (step 4).
7. [Rotate after use](#rotate-after-use).

### Reset with the deploy key

When nobody can sign in to any account, by the Convex account's administrator or the holder of the production deploy key. It resets an active system administrator's password, signs that account out on every device, clears a lock, and records `user.password_reset` in the change log as `deploy`, with no password or hash in the row.

1. Write down the problem in an issue or the incident timeline.
2. Choose the administrator and a new password: 15 or more characters, not a common one, and not containing their email.
3. On a machine only you are signed in to, from a shell signed in to the Convex account or holding the deploy key in `CONVEX_DEPLOY_KEY`, run this. `read -rs` keeps the password off the screen and out of the shell history, and `JSON.stringify` escapes it. While the command runs, the password is in its arguments, which any other user of the machine can read (`ps`):

   ```sh
   read -rs NEW_PASSWORD && export NEW_PASSWORD
   npx convex run --prod breakGlass:resetAdministratorPassword "$(node -e '
     process.stdout.write(JSON.stringify({
       email: process.argv[1],
       password: process.env.NEW_PASSWORD,
     }))' '<administrator email>')"
   unset NEW_PASSWORD
   ```

   It changes nothing and says why for an email with no account ("No account signs in with this email."), an account that is not an active system administrator ("This account is not an active system administrator.") or a password the rules refuse.

4. Run the unaudited-administrator check:

   ```sh
   npx convex run --prod admin:unauditedAdministrators
   ```

   It prints `[]` when the newest change to every active system administrator's flag is an audited grant: the setup-code claim or Administration. Each account it lists has a `grantedBy`:
   - `"none"`: made an administrator by a direct table write, or promoted that way after a demotion. Find out who made it and why, and if nobody can say, remove the rights in Administration and run [incident response](incident-response.md#suspected-account-compromise).
   - `"manual_entry"`: granted by a dashboard repair that someone recorded by hand. Check the entry against the incident it names.
   - `"not_checked"`: the account has too many group-change rows to read in one check. Review its rows in the change log by hand.

5. Give the administrator the new password over a channel other than their email. They sign in; the change log under **Unassigned records** shows the reset.
6. You still know their password, so once signed in the restored administrator resets it to one only they know: Administration → Users, **Reset password** on their own row. That reset is in the change log too and ends their sessions, so they sign in again with the new password.
7. If you made a deploy key for this, delete it in the Convex dashboard. Then [rotate after use](#rotate-after-use).

This is not a defence against a stolen deploy key: whoever holds it can write any table directly with no change-log row. It replaces the one gap that left a single forgotten password with no supported way back.

## Rotate after use

After a dashboard repair or a Convex recovery:

1. If you used the Convex account's recovery, set up new recovery details and keep them as before.
2. Remove administrator rights given in a dashboard repair, in the app: the restored administrator opens **Edit access** on the promoted person's account and unticks **Global administrator**. The promoted person cannot untick it on their own account.

The break-glass account is a person's own account: using it needs no rotation. If its password was shared or written down during the incident, they change it.

## Test twice a year

Do it during two quarterly restore rehearsals six months apart ([backup runbook](backup-restore.md#quarterly-restore-rehearsal)), with the break-glass administrator.

1. The break-glass administrator signs in with their own account and opens Administration. In Administration → Users their account shows as active and a Global administrator.
2. Check the Convex account's administrator can sign in to the Convex dashboard, and its recovery details are where they were recorded.
3. In the rehearsal's scratch deployment, never production, practise the repair in the Convex dashboard (the app refuses this change to your own account): set `isAdmin` to `false` on your own restored account, check Administration disappears after reloading, set it back to `true`, then record it with `npx convex run --deployment <scratch> audit:recordManualEntry` as in [the repair](#repair-in-the-convex-dashboard), step 5.
4. Log it:

| Date | Break-glass sign-in worked | Convex sign-in and codes checked | Repair practised | By  |
| ---- | -------------------------- | -------------------------------- | ---------------- | --- |
|      |                            |                                  |                  |     |
