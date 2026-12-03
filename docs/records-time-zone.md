# Records time zone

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
- The FAA key's renewal date: a key cannot be used on that date.
- The days of the change-log summary when an older app sends no period.

Screens and forms keep the device's own date. Records-package times stay in
UTC.

## Changing it

Only system administrators change the zone, and each save needs a reason.
The zone must be on the list: an IANA name such as `America/Chicago`, or
`UTC`. Offsets (`+05:00`), abbreviations (`EST`) and old aliases
(`US/Central`) are refused with "Choose a time zone from the list."

Saving the zone already in force confirms it. Once it is confirmed, saving it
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
unset or not a time zone.

**Adoption** stores that zone as the first version, unconfirmed, saved by
"the system", so the install's calendar is on record before anyone chooses
one. It runs only while no version exists, and its change-log row gives the
reason:

| `RECORDS_TIME_ZONE`                                      | Stored                              | Reason                                                      |
| -------------------------------------------------------- | ----------------------------------- | ----------------------------------------------------------- |
| A name on the list (`America/Chicago`)                   | That name                           | Adopted from the deployment's RECORDS_TIME_ZONE setting.    |
| An alias or wrong case (`US/Central`, `america/chicago`) | The listed name (`America/Chicago`) | Adopted from the deployment's RECORDS_TIME_ZONE setting.    |
| Unset                                                    | `America/New_York`                  | Adopted the default; RECORDS_TIME_ZONE was not set.         |
| Anything else (`Nowhere/Special`, `+05:30`)              | `America/New_York`                  | Adopted the default; RECORDS_TIME_ZONE was not a time zone. |

An alias is stored under its listed name for the same zone, so no date moves.
An offset such as `+05:30` has no listed name, so adoption moves that
install to US Eastern. An operator can adopt by hand with
`npx convex run recordsTimeZone:adopt`; it does nothing once a version exists.

## A damaged version

If the newest stored version cannot be read, the server logs the setting and
version, never its contents, and uses the deployment's zone as above. A
system administrator's next save replaces it. That change-log row has no
"before", so the damaged contents are never copied into the log.
