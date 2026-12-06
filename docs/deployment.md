# Deploying releases and running installs

> **In short.** Every install runs the same release build. CI builds it once on each push to `main`; **Deploy an install** puts it on one install's Convex deployment and Cloudflare site. This page covers deploys, the one-off data steps some releases need, known limits and the runbooks. Setting up a new customer install is in [install setup](getting-started/install-setup.md).

## Deployment

Every install runs the same release build and reads its own settings at load time ([ADR-0016](adr/0016-one-release-for-every-install-and-a-staging-install.md)). An install's website runs on Cloudflare (Workers Static Assets, configured from the template `wrangler.jsonc`, with the security headers in `public/_headers`) and its backend on Convex.

| Step             | What happens                                                                                                                                                                                                                                                                                                                                                                                  |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A push to `main` | **CI** runs the checks, the backup job's tests and the browser tests, with a dependency audit and a secret scan alongside. It builds once and keeps that build for 90 days: the site as `release-site` and its hidden source maps as `release-sourcemaps`                                                                                                                                     |
| A deploy         | **Deploy an install** deploys the newest commit on `main` to one install, named by its GitHub environment. It downloads CI's release build of that commit and checks it, writes the install's files from its settings, deploys the Convex functions (if the install has a backend), uploads the source maps to the vendor's Sentry, publishes the site to Cloudflare and checks the live site |
| A backup by hand | **Nightly backup** copies production off-site to Cloudflare R2, encrypted with `age` when a backup key is set ([ADR-0014](adr/0014-backups-encrypted-only-with-a-key.md)), plus an optional readable Excel workbook in Dropbox                                                                                                                                                                |

- **Deploy an install** runs by hand from `main`, or from a workflow that calls it with the CI run to deploy. Run by hand, it needs a green CI run for the commit (or its emergency option), and for a customer install a ticked box confirming a backup. **Deploy staging** calls it for the `staging` install after every green CI push to `main`, once the repository variable `STAGING_ENABLED` is `true`; until then it runs nothing. **Nightly backup** runs only by hand.
- **An install's GitHub environment** holds its settings: the variable `INSTALL_SETTINGS` (JSON, checked against `installSettingsSchema` in `src/domain/installConfig.ts`) and the secrets `CONVEX_DEPLOY_KEY`, `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. The vendor's security contact and Sentry DSN come from the repository variables `VENDOR_SECURITY_CONTACT` and `VENDOR_SENTRY_DSN`, never from the settings.
- **Check settings before you deploy them.** This prints the install's addresses, or the reason the deploy would refuse the settings:

  ```sh
  node scripts/install-overlay.mjs --check --kind customer \
    --vendor-contact mailto:security@vendor.example.test \
    --settings-file tests/fixtures/install-settings/customer.json
  ```

  Use `--kind vendor` for the vendor's own installs (`staging`, `demo`), and `--settings-file -` to read the settings from standard input.

- A new, empty Convex deployment needs no terminal: run the manual **First-time setup** workflow once, before its first deploy.
- Rolling back a bad release is in the incident runbook's [Bad deploy](runbooks/incident-response.md#bad-deploy).
- Only **Deploy an install** publishes a site: keep Cloudflare's own Git build disconnected; a build refuses to run there.
- Before deploying a customer install by hand, take a Convex backup (dashboard > Backups).
- Backups are encrypted with `age` when a backup key is set ([ADR-0014](adr/0014-backups-encrypted-only-with-a-key.md)). Running the backup by hand, checking it and restoring are in the [backup runbook](runbooks/backup-restore.md); `npm run test:backup` tests it without credentials.
- The settings that are set on the deployment are listed under [Settings that live on the deployment](../README.md#settings-that-live-on-the-deployment).
- Never upload `.env.*`, local backend state, or test credentials. No production deployment is performed by the setup scripts.

### One-off steps for deployments with older data

**A fresh deployment skips the first two.** Each repairs data written by earlier versions and stays documented for any deployment that holds such data. Both are safe to rerun, batch themselves and do nothing once complete.

| Run once                                      | After deploying the version that                              | Until it runs                                                                                                                                                                            |
| --------------------------------------------- | ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npx convex run memberships:backfill`         | adds the `memberships` table                                  | Flight Program member lists (pilot pickers, group-deletion reviews) show only accounts changed after the deploy. Permissions are unaffected: they still come from each user's group list |
| `npx convex run attachments:backfillAircraft` | stores the aircraft on job-card evidence and work-order files | Those older files still show: the workspace snapshot reads them through a slower fallback on every load                                                                                  |

**The history migrations apply to production too.** After a release that adds derived columns or lookup keys, and after restoring any backup, run these in order, each until it reports 0:

1. `migrations:backfillHistoryColumns`, the derived columns and lookup keys;
2. `migrations:rebuildRecordNumbers`, the work order and job card number rows;
3. `migrations:rebuildCostLedger`, the cost ledger the board and the cost report total from.

Then `migrations:reconcileCostLedger` must answer `differing: 0`. After a restore or an import, also run `flightTotals:reconcile`, which compares every aircraft's totals and flights' starting readings with a replay of its flights. If it lists any aircraft, change nothing (a counter change would hide the difference, or make the aircraft's later replays refuse), keep its output and escalate to the vendor; a non-empty result blocks going live until the vendor has looked at it. None of these changes a record or writes a change-log row. Why each exists is in [history paging](history-paging.md#before-deploying-s7).

**Once, at the release where new job cards start as Ready,** run `migrations:readyDraftJobCards` (first with `'{"dryRun": true}'` to see the count). Unlike the history migrations it changes records: it switches unsigned draft job cards on open work to Ready and writes a change-log entry for each, by System. Which cards, what it records and why it runs only once are in [job cards](task-cards.md#switching-existing-draft-job-cards-to-ready).

### Data from the original app

This product was built from an app made for a single operator. It cannot load anything that app stored, and there is no migration:

- **Devices.** The workspace, the offline outbox and sign-in sessions are kept under new browser storage names. A device that ran the original app starts empty here, and entries still waiting in its outbox are not sent.
- **Databases and backups.** The original app's retired flight-operation values are no longer valid, so this build cannot be deployed over its Convex deployment or restore its backups. The backup job also names its R2 objects and Dropbox files differently, and its Dropbox clean-up removes only files with the new names.

No customer is affected: there are no installs yet.

## Operations

### Known limits

The workspace loads a retention window of history, and older records page in ([history paging](history-paging.md), ADR-0013). Closed parts requests, purchase orders and flight plans page in too; ADs' compliance history and component movements still load whole, and Convex caps each request at 16 MiB read. At the size test's volume (six aircraft, 300 flights, 30 parts requests and 20 purchase orders a year each) an administrator's workspace reads 7.3 MiB at one year and 8.8 MiB at twenty, growing about 0.1 MiB a year, and every save stays under 3.5 MiB ([measured](history-paging.md#measured-at-20-fleet-years-s8-h5-release)). One known exception: a Weekly summary of a month or longer can say it was cut short. Accepting a held flight from long ago, which once passed Convex's one-second limit at 20 years, now replays only a window of its aircraft's flights. If the load fails, the app shows a page saying so instead of a blank screen.

### Runbooks

| When you need to                                   | Open                                                              |
| -------------------------------------------------- | ----------------------------------------------------------------- |
| Set up or change an install, staging included      | [Installs](runbooks/installs.md)                                  |
| Back up, check a backup or restore                 | [Backup and restore](runbooks/backup-restore.md)                  |
| Keep the readable Excel copy of the records        | [Dropbox records copy](runbooks/dropbox-records-copy.md)          |
| Switch on error reporting, uptime checks or alerts | [Monitoring](runbooks/monitoring.md)                              |
| See what error reports hold, or delete them        | [Error reports](error-reports.md)                                 |
| Respond to an incident                             | [Incident response](runbooks/incident-response.md)                |
| Get in when every administrator is locked out      | [Break-glass administrator access](runbooks/break-glass-admin.md) |
| Reach the production database                      | [Production database access](runbooks/database-access.md)         |
| Rotate the credential encryption key               | [Credential encryption key](runbooks/credentials-key.md)          |
| Check or stop the file sweep                       | [Unreferenced file sweep](runbooks/file-sweep.md)                 |
