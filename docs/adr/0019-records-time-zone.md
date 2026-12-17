---
status: accepted
date: 2026-12-03
---

# The records time zone is an audited setting, adopted from the deployment

> Amended by [ADR-0026](0026-retire-board-view-and-board-groups.md): the board view is retired, so its quarters and board summary named below no longer exist; the zone's other uses stand.

The server judges "today" in a records time zone: when an alert says
"overdue" or "is grounded", the year in new work order and job card numbers,
the board view's quarters and the FAA key's renewal date. Until now that zone
was the Convex variable `RECORDS_TIME_ZONE`, so changing it took the vendor's
deploy and left no record of who changed it, when or why. Each customer runs
its own install, and the customer, not the vendor, knows where its records
are kept. These are FAA maintenance records: a change to the calendar they
are counted on must be on record ([ADR-0005](0005-audit-log-protection-by-access-and-backups.md)).

## Decision

- **A setting like the others.** The zone is stored as append-only
  `recordsTimeZone` versions ([ADR-0017](0017-install-wide-settings-as-append-only-versions.md)),
  payload `{ timeZone, confirmed, previousTimeZone? }`. One reader,
  `recordsZoneState` in `convex/recordsZone.ts`, gives the zone in force and
  where it comes from: the newest version, else the variable, else US
  Eastern. Every server date reads it.
- **System administrators change it, with a reason.** `recordsTimeZone.set`
  appends a confirmed version and one change-log row, `recordsTimeZone.changed`
  or `.confirmed`, in one transaction, refused for a stale version. The row's
  `before` names the old zone and its source (`stored`, `deployment` or
  `default`), its `after` the new zone. Saving the confirmed zone in force
  again is refused.
- **Only listed names are stored.** The setting accepts `UTC` and IANA
  Area/Location names in their exact case that the runtime knows
  (`isTimeZone`), including the older ids the runtime still lists
  (`Asia/Calcutta`). Offsets, abbreviations, wrong case and aliases outside
  IANA's areas (`US/…`, `Etc/…`) are refused, so "already
  America/Chicago" and the zone labels compare and read correctly.
- **The system adopts the deployment's zone once, without moving a date.**
  While no version exists, `adoptRecordsZone` stores the zone the server is
  already using, as "system", unconfirmed, with `recordsTimeZone.adopted`
  and a reason saying where it came from:
  - an Area/Location name, in any case or under an older id, is stored
    under its current IANA name (`US/Central` as `America/Chicago`,
    `Asia/Calcutta` as `Asia/Kolkata`; `GMT`, `Etc/UTC` and `Etc/GMT` as
    `UTC`), audited with
    `before: { timeZone: "US/Central", source: "deployment" }`;
  - an unset or unknown variable adopts US Eastern, the zone the server
    already falls back to;
  - an offset or abbreviation (`+05:30`, `Etc/GMT+5`, `EST`) is not
    adopted: it is logged without its value and stays in force until a
    system administrator saves a zone.

  The hourly records-day tick runs it before planning the daily jobs, and
  logs a zone it cannot adopt once a records date, not every hour.

- **A change applies from then on.** Nothing recorded is re-dated or
  renumbered; numbering already refuses a used number, so a zone moved across
  New Year never repeats one. The save schedules the urgent alert check at
  once, because a zone further east makes items overdue at that moment.
- **A damaged version never stops the server.** It is logged by setting and
  version and the deployment's zone is used. The next save replaces it and
  omits `before`, so the damaged payload is never copied into the change log.

## Consequences

- Once adopted, an install's calendar is on record, with its history,
  before anyone chooses one. The variable is still read before adoption,
  when it cannot be adopted, and when the stored version is damaged.
- A westward change can send an overdue alert a second time, once, because
  the item is no longer overdue in the new zone and becomes overdue again a
  day later.
- The backup workbook still reads `RECORDS_TIME_ZONE` in the `backups`
  environment until it reads the setting from the export.
- Owner and board views will read the zone and its changes in the install
  profile, who saved each one and why included, as ADR-0017 allows for this
  field.

## Considered options

- **Keep the deploy variable only**: rejected; the customer cannot change it,
  and no change is recorded.
- **Store whatever name Intl accepts**: rejected; aliases and wrong case
  would make the same zone look like a change and print the wrong label.
- **Adopt on first save only, reading the variable until then**: rejected;
  the install profile and exports could not show an install's calendar as a
  recorded fact.
- **Re-date open items when the zone changes**: rejected; records are
  append-only, and a recorded date is the date it was recorded on.
- **An audited, append-only setting, adopted once from the deployment**:
  chosen.
