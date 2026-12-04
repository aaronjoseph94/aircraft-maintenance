# Records time zone

> **In short:** the server keeps the install's dates (overdue, record numbers' years, board quarters, export dates) on one records time zone, adopted from the deployment (US Eastern, `America/New_York`, by default) until a system administrator saves one. A change needs a reason, is kept in the change log and applies from then on; nothing already recorded is re-dated.

<img src="images/records-time-zone.png" alt="Settings, Records time zone in the demo: Eastern Time (America/New_York) set by Alex Morgan, a time zone select, a Reason for the change field and a Change time zone button" width="720">

The records time zone is the calendar the server keeps the install's dates
on. The server runs in UTC, where the date turns in the evening across the
Americas, so it needs a zone to know which day it is where the records are
kept.

## What it decides

- When a calendar limit is overdue in alert emails and push messages: from
  the day after its due date, in this zone ([Alerts](alerts.md)).
- The year in new work order and job card numbers (`WO-2026-0001`,
  `TC-2026-0001`).
- The quarters on the board view.
- The date exports count due dates from: the records package, the status
  sheet, and the board view with its summary PDF. Each names that date and
  zone ("Statuses as of 2026-12-01, Central Time (America/Chicago)",
  "Prepared 1 Dec 2026, Central Time (America/Chicago)") and lists the zone's
  changes: the status sheet the newest 10, the board summary the newest 3 at
  the foot of every page. The cost report's CSV names the zone and lists
  every change the device knows in rows after its Total row, so its header
  is unchanged.
- The FAA key's renewal date: a key cannot be used on that date.
- The days of the change-log summary when an older app sends no period.
- When the daily jobs run: the FAA AD check from about 05:00 and the alert
  digest from about 08:00 on this zone's clock ([Alerts](alerts.md)).

Other screens and forms keep the device's own date. Records-package times stay in
UTC.

## Changing it

Only system administrators change the zone, in **Settings → Organization →
Records time zone** (`/settings#records-time-zone`), and each save needs a
reason. The reason is shown to everyone, owners and board members included,
on About these records and on exports. The picker offers the recommended US
zones and UTC first, then every other zone, each under its current IANA name
(`Asia/Kolkata`, not `Asia/Calcutta`). A change asks first, says when the daily
alert digest then comes, and says when it moves today's date or the year of
new work order and job card numbers. Saves
are online only: offline the block reads "Reconnect to change."
The zone must be on the list: an IANA name such as `America/Chicago`, or
`UTC`. Offsets (`+05:00`), abbreviations (`EST`), wrong case
(`america/chicago`) and aliases outside IANA's areas (`US/Central`) are
refused with "Choose a time zone from the list."

Saving the zone already in force confirms it (**Keep this time zone**, shown
only while the zone is unconfirmed). Once it is confirmed, saving it
again is refused with "The records time zone is already America/Chicago."

Each save is a new version of the setting with one change-log row, in the
"Organization and system settings" family
([ADR-0019](adr/0019-records-time-zone.md)). The row names the zone before
and after, where the old zone came from, who saved it and why. Nothing is
patched or deleted. A save made after someone else's is refused with the
stale-save message, so the form reloads first.

A change applies from the moment it is saved. Nothing recorded is re-dated or
renumbered:

- Issued work order and job card numbers keep their year. Near 31 December,
  new numbers can move to the other year, and a number is never used twice.
- Saving a zone runs the urgent alert check at once. A zone further east can
  make an item overdue at that moment.

## Before a zone is saved

Until a version is stored, the server uses the deployment's
`RECORDS_TIME_ZONE` variable, or US Eastern (`America/New_York`) when it is
unset or not a time zone Intl knows.

**Adoption** stores the zone the server is already using as the first
version, unconfirmed, saved by "the system", so the install's calendar is on
record before anyone chooses one. It runs only while no version exists, and
never moves a date. Its change-log row is a `recordsTimeZone.adopted` row
whose "before" is the variable as set, with source `deployment` (`default`
when the default applied), and whose "after" is the stored name:

| `RECORDS_TIME_ZONE`                                         | Stored                                                | Reason                                                      |
| ----------------------------------------------------------- | ----------------------------------------------------- | ----------------------------------------------------------- |
| A name on the list (`America/Chicago`)                      | That name                                             | Adopted from the deployment's RECORDS_TIME_ZONE setting.    |
| An older id or wrong case (`US/Central`, `america/chicago`) | The current IANA name (`America/Chicago`)             | Adopted from the deployment's RECORDS_TIME_ZONE setting.    |
| A renamed zone's older id (`Asia/Calcutta`, `Europe/Kiev`)  | The current IANA name (`Asia/Kolkata`, `Europe/Kyiv`) | Adopted from the deployment's RECORDS_TIME_ZONE setting.    |
| Unset                                                       | `America/New_York`                                    | Adopted the default; RECORDS_TIME_ZONE was not set.         |
| Not a zone Intl knows (`Nowhere/Special`)                   | `America/New_York`                                    | Adopted the default; RECORDS_TIME_ZONE was not a time zone. |
| An alias of UTC (`Etc/UTC`, `Etc/GMT`, `GMT`)               | `UTC`                                                 | Adopted from the deployment's RECORDS_TIME_ZONE setting.    |
| An offset or abbreviation (`+05:30`, `Etc/GMT+5`, `EST`)    | Nothing                                               | None: no version or change-log row is written.              |

For example, `US/Central` is adopted as `America/Chicago` with "before"
`{ timeZone: "US/Central", source: "deployment" }`. An offset or
abbreviation is not adopted: the server logs that the variable cannot be
stored, without its value, and keeps using it until a system administrator
saves a zone. Settings then asks an administrator to choose one.

The hourly records-day tick (`recordsDay:tick`) runs adoption before it
plans the day's jobs, so a new install's zone is on record within an hour of
its first deploy. An offset or abbreviation is logged once a records date,
with the alert digest, not every hour. An operator can also run it at once
with `npx convex run recordsTimeZone:adopt`, which does nothing once a
version exists.

## A damaged version

If the newest stored version cannot be read, the server logs the setting and
version, never its contents, once per server instance
(`Stored setting cannot be read.` with
`{ key: "recordsTimeZone", version }`), and uses the deployment's zone as
above. A
system administrator's next save replaces it. That change-log row has no
"before", so the damaged contents are never copied into the log.

Settings says "The saved records time zone cannot be read; using <zone>.
Save a time zone to repair it."

## Who sees it

Every signed-in view, owners and board members included, reads the zone, where
it comes from and its changes on About these records: newest first, each with
its time in UTC, who saved it and why. A device whose clock is on another
offset is told, for example "Emails judge dates in Central Time
(America/Chicago); this device is on Pacific Time."
