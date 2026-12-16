# Capacity and limits

[Handbook](../README.md)

How much the app can hold, what was measured, and when to look again. The full tables are in [history paging](../../history-paging.md#measured-at-20-fleet-years-s8-h5-release).

## The short answer

- At the load test's size, **20 years of records** load and save. Every workspace load succeeds. The heaviest, the administrator's, reads **8.84 MiB of Convex's 16 MiB** limit.
- It grows about **0.08 to 0.11 MiB a year**. At that rate the limit is about a hundred years away.
- Before history paging the workspace stopped loading at about two fleet-years.
- **Accepting a held flight from the oldest year** once passed Convex's one-second limit at 20 years. Its replay now reads only a window of the aircraft's flights: re-measured at 20 years it read 2,328 documents and 1.89 MB in 123–151 ms of user time, with no timeout.
- A Summary of a month can say "cut short" at 20 years; a year is cut short at every size.
- Measured on a local Convex backend on a shared four-core machine, not on Convex's cloud. Cloud timing is **not known**.

The administrator's workspace, in MiB read per load. The bars are today's measurements; the line is Convex's 16 MiB limit:

```mermaid
xychart-beta
  title "Administrator workspace: MiB read per load"
  x-axis "Fleet-years of records" [1, 3, 10, 20]
  y-axis "MiB read" 0 --> 18
  bar [7.27, 7.37, 7.88, 8.84]
  line [16, 16, 16, 16]
```

| Fleet-years of records | 1    | 3    | 10   | 20   |
| ---------------------- | ---- | ---- | ---- | ---- |
| MiB read per load      | 7.27 | 7.37 | 7.88 | 8.84 |
| Convex's limit, MiB    | 16   | 16   | 16   | 16   |

Source: the [20-year measurements](#the-20-year-measurements) below; the 3- and 10-year figures are in [history paging](../../history-paging.md#measured-at-20-fleet-years-s8-h5-release). The table repeats the chart, for where it is not drawn. Before history paging there is nothing to plot past two years: the 10 Nov size test read 9.5 MB at one year, 16.0 MB at two (already over one second) and passed 16 MiB at three.

## The size measured

The load test's model ([`scripts/loadtest/profile.json`](../../../scripts/loadtest/profile.json), [its README](../../../scripts/loadtest/README.md)):

| Per aircraft, per year          |     | Fixed per aircraft |     | Fixed per program |     |
| ------------------------------- | --- | ------------------ | --- | ----------------- | --- |
| Flights                         | 300 | Components         | 100 | Stock records     | 300 |
| Flight plans                    | 60  | Inspections        | 30  | Locations         | 10  |
| Problem reports                 | 30  | ADs                | 40  | Vendors           | 25  |
| Work orders (15 job cards each) | 12  |                    |     | Checklists        | 6   |
| Parts requests                  | 30  |                    |     |                   |     |
| Purchase orders                 | 20  |                    |     |                   |     |
| Component movements             | 10  |                    |     |                   |     |
| Recurring AD compliances        | 20  |                    |     |                   |     |

- **6 aircraft**, 20 years: 36,000 flights and 21,600 job cards in all.
- People: 12 pilots, 3 mechanics, 1 owner. (The measurements were first taken with one board member too; the board view was retired in ADR-0026 and its row is gone.)
- One change-log row per write the app would have made.

## Convex's limits, per function call

| Limit                     | Value           | The plan's target (a quarter) |
| ------------------------- | --------------- | ----------------------------- |
| Data read                 | 16 MiB          | 4 MiB                         |
| Index ranges read         | 4,096           | 1,000                         |
| User code time            | 1 second        | 250 ms                        |
| Documents scanned         | 32,000          |                               |
| Data returned             | 16 MiB          |                               |
| Documents or data written | 16,000 / 16 MiB |                               |

A deployment cannot raise these. Source: [Convex limits](https://docs.convex.dev/production/state/limits), as quoted in the [load test README](../../../scripts/loadtest/README.md).

## Ask AI's limits

What bounds one question, and so the bill. The release sets them; only the monthly cap and the prices differ by install, in Settings → System → Ask AI. The reasons are in [ADR-0024](../../adr/0024-ask-ai-sends-questions-to-an-outside-provider.md).

| Limit                           | Value                                                                                                |
| ------------------------------- | ---------------------------------------------------------------------------------------------------- |
| A question                      | 2,000 characters                                                                                     |
| Questions one person may ask    | 20 an hour and 100 a day; the day resets at 00:00 UTC                                                |
| Provider calls for one question | At most 5: the first, and one after each of at most 4 rounds of tool calls                           |
| Tool calls in a round           | 8 run; more get a fixed refusal. Each input is at most 4,000 characters                              |
| What a tool returns             | At most 25 items in a list, 280 characters in a text and 20,000 characters in a result               |
| An answer                       | 4,096 output tokens and 20,000 characters; one cut short or clipped says so                          |
| A model's turn                  | At most 40,000 characters as sent back; a larger one fails the question after it is metered          |
| Waiting for the provider        | 60 seconds a call, and a failed call is not retried: at most 5 requests and 5 minutes a question     |
| The provider's reply            | Read up to 1 MiB                                                                                     |
| The monthly cap                 | $0 to $200, whole install, by UTC month; the default is $25. System administrators are warned at 80% |
| Prices                          | Above $0 and at most $1,000 per million tokens; the release's list, editable in Settings             |

Spend can pass the cap by at most one provider call for each question in flight when the cap is crossed: a call is metered after it returns. One call is bounded by 4,096 output tokens and by an input that grows by at most 8 results of 20,000 characters a round, plus the model's own turn sent back, at most 40,000 characters.

**Not known:** what a question costs or how long it takes. Both depend on the provider, the model and how many tool rounds the model asks for, and neither was measured here.

## The 20-year measurements

MiB read / index ranges / milliseconds, from [history paging](../../history-paging.md#measured-at-20-fleet-years-s8-h5-release) (20 Nov 2026, the H5 release):

| Operation                               | 1 year           | 20 years              |
| --------------------------------------- | ---------------- | --------------------- |
| Workspace, administrator                | 7.27 / 649 / 478 | 8.84 / 673 / 606      |
| Workspace, mechanic                     | 7.24 / 650 / 507 | 8.80 / 674 / 632      |
| Workspace, pilot of two aircraft        | 4.45 / 306 / 282 | 6.00 / 318 / 382      |
| Workspace, owner                        | 1.78 / 116 / 216 | 3.88 / 116 / 248      |
| Work order save                         | 1.20 / 102 / 157 | 3.31 / 102 / 269      |
| Parts request save                      | 1.22 / 70 / 181  | 3.33 / 70 / 321       |
| Purchase order save                     | 0.86 / 46 / 140  | 1.69 / 46 / 175       |
| New flight                              | 1.08 / 69 / 182  | 3.45 / 68 / 288       |
| Held flight accepted, oldest year\*     | 1.20 / 365 / 169 | 1.89 MB / — / 123–151 |
| Summary, 7 days                         | 1.75 / 69 / 197  | 2.90 / 90 / 222       |
| History pages (flights, reports, plans) | about 0.1        | about 0.1             |
| Older work orders, first page           | 2.39 / 168 / 226 | 3.39 / 219 / 256      |

\* The 1-year figures date from before the review's replay was bounded; it was then refused at 20 years for passing 1 s. The 20-year figures were re-measured on 1 Dec 2026, on a quiet machine: 2,328 documents and 1.89 MB in 123–151 ms of user time, with no timeout. Index ranges were not counted.

Against the plan's pass criteria:

| Criterion                              | Met?                                                                                                                                                                                                                                                                  |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Every operation succeeds at 20 years   | Yes, since the held-flight review was bounded                                                                                                                                                                                                                         |
| 20-year workspace within 10% of year 1 | No, but growth is small (7.27 → 8.84 MiB)                                                                                                                                                                                                                             |
| 4× headroom on every limit             | Index ranges yes (not counted for the held-flight review since it was bounded). Bytes no: the administrator's, mechanic's and pilots' workspaces read 4.45–7.27 MiB from year 1. Time no for workspaces (up to 632 ms) and, at 20 years, several saves (up to 321 ms) |

## Storage and backup size

| Measure                              | Value           | Source                                                         | Known or estimate                                                    |
| ------------------------------------ | --------------- | -------------------------------------------------------------- | -------------------------------------------------------------------- |
| Full export at 20 years of the model | 68 MB, in 210 s | The size test ("Records export")                               | Measured, before the history window; files not included in the model |
| Uploaded files                       | **Not known**   | Manuals, photos and attachments were not part of the load test | —                                                                    |

File storage will likely dwarf the records. A single manual PDF can be tens of MB.

## What still grows

| What                                      | Why                                                                                                     | Rate at the model's volume                                                  |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| AD compliance history                     | ADR-0013 keeps ADs complete                                                                             | Part of 0.08–0.11 MiB a year                                                |
| Component movements                       | Kept complete                                                                                           | Part of the same                                                            |
| Repairs and restocks settled by a receipt | Their own record can't show they are settled, so the window keeps them                                  | Small                                                                       |
| Open items                                | Kept however many there are; bounded only by the per-member report limit                                | Depends on use                                                              |
| Index ranges                              | Grow with readable aircraft and kept work orders, not years: 306 for two aircraft, 654 for six (year 1) | About 87 per aircraft; the 1,000 target at about 10 aircraft (**estimate**) |
| Files and backups                         | Monthly archives are kept forever by design                                                             | Depends on uploads                                                          |
| Ask AI usage totals                       | One row for each person, Flight Program and month in which they asked; never a question or an answer    | Small: a few rows a person a month                                          |

The follow-ups are in [REFACTOR_ROADMAP.md](../../../REFACTOR_ROADMAP.md).

## When to look again

| Trigger                                               | What to do                                                                                                                                         |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Every quarter                                         | In the Convex dashboard's logs, look for "Many bytes read" or "took a long time" on `operations:snapshot`, `operations:reviewFlight` and the saves |
| The fleet grows past about 10 aircraft                | Index ranges near the 1,000 target (estimate); re-run the load test                                                                                |
| Flying much more than 300 flights per aircraft a year | Re-run the load test at the new rate (`scripts/loadtest/paging.sh`)                                                                                |
| A held flight from years back must be accepted        | It succeeds at 20 years; past that, watch `operations:reviewFlight` in the logs                                                                    |
| File storage passes about 1.5 GB                      | Check that a month of backup exports still fits Convex's 50 GB monthly egress ([ADR-0007](../../adr/0007-convex-pro-one-project.md))               |
| A provider changes its prices or models               | Edit the prices in Settings → System → Ask AI, and compare the month's spend with the provider's invoice                                           |
| A warning appears                                     | The compliance-history page in [REFACTOR_ROADMAP.md](../../../REFACTOR_ROADMAP.md) is due                                                          |
