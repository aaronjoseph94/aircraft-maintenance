# Technical FAQ

[Handbook](../README.md)

Questions an install's administrator asks about running the app. Questions from pilots and mechanics about using it are in the user guide: its [FAQ](../../wiki/FAQ.md) and [Troubleshooting](../../wiki/Troubleshooting.md).

## Records

**Why can't I edit a record?**
Completed records are FAA maintenance and status records. A change is a **correction**: a new entry with a reason, and the original stays. No code edits or deletes a change-log row ([how it works](../2-how-it-works/how-it-works.md#the-change-log-appended-never-edited), [ADR-0005](../../adr/0005-audit-log-protection-by-access-and-backups.md)).

**Is the app the legal maintenance record?**
No. It keeps the six status records of 14 CFR 91.417(a)(2) and writes unsigned logbook wording. The signed logbook entry is the record ([ADR-0004](../../adr/0004-logbook-generator-and-status-record-system.md)).

**How do we give an FAA inspector or a buyer the records?**
**Export records package** on the aircraft: one ZIP with every record, the change log and files ([records package](../../records-export.md)).

**Why don't I see older flights or work orders?**
The workspace keeps three months of closed history (six of flights). Use **Load older**, online ([how it works](../2-how-it-works/how-it-works.md#history-paging-and-the-3-month-window)).

**Can a record be deleted?**
No. Records are kept for the life of the aircraft (14 CFR 91.417(b)(2)); old ones are archived and hidden.

## Releases

The vendor deploys releases to each install.

**Why did Deploy an install say "is not the newest commit on main"?**
It only moves an install forward: it deploys only the newest commit on `main`. A re-run of an older run names an older commit, so a run by hand stops with that message; a run another workflow started deploys nothing and says the commit was superseded. Run **Deploy an install** again from `main` once CI has passed for the newest commit. Nothing is wrong.

**How do I undo a bad release?**
Screens: roll the website back in Cloudflare, instantly. Data or functions: Convex can't roll back, so revert the commit on `main` and run **Deploy an install** from `main` for each install to release the revert ([bad deploy](../../runbooks/incident-response.md#bad-deploy)).

**Do I need to run anything after a deploy?**
Normally no. A release that needs a one-off command names it in its pull request and in the deployment guide ([deployment](../../deployment.md#one-off-steps-for-deployments-with-older-data)). After a release that adds derived columns or keys, and after any restore, run the three history migrations until each returns `missing: 0`, then `reconcileCostLedger` until it returns `differing: 0`, as the same section of the deployment guide lists. After a restore, also run `flightTotals:reconcile`. If it lists any aircraft, change nothing and do not go live: keep its output and send it to the vendor, who must look at it first.

**Deploy an install refused the settings or the Content-Security-Policy. Why?**
Its step **Write the install's files** checks `INSTALL_SETTINGS` and pins the policy from `public/_headers` to the install's own hosts. It stops before anything is deployed when a Convex or Sentry address cannot be named exactly in the policy (plain http, a port, a wildcard or an IP address), or when the release's policy has lost a wildcard it pins. The message names the field or the source. Check settings before a deploy as the deployment guide's [Deployment](../../deployment.md#deployment) shows.

## Outages

**What if Convex is down?**
Nobody can sign in, load data or sync. Installed apps still open their copy: pilots keep logging flights and problem reports, which wait in the Sync center and send themselves later. Everything else waits. Check [Convex status](https://status.convex.dev) and the install's own uptime monitor, if one is set up ([monitoring](../../runbooks/monitoring.md)). If Convex lost the data, restore from a backup ([backup runbook](../../runbooks/backup-restore.md#real-restore-production)). Convex's own backups go back 7 days; the off-site copies in R2 go back further.

**What if Cloudflare is down?**
The website doesn't load for new visits. Installed apps open from their cache and still reach Convex, so they keep working.

**What if GitHub is down?**
No CI, no deploys and no backups while it is down. Production keeps running.

**What if a backup fails?**
When a run fails, GitHub emails whoever started it, the install's uptime monitor alerts on the missed heartbeat if one is set up, and system administrators with the daily digest on get "Off-site backups" in the next one. Running it again is always safe ([backup runbook](../../runbooks/backup-restore.md#when-a-backup-run-fails)).

## People and access

**How do I add an administrator?**
In the app, a system administrator: Administration → Users → **Add user** or **Edit access**. For one program, tick a group that is a Flight Program administrator group, such as **Program managers**. For a system administrator, tick **Global administrator (all aircraft and settings)** ([Flight Program access](../../flight-program-access.md)). Convex dashboard access is different: only the named administrators that [runbook](../../runbooks/database-access.md) describes hold it.

**Someone is locked out.**
Ten wrong passwords in an hour lock the account; it clears within the hour. A system administrator's **Reset password** clears it at once and ends their sessions.

**No administrator can sign in.**
Any system administrator can reset another's access. If none of them can sign in, follow the [break-glass runbook](../../runbooks/break-glass-admin.md).

**What happens to a lost phone's data?**
The copy is readable for seven days from sign-in if the phone is unlocked. Reset the user's password and remote-erase the phone ([incident runbook](../../runbooks/incident-response.md#lost-or-stolen-device)).

## Money and the long run

**How much does it cost to run?**
Mostly the Convex plan (Convex Pro, about $25 a month). At 20 years of a six-aircraft fleet, an estimated $25 to $40 a month, depending mostly on uploaded files.

**How long will it last?**
The load test held 20 years of a six-aircraft fleet: every load and save succeeded, including accepting a held flight from the oldest year once its replay was bounded. At that rate the main limit is about a hundred years away ([capacity and limits](../2-how-it-works/capacity-and-limits.md)). What wears out sooner is the software around it: the sign-in library, Node versions and keys need about one to two hours a quarter.

**Could we move off Convex?**
Yes, but it is a rewrite of `convex/`. The business rules in `src/domain` and the exported data would carry over.

**Are the backups encrypted?**
Yes, with `age`, when the `BACKUP_AGE_PUBLIC_KEY` secret is set ([ADR-0014](../../adr/0014-backups-encrypted-only-with-a-key.md)). The copies go to a private, locked R2 bucket ([backup runbook](../../runbooks/backup-restore.md)).
