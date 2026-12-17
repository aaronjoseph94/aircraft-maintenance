# Glossary

Maintenance-records and operations tracker for an FAA-regulated operator's aircraft. It holds the records a US operator must keep under 14 CFR Part 91 and the day-to-day work that produces them. Sharpen terms with `/domain-modeling` as decisions land. Terms are alphabetical within each section.

The app's **Glossary** page and its term tips explain these words, and the aviation abbreviations on screen, for readers outside aviation. Their plain-language text lives in `src/domain/glossaryTerms.ts`; keep it consistent with the meanings here. The handbook's glossary page (`docs/handbook/1-start-here/glossary.md`) is a copy of this file from the first section on, and a test keeps the two the same.

## Access

**Accent color**:
One of six preset colors a system administrator chooses for buttons, links and charts in the app; never used for status, in PDFs or in email.

**Administration**:
The screen that decides who can do what: users, permission groups and aircraft access.

**Certificate approval**:
A Flight Program administrator's or system administrator's check of a certificate a member filed or changed, under **Administration → Users**. Until it is approved the certificate is not printed on records, not offered under **Use saved certification** and does not allow an inspection signoff; nobody approves their own.

**Flight Program**:
The organization unit that owns aircraft, inventory locations, stock and memberships. The first access boundary: every record belongs to exactly one, or is unassigned.
_Avoid_: tenant, organization, customer (the install's one organization contains its Flight Programs)

**Flight Program administrator**:
A member whose group grants management of an entire Flight Program, its people included: they create its accounts, change members' access to it and edit its permission groups. Purchasing and its messages call the same role an "inventory administrator"; there is no separate inventory permission. Members with maintenance permission in the program also work its inventory (stock, locations and vendors), but purchase orders, costs, low-stock alerts, saving addresses and changing a lot's unit cost stay with administrators.

**Getting started**:
The list on a system administrator's overview, and in Settings → Organization, of the steps a new install still needs: organization details, the records time zone, email sending, the privacy notice and terms of use, the first Flight Program, people in permission groups, the first aircraft and off-site backups. Each step is checked from the server's facts when the list opens, never ticked off and stored, and offline there is no list. Hiding it hides it for every administrator of the install; Settings → Organization shows it again.
_Avoid_: onboarding, checklist, first-run checklist (a **Checklist** is an aircraft's)

**Membership**:
A user's belonging to a Flight Program through at least one permission group.
_Avoid_: account (for the belonging), seat

**Organization**:
The customer an install serves, as Settings → Organization records it: name, short name, address and contact, website, and an optional operator certificate number. One per install; its Flight Programs are divisions of it.

**Permission group**:
A named bundle of permissions (read, flight, discrepancy, resolve, maintenance, See flight tracking) over all or selected aircraft of one Flight Program.
_Avoid_: role

**Retired board group**:
A permission group saved with the board flag before the board view was retired (ADR-0026). It grants nothing, whatever permissions it lists, and can only be deleted; a member whose only group it is belongs to no Flight Program.
_Avoid_: board group (as a live kind), observer group

**Settings**:
The screen that changes how the app behaves, from your own account, your alerts and this device to a Flight Program's details, the organization's install-wide settings and the system's integration keys, each section shown only to those allowed to change it.

**System administrator**:
The account kind that manages every Flight Program, user and group, and the only one that sees unassigned records, creates programs, resets passwords and disables accounts.
_Avoid_: superuser, root

**Unassigned records**:
Aircraft, locations or components with no owning Flight Program; visible only to system administrators.

## Aircraft and flying

**Aircraft**:
A registered airframe owned by one Flight Program, carrying Hobbs, tach, total time, cycle and landing counters.

**Aircraft setup**:
Loading an aircraft's existing history in one guided pass: identity and baseline readings, installed components, inspections with their last-done values and AD compliance, from CSV templates, with a dry run before the inspection and AD rows are saved.
_Avoid_: onboarding, initial load, migration

**Aircraft status**:
The computed level of an aircraft, airworthy, due soon or grounded, together with the reasons that produced it. Screens show **Setup incomplete** in place of airworthy or due soon while the aircraft's setup has gaps.

**Conflict review**:
An administrator's decision on a held flight, opened with **Review** in the flight log: accept it, with corrections if needed, or reject it. Totals are not changed until then, and both decisions keep the original values in the change log.

**Deferral**:
Postponement of a discrepancy under a Minimum Equipment List (MEL) item and category, or as inoperative equipment under 14 CFR 91.213(d), with placard text. An MEL deferral has a repair deadline counted from the day the defect was found, not the day it was deferred; once that passes, the aircraft is grounded again.

**Discrepancy**:
A reported defect on an aircraft, open until resolved; a deferred one stays open. A problem report raises one.
_Avoid_: squawk, issue, defect (in records)

**Dispatch gate**:
The check that blocks releasing a grounded aircraft for a flight, unless someone with maintenance permission on that aircraft or an administrator of its program records a dispatch override; the server checks the same rule when an entry syncs. A flight whose aircraft was grounded only by problems reported after it began is not refused: it can still be logged and is held for conflict review ("The aircraft was grounded during this flight.").

**Dispatch override**:
A recorded, reasoned decision to fly despite the dispatch gate, made by someone with maintenance permission on the aircraft or an administrator of its program. The flight keeps who, when, the reason and the grounding items, which stay open; administrators and maintenance are alerted. Shown as "Grounding overridden".

**Flight**:
A logged flight with starting and ending meter readings; the unit of usage that advances aircraft counters.

**Flight tracking**:
Where an aircraft was last reported and where a finished flight went, from the paid tracking provider the customer chooses (FlightAware AeroAPI, AirNav Radar, or Flightradar24 for positions only). Off until a system administrator enters the customer's key and switches it on; each paid call starts from a person's request, under the monthly budget. A cross-check, never the record: it never changes a logged flight.
_Avoid_: live tracking, flight following

**Flight type**:
One entry in the install's list of types of operation, which the flight form calls **Type of operation** and system administrators keep under **Settings → Organization**. A flight stores its type's name, so a type is retired, never deleted or renamed: flights logged or queued with it keep it, and new flights no longer offer it. To fix a spelling, add the corrected type and retire the old one.
_Avoid_: operation type, category

**Held flight**:
A synced flight the server stored with the status **Needs review** instead of applying it, because the aircraft moved on after the entry was started, the flight starts at or before a counter change (predates a counter change), it starts at or before the aircraft's latest flight (backdated or duplicate-time), a reading is lower than the current counter or more than 24 hours past it, the start is more than a year before the clock (a logbook import is exempt), or the aircraft was grounded during the flight. A start before 17 December 1903 is refused instead. Its hours, landings and cycles wait for an administrator's review. Accepted, a flight dated before a counter change adds nothing to the counters that change set: when it set the time source reading, total time, hour-based inspection due points and component time leave out the flight's hours; when it set the landings or cycles, those totals leave out its landings or cycles.
_Avoid_: rejected flight, failed sync

**OK to fly**:
The one-line verdict on an aircraft card and detail: "Not OK to fly" exactly when the aircraft is grounded (the dispatch gate would refuse a flight), otherwise "OK to fly", with the single most important reason.
_Avoid_: cleared, released

**Outbox**:
The device's store of pending entries, sent oldest first when the app is online and connected and the seven-day offline window has not run out. Only flights and problem reports wait in it; every other change needs a connection.
_Avoid_: queue (in user-facing text)

**Pending entry**:
A flight or discrepancy recorded offline and waiting in the outbox to sync, listed in the Sync center. A user's later pending flight on an aircraft starts from the readings and version their earlier pending flights on it will leave, so the legs sync in order.
_Avoid_: queued operation (in user-facing text), draft

**Problem report**:
How a pilot or other member raises a discrepancy: **Report a problem**, or the flight form's "Any problem observed during this flight?". Once saved, the report is the discrepancy, so the two words name one record: the screens say "problem" for the act of reporting and "discrepancy" for the record (the Discrepancies list, the Sync center, deferrals and work orders). A report made without a connection is a pending entry until it syncs.
_Avoid_: squawk, issue, defect report

**Setup incomplete** (aircraft status):
The status shown for an aircraft that is not grounded while any step of its aircraft setup holds no data (baseline readings, an installed component, an inspection schedule, an AD with its applicability decided). The missing steps are its reasons. It never reads as airworthy, but it does not ground the aircraft or close the dispatch gate. Also the label of a component added from a template that still waits for its serial and readings.

**Sync center**:
The screen that lists the signed-in user's pending entries, oldest first, with **Sync now** and **Export pending entries**. An entry the server refused for good stays there as **Needs attention**, with the server's reason.

**Total time**:
Aircraft time in service: the selected meter (Hobbs or tach) plus the total time adjustment.

**Tracking budget**:
The most flight tracking may spend in a month on the customer's provider account, set by a system administrator in US dollars (at most $200; $50 until it is set) and counted in the provider's own unit (US dollars for FlightAware, whole credits for AirNav and Flightradar24). Each Flight Program with aircraft gets an equal share; a lookup that would pass the budget or its program's share is refused before any call, and both reset on the 1st of the month.
_Avoid_: tracking allowance, quota

## Maintenance

**Airworthiness directive (AD)**:
An FAA-mandated action tracked per aircraft or component: applicability review, required actions, recurrence, and compliance history.

**Audit entry**:
The record of who changed what and when, with before and after state and the reason.
_Avoid_: log (bare), history (bare)

**Close-out**:
Completing a work order: applies planned component movements, freezes the recorded readings and produces the work summary.
_Avoid_: closing, completion (of the order)

**Command**:
A validated request to change records in one step, carrying a request id so that repeating it has no further effect.
_Avoid_: mutation (for the request), action, operation (reserved for offline flight and discrepancy entries)

**Compliance record**:
An append-only entry that an AD action was performed: method, date and counters, mechanic and certificate, evidence reference. Never overwritten by editing the AD; anyone with maintenance on the aircraft corrects one by appending a correction that keeps the original.

**Component**:
A serialized, time- or life-tracked part (quantity one) that is either installed on an aircraft at a position or held in inventory. It moves between the two only through a work order, applied when the order closes.
_Avoid_: part (for a tracked component), unit

**Component requirement**:
A service or life limit on a component expressed in hours, cycles or calendar time.
_Avoid_: service requirement, limit (bare)

**Correction**:
An audited change to a completed record that keeps the original and records a reason.
_Avoid_: edit, amendment, update (for a record change)

**Independent inspector**:
A signer other than the person who performed the work, required where a step demands independent inspection.
_Avoid_: RII (bare), second signer

**Inspection**:
A recurring or one-time maintenance requirement on an aircraft or one of its components, due by hours, cycles, landings or calendar, with last-compliance values.
_Avoid_: schedule (bare), check

**Inspection template**:
A reusable definition of an inspection's headers and tasks, activated onto an aircraft to create inspections.

**Job card**:
The executable card where findings, actual work, parts used, evidence and signoffs are recorded (`TC-YYYY-NNNN`, the year in the records time zone, when its number is left blank). A job card in a work order is the order's own copy of a job card template, and later template edits do not change it; a job card can also stand on its own. A new job card starts Ready, so one click signs it; its blank completion date fills itself with the records date on a save and at the technician's signoff, and a date a person entered or kept is never changed.
_Avoid_: task card

**Job card template**:
A job card kept on an inspection, component requirement or discrepancy, outside any work order, as reusable instructions, notes and required parts. It is never worked or signed: adding its source to a work order copies it into the order as a job card.
_Avoid_: task template, task card

**Logbook entry**:
Generated text or unsigned PDF of the record 14 CFR 43.9 or 43.11 requires for completed work, produced for signature in the aircraft's logbook. The signed logbook, not the app, is the maintenance record.
_Avoid_: log entry, record (bare)

**Logbook page photo**:
A photo of the paper logbook attached to the app record it answers to: the handwritten line on a flight, or the signed page on a completed work order. Kept on the aircraft record with the Form 337 copies, never deleted, only archived with a reason.
_Avoid_: attachment (for the photo), scan, image (bare)

**Overdue**:
A maintenance limit that has been reached. A usage limit (hours, cycles or landings) is reached at 0 remaining, because the next flight would exceed it; a calendar limit stays valid through the end of its due date, so it is due soon on that date and overdue from the next day. An overdue inspection, component requirement or AD action grounds the aircraft. Component screens label a usage limit at exactly 0 "Due now" and one beyond it "Past due"; both are overdue.
_Avoid_: expired (for maintenance limits; stock expires)

**Record numbers**:
The rows that hold the work order and job card numbers in use, so a save finds the next free `WO-YYYY-NNNN` or `TC-YYYY-NNNN` without reading every record. `migrations:rebuildRecordNumbers` rebuilds them after a restore.
_Avoid_: counter, sequence

**Records package**:
The on-demand ZIP of everything the app holds for one aircraft: the status sheet, flights, discrepancies, work orders with their frozen logbook entries, AD compliance history, components, Form 337 copies and the change log, as a printable PDF, one CSV per table and the stored files. For an FAA inspector (14 CFR 91.417(c)), a buyer (91.419) or an insurer; the signed logbooks remain the maintenance record.
_Avoid_: export bundle, dump, records dump

**Records time zone**:
The calendar the server keeps the install's dates on: when a calendar limit is overdue in alert emails, the year in new work order and job card numbers and the FAA key's renewal date. An audited setting that system administrators change with a reason; a change applies from then on and never re-dates or renumbers a record. Until one is saved, the deployment's `RECORDS_TIME_ZONE` (else US Eastern) applies; the hourly records-day tick adopts it as the first, unconfirmed version, and stores nothing for a zone with no IANA name. Screens keep the device's own date.
_Avoid_: server time, time zone (bare)

**Release statement**:
The return-to-service wording attached to completed work.

**Requested work**:
One line of a work order: a discrepancy, inspection, component requirement, AD action or free text.
_Avoid_: task (bare), item

**Signoff**:
A named person's recorded completion of a required step on a job card. Required signoffs gate completion.
_Avoid_: approval, sign-off, check-off

**Stale save**:
A save refused because the record changed since the form loaded it: someone else saved in between. Nothing is overwritten silently; the user reviews every field either person changed and keeps their changes (only the fields they changed are saved on top of the current record, and only when the two saves can be combined), uses the saved record, or cancels.
_Avoid_: conflict, collision, race, version mismatch

**Status record**:
One of the six permanent records 14 CFR 91.417(a)(2) requires an operator to keep and transfer with the aircraft: total time in service, life-limited part status, time since overhaul, inspection status, AD compliance status, and Form 337 copies. The app is the system of record for them.
_Avoid_: permanent record, aircraft history

**Summary**:
The tab of Change history that shows the Weekly summary, beside **Change log**; only Flight Program administrators see it.

**Weekly summary**:
The Flight Program administrator's review of a period of the change log: entries counted by person and action family, and the notable events (dispatch overrides, permission and account changes, archives, corrections). On screen it is the **Summary** tab. A period with more change log than one request can read (3 MiB) is cut short, and the summary says so.
_Avoid_: audit report, activity digest

**Work order**:
A numbered container (`WO-YYYY-NNNN`, the year in the records time zone) of requested work on one aircraft, opened with a snapshot of aircraft readings and finished by close-out.
_Avoid_: WO (in prose), job, ticket

## Parts and purchasing

**Core return**:
Return of a removed unit to a vendor for credit after an exchange.

**Inventory location**:
A storage place owned by a Flight Program, with optional shelf, bin or room.
_Avoid_: warehouse, store

**Parts request**:
An internal request for parts or for a repair, raised against an aircraft or work and tracked to fulfilment.

**Purchase order**:
An order to a vendor with line items, attachments and receipt tracking.
_Avoid_: PO (in prose), order (bare)

**Purchasing keys**:
The lookup rows a parts request or purchase order is found by: the request ids in its history, the components its lines repair, the requests an order line is allocated to and an active recurring list's aircraft. A purchasing save reads only the records these keys name; `migrations:backfillHistoryColumns` fills them for older records.

**Shelf life**:
The expiry date after which a stock item may not be used.

**Stock item**:
A quantity-tracked part or supply at an inventory location.
_Avoid_: inventory (for one item), SKU

**Vendor**:
A supplier or repair station from which parts or services are bought.
_Avoid_: supplier

## Operations

**Alert**:
An in-app notice about due or overdue maintenance, expiring dates, documents to review, grounding overrides and, for administrators, low stock, optionally emailed as a daily digest; the urgent ones also go out at once.
_Avoid_: notification, reminder

**Ask AI**:
The sidebar behind the speech-bubble button in the top bar. It searches the records on the device as a person types and, once a system administrator has switched it on with the customer's own provider key, sends a typed question and the record details needed to answer it to that provider. Read only: seven read tools over the person's own scoped snapshot, plain-text answers, nothing stored, 20 questions an hour and 100 a day for each person and a monthly cap (ADR-0024). It is never the record and never decides that an aircraft may fly.
_Avoid_: chatbot

**Checklist**:
A ForeFlight-compatible aircraft checklist set with normal, abnormal and emergency categories; progress is personal.

**Cost**:
A recorded expense attributed to an aircraft, work order or purchase.

**Cost ledger**:
Each work order's labor, parts and other costs by day, for the program that paid, kept in step with every cost write. The Costs report totals from it; a nightly reconcile logs any work order whose ledger differs from its records.

**Demo mode**:
An explicitly labelled in-browser mode with fictional aircraft and data persisted locally, isolated from live data.
_Avoid_: sandbox, test mode

**Engine trend**:
A summary of one imported engine-monitor file for an aircraft, compared against limits.

**Expiring date**:
A renewal a Flight Program or the deployment must not miss (insurance, registration, a service key, another secret), with a warning window; it alerts from the window and when the date passes.
_Avoid_: reminder, expiry item, deadline

**Owner portal**:
A read-only view of an aircraft's status and due items for the aircraft's owner.

**Paper check**:
The monthly list of one aircraft's flights and completed work orders as the app recorded them, with an empty Checked column to tick against the paper logbook. A checklist for the comparison, not a record: the signed paper logbook governs.
_Avoid_: reconciliation report, audit of paper, logbook audit

**Urgent alert**:
An alert that needs action now and reaches people as soon as it arises, by email and on their devices: an aircraft grounded, an inspection or AD overdue, a component past its limit, an expiring date passed, or, for a program's administrators, one member's open problem reports reaching half their limit.
_Avoid_: notification, critical alert, immediate alert (the channel is immediate; the alert is urgent)

## Platform and safeguards

**Backup**:
A consistent snapshot of every table and uploaded file at one moment. Does not include environment variables.

**Disabled user**:
A user whose account a system administrator has switched off: every session ends at once and they cannot sign in until it is enabled again.

**Escrowed secrets**:
The encrypted copy of production environment variables (encryption and sign-in keys) kept with the backups, without which a restore cannot decrypt credentials or keep sessions. Made only while a backup key is set: they are never stored without encryption (ADR-0014).

**File link**:
A signed link to one stored file that stops working five minutes after it is issued, given only to a signed-in member who may see the record the file belongs to. Records and the offline copy hold file ids, never file links.
_Avoid_: storage URL, download link

**File sweep**:
The hourly job that finds stored files no record refers to and that are more than a day old. It only reports them until `FILE_SWEEP=delete` is set, and never reads a file stored before its first run.

**History page**:
One page of the older records the retention window leaves out, loaded newest first under **Load older**: flights, problem reports, work orders, parts requests, purchase orders, flight plans and the change log. It needs a connection.
_Avoid_: archive

**Install**:
One deployed copy of the product, for one customer or for the vendor's own use (the staging and demo installs), with its own Cloudflare site and, except the demo install, its own Convex deployment and storage. An install holds one organization and its Flight Programs; installs never share data.

**Install config**:
What an install's Worker answers at `/config.json` and each device stores: the browser's part of the install settings, plus the deploy's Sentry DSN and install id, and the icons version (`installConfigSchema`).

**Install profile**:
The install-wide settings every signed-in member reads (`installProfile.get`), kept on the device with the snapshot.
_Avoid_: install settings (the deploy-time object)

**Install settings**:
The one validated description of an install (`src/domain/installConfig.ts`): its Convex address, any extra Convex deployments kept reachable during a change, the demo mode, environment, name, Worker name, address and security contacts. It is generated into Worker variables and deploy files, and never holds a secret.

**MCP**:
Model Context Protocol, the standard an AI tool uses to read from another system. This install's server answers `POST /mcp` on the deployment's HTTP actions address with the same seven read-only tools as Ask AI, shows the token's owner only what they see, and works only while a system administrator's switch, off by default, is on (ADR-0025).
_Avoid_: AI integration

**Monthly archive**:
The first off-site copy of each month, kept forever for life-of-aircraft retention and tamper evidence.

**Off-site copy**:
A backup stored outside Convex, in the program's R2 bucket, locked against deletion for its retention period; encrypted only while a backup key is set (ADR-0014).

**Personal access token**:
The credential an AI tool presents to the **MCP** server: `amr_pat_` and 43 characters, made by a signed-in person, shown once, good for 90 days, at most 5 active for each person. Only its SHA-256 hash is stored. It has no Flight Program of its own and reads what its owner sees in the Flight Program they have selected; a password change or reset, or a disabled account, revokes it (ADR-0025).
_Avoid_: API key

**Preview deployment**:
A short-lived Convex deployment for testing a change or a restore rehearsal, deleted afterwards. Previews for each change are not set up yet.
_Avoid_: staging server

**Privacy notice**:
The install's statement of what personal information it keeps and why, which a system administrator publishes as numbered versions, each with a note saying what changed. Anyone can read the current version at `/privacy`, before or after sign-in; until one is published the page says so, and only the demo shows the shipped draft. The fixed "Error reports" section follows it.
_Avoid_: privacy policy

**Product vendor**:
The party that supplies the product and deploys its releases to each install. Not a **Vendor** in the purchasing sense.

**Production deployment**:
An install's one long-lived Convex deployment, holding its records: real ones on a customer's install, fictional ones on the staging install. Every other deployment (development, preview, scratch) holds test data or a short-lived restored copy.
_Avoid_: live server, prod database

**Restore rehearsal**:
The quarterly practice restore of a monthly archive into a scratch deployment, with recorded pass criteria.

**Retention window**:
The part of a Flight Program's history the workspace holds: open items, three months of closed records, six months of flights and the five latest completed work orders per aircraft. Inspections, ADs, components' records, checklists and templates stay complete (ADR-0013); older records load as history pages.
_Avoid_: archive, cutoff (bare)

**Setup code**:
The one-time code that creates an install's first system administrator: 25 characters the customer makes in their own browser and enters on the install's setup page within 7 days of the deploy step opening setup. Whoever deploys the install receives only its fingerprint, which cannot claim it. Once claimed, setup closes for good (ADR-0018).
_Avoid_: invite code, bootstrap password

**Sign-in lockout**:
An account refusing sign-in after 10 failed password attempts within an hour, regaining one attempt every 6 minutes; a system administrator's password reset clears it at once.

**Staging install**:
The vendor's own install, deployed after every green push to `main` once switched on (`STAGING_ENABLED`), holding fictional data only.
_Avoid_: staging server

**Terms of use**:
The install's rules for using it, which a system administrator publishes as numbered versions, as with the **Privacy notice**. Anyone can read the current version at `/terms`, before or after sign-in. "Terms" alone means the terms of use.
_Avoid_: terms of service, EULA

**Unencrypted backup**:
An off-site copy made without a backup key: stored without encryption and named `.unencrypted.zip` (ADR-0014). Its sign-in session and token rows are emptied.

**Workspace**:
What the server sends a signed-in device: the active Flight Program's records the user may see, within the retention window. The device keeps a copy, which opens offline for seven days from sign-in.
_Avoid_: snapshot (in user-facing text), dataset

## Project shorthand

**Fleet-year**:
One year of records for the size test's fleet of six aircraft; capacity is measured at 1, 3, 10 and 20 fleet-years.

**H1–H7**:
The decisions on history paging.

**MiB**:
1,048,576 bytes. Convex states its read and write limits in MiB.

**S0–S9**:
The history-paging stages, from the multi-year test fixture (S0) to the slow path left open (S9): accepting a held flight from long ago, which passed Convex's one-second limit at about 20 years until its replay was bounded.
