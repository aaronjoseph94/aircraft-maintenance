# What everyone must know

[Handbook](../README.md)

The few rules that matter most, by who you are. Each links to the page with the detail. How to do each task is in the user guide, [Using the app](../../wiki/Home.md).

## Everyone

- **Records are corrected, never edited.** A change to a completed record is a correction with a reason, added to the change log. The original stays ([how it works](../2-how-it-works/how-it-works.md#the-change-log-appended-never-edited)).
- **The paper logbook is the signed record.** The app keeps the status records and writes logbook wording for signature; it is not the signature ([ADR-0004](../../adr/0004-logbook-generator-and-status-record-system.md)). Paper logbooks run beside the app for the first year.
- **Decimals use a point.** "2342,5" is refused, so a slip can't be saved as ten times too much ([features](../../features-by-role.md#details-worth-knowing-before-you-enter-data)).
- **Signing out clears the device.** Your copy, unsynced entries and photos, drafts and kept manuals are deleted. If anything hasn't synced, it asks first: **Stay signed in** or **Delete and sign out** ([offline](../../offline.md#signing-out-and-shared-devices)).
- **Your phone or tablet needs a screen lock.** The app keeps a readable copy of the program on it for seven days ([offline](../../offline.md#signing-out-and-shared-devices)).
- **Sign-in lasts seven days.** Then sign in again; pending entries wait and sync after ([offline](../../offline.md#installing-the-app-and-working-offline)).
- **Passwords are 15 to 128 characters.** Ten wrong tries in an hour lock the account; one try returns every 6 minutes, and a system administrator's reset clears it at once.
- **A half-filled form asks before closing.** Save before you tap **Reload now** for a new version.
- **Two people saving one record:** the second sees "This record was changed by someone else. Review the differences." and chooses ([offline](../../offline.md#when-two-people-change-the-same-record)).
- **A copied file link stops working after five minutes.** Open the file again from the app ([file links](../../file-links.md)).

### If the app is down

| You see                                   | Do this                                                                                                                                                                            |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No connection, or the app won't load data | Pilots keep logging flights and problem reports; they wait in the **Sync center** and send themselves later                                                                        |
| **Your workspace could not be opened.**   | **Try again**, or **View the copy on this device**. Tell your Flight Program administrator if it keeps happening ([offline](../../offline.md#when-the-workspace-cannot-be-opened)) |
| **Something went wrong.**                 | Reload. Tell your administrator what you were doing                                                                                                                                |
| The website doesn't open at all           | An installed app still opens from the device. Tell your administrator; they tell the install's administrator                                                                       |

## Pilots

- **Check the starting Hobbs and tach** on the flight form against the aircraft before you start.
- **A grounded aircraft is refused** at the dispatch gate. Maintenance on that aircraft or an administrator can record an override with a reason; the items stay open, and administrators and maintenance are alerted ([ADR-0022](../../adr/0022-maintenance-may-override-a-grounded-aircraft.md)).
- **A flight over 24 hours waits for review.** So does a flight that no longer fits the aircraft (it changed since you started, readings lower than the counter, a backdated time). Nothing is lost; an administrator accepts or rejects it ([offline](../../offline.md#flights-held-for-review)).
- **Several legs offline on one aircraft are fine.** They are sent oldest first and accepted in order.
- **Watch the Sync center.** An entry marked **Needs attention** was refused; use **Edit and retry** ([offline](../../offline.md#pending-entries-and-the-sync-center)).
- **Report every problem** with **Report a problem**, also offline. A grounding report grounds the aircraft and alerts maintenance.
- **Keep the manuals you need offline** with **Keep on this device**, and check they open in airplane mode ([reference library](../../reference-library.md#keep-on-this-device)).
- **Photograph the paper logbook line** for each flight while paper logbooks are kept ([logbook photos](../../logbook-photos.md)).

## Mechanics and inspectors

- **Signoffs are internal work tracking**, not return to service. The signed logbook entry is the record ([job cards](../../task-cards.md)).
- **Technician signoff first.** Where a card requires an inspection signoff, a different person gives it, and needs an approved mechanic certificate.
- **Nobody approves their own certificate,** administrators included. A new or changed certificate waits for another administrator ([user certifications](../../user-certifications.md)).
- **Editing a signed card's content or adding evidence clears its signoffs.** So does setting it back to Draft. The cleared signoffs stay in the change log.
- **Close-out confirms the readings** and records inspection compliance in one step. A closed work order keeps its close-out; fix a mistake with **Save correction** and a reason ([work orders](../../work-orders.md#correcting-a-closed-order)).
- **An overdue item grounds the aircraft.** A usage limit at 0 remaining is overdue; a calendar limit is overdue the day after its due date ([due soon and overdue](../../maintenance-workflows.md#due-soon-and-overdue)).
- **Older records** (more than 3 months closed) are behind **Load older** and need a connection ([history paging](../2-how-it-works/how-it-works.md#history-paging-and-the-3-month-window)).

## Administrators

- **Accounts are created by administrators.** There is no self sign-up or self-service reset. Only a system administrator resets passwords or disables accounts ([ADR-0002](../../adr/0002-administrator-provisioned-accounts.md)).
- **Confirm who is asking** before a password reset, by phone or in person, and give the new password another way than their email.
- **Review held flights promptly.** Their hours count only once accepted.
- **Approve certificates** for others; you can't approve your own.
- **One member may hold 200 open problem reports** (or 512 KiB of text). You are alerted at half; resolve or defer to clear it ([maintenance workflows](../../maintenance-workflows.md)).
- **Keep expiring dates current:** insurance, registration, keys. They alert from 60 days out ([alerts](../../alerts.md)).
- **Do the monthly paper check** while paper logbooks are kept ([paper check](../../reconciliation.md)).
- **When someone leaves,** a system administrator disables the account; that ends every session at once.
- **A lost device:** a system administrator resets that user's password; lock or erase the device remotely if you can; tell your administrator, who tells the vendor ([incident runbook](../../runbooks/incident-response.md#lost-or-stolen-device)).
- **Transfers between programs** are for system administrators, need a reason, and leave cost records with the program that paid ([Flight Program access](../../flight-program-access.md#explicit-transfers)).

## Aircraft owners

- **Your view is read-only** and shows recorded status only. It is not a maintenance release ([owner portal](../../wiki/Owner-Portal.md)).
- **Owners** see their aircraft's status records, current Form 337 copies and recent completed work.
- **Someone who needs to read a whole Flight Program** is added to a group with real permissions, such as Observers. There is no board view: a board group saved before it was retired gives nothing ([Administration](../../wiki/Administration.md#retired-board-groups)).
- **Questions about a record** go to the Flight Program administrator; owners cannot correct it.

## The install's administrator

- **Never edit production data directly,** except a restore or a written repair, recorded at once with `audit:recordManualEntry`. Never touch a change-log row ([database access](../../runbooks/database-access.md)).
- **Secrets never go in the repository.** A leaked secret is rotated first ([incident runbook](../../runbooks/incident-response.md#leaked-secret)).
- **Run the backup regularly, and rehearse a restore** ([backup runbook](../../runbooks/backup-restore.md#quarterly-restore-rehearsal)). Read failure emails.
- **Dated renewals:** each deploy renews `security.txt`'s `Expires`, less than a year ahead; renew the FAA DRS key before its expiry date, if one is set up.

## The vendor

- **A release reaches a customer only through Deploy an install.** It deploys CI's release build of the newest commit on `main` to one install. Run by hand for a customer install, it needs green CI and asks you to confirm a Convex backup, so take one first. Merging alone deploys no customer install.
- **Convex can't roll back.** Revert on `main` and run **Deploy an install** from `main` for each install; the website rolls back in Cloudflare.
- **After any restore, and after a deploy that adds derived columns or keys, run the three migrations** (`backfillHistoryColumns`, `rebuildRecordNumbers`, `rebuildCostLedger`) until each returns `missing: 0`; then `reconcileCostLedger` must return `differing: 0`. After a restore, also run `flightTotals:reconcile`. If it lists any aircraft, change nothing and do not go live: keep its output and send it to the vendor, who must look at it first ([deployment guide](../../deployment.md#one-off-steps-for-deployments-with-older-data)).
- **Never reconnect Cloudflare's own Git build.** Only the GitHub workflow **Deploy an install** publishes an install's website.
- **Follow [CONSTRAINTS.md](../../../CONSTRAINTS.md)** and run `npm run check` and `npm run test:e2e` before a change ships.
