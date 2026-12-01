# Discrepancies: limits and extras

[User guide](Home.md)

More detail for [Discrepancies](Discrepancies.md).

## Limits on open reports

| Limit                                                                                   | What happens                                                                                                                            |
| --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| 200 open reports, or 512 KiB of text (about 500,000 characters), per member per program | "You have too many open problem reports. Ask an administrator to resolve or defer some of your open reports, then send this one again." |
| Half that (100 reports or 256 KiB)                                                      | The program's administrators get an alert                                                                                               |

Deferred and resolved reports do not count.

## Other actions on a report

**What this is for:** to plan the repair from the report. Mechanics and
administrators see these (under **More actions** on a phone); the pilot view
hides them.

**Example:** a mechanic adds the N208DF landing light report to an open work
order for the aircraft, so the repair is planned and signed off there.

1. On the report, choose **Add to work order**.
2. Choose the open work order on N208DF.

**What you'll see afterwards:** the report is linked to the work order. Its
status does not change.

| Button                      | Does                                                                                       |
| --------------------------- | ------------------------------------------------------------------------------------------ |
| **Parts / repair requests** | Requests parts for the repair ([how](Inventory-and-Parts-Requests.md#parts-requests))      |
| **Job card templates**      | Keeps reusable instructions for this repair ([Job cards](Job-Cards.md#job-card-templates)) |
| **Add to work order**       | Adds the report to an open work order on the aircraft ([Work orders](Work-Orders.md))      |

Adding a report to a work order does not resolve it. Resolve it here when the
work is done.

## Load older

The device holds every open report and those created, resolved or deferred in
the last 3 months. Under **All**, **Load older** below the list fetches older
resolved reports, and the count reads "in the last 3 months". It needs a
connection. See [what the device keeps](Offline.md#what-the-device-keeps).
