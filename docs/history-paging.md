# History paging

> **In short:** the workspace holds a retention window of history and loads older flights, problem reports, work orders, parts requests, purchase orders and flight plans page by page ([ADR-0013](adr/0013-history-retention-window.md)). This page is for developers.

The workspace keeps a retention window of history; older flights, problem reports, work orders, parts requests, purchase orders and flight plans load page by page ([ADR-0013](adr/0013-history-retention-window.md)). This page holds the window's rule, the derived columns and tables its reads use, the saves, queries and screens built on it, the release steps, and what it reads.

Status: the window is on, and since H5 it covers parts requests, purchase orders and flight plans too. At 20 fleet-years every snapshot succeeds: the administrator's reads 7.27 MiB at one year and 8.84 at twenty. It misses the plan's 4 MiB bar and grows about 0.08 MiB a year, from the ADs' compliance history and component movements ADR-0013 keeps complete ([what still grows](#measured-at-20-fleet-years-s8-h5-release)).

## The window

`retainedSnapshot(snapshot, now)` keeps, from a full scoped snapshot (the rules are tested in `src/domain/retention.ts` and, for purchasing, `src/domain/purchasingWindow.ts`):

- **Flights:** held for review, or started or submitted in the last 183 days (`FLIGHT_RETENTION_DAYS`, H1).
- **Problem reports:** open (deferred ones included), or created, resolved or deferred in the last 90 days (`RETENTION_DAYS`).
- **Work orders:** open; holding an open job card; opened, closed, revised, corrected, or with a job card or cost entry changed in the last 90 days; or among the 5 latest completed on their aircraft, ties kept (the owner portal's list).
- **Job cards, archived job cards:** with their work order; templates and cards of an order not in the snapshot always.
- **Cost records:** a work order's with its order; budgets and the labor rate always.
- **Parts requests:** recurring lists always; open (not cancelled, not fulfilled); changed in the last 90 days; counted by a kept work order (raised on it or on its job card); or allocated to a draft or issued purchase order (H5).
- **Purchase orders:** open (draft or issued, or a repair out or a core not credited); changed in the last 90 days; or allocating a kept request, whose progress it counts (H5).
- **Flight plans:** departing in the last 183 days or later; filed in the last 90 days; or flown by a kept flight (H5).
- **Everything else:** complete: inspections, ADs, management records, checklists and templates; the change log keeps its 250 rows.

No record carries one "changed at" time: work orders, flights and job card links have no single update time, a reviewed flight records no review time, and a part's unit cost no time at all. "Changed in the window" is read from the dated events each record does hold. Archived job cards have no screen of their own, only a work order's "Removed items", and no archive time (only the order's `archivedTasks[].removedAt` dates the removal), so they page with their work order.

The workspace applies the rule with `workspaceWindow(full, now)`, judged on the caller's scoped records as the pages are (a non-administrator's cost records carry no other costs, so an order changed in the window only by one is older history for them), then scoped again so members named only on older flights leave with them. An owner's or board member's view is judged before its whitelist strips the dates the rule reads.

The cutoff is the start of the UTC day the window opens on (`retentionCutoff`). Rounding down only widens the window and holds one cutoff for a whole day, so a record crossing it appears both in an older copy of the workspace and in the newer history pages, never in neither. The reverse, pages loaded the day before a newer workspace, is closed on the device: a screen's loaded pages reload when a snapshot cut on a later UTC day arrives (`historyWriteMark`).

`historyPage(snapshot, request, now)` is the paging oracle: the next page of what the window leaves out, for flights (optionally one aircraft and one status, H2), problem reports, work orders, parts requests, purchase orders or flight plans, newest first in the order below. It takes `now`, like `retainedSnapshot`, since the pages are whatever the window leaves out at that moment. A work order page carries the order's job cards, archived job cards and cost record, and every page the members its rows name (pilots, copilots, reporters and resolvers) for their names. The cursor is a position (sort key and uuid), not an offset, so it stays valid when newer records arrive. An aircraft the snapshot does not list is refused with "History not found.", as one that does not exist. The demo pages with it, and the server's paged queries are tested against it.

### The order of each list

Each list's order is one index range per aircraft on the server, so a page reads only the rows it returns and the rows the window keeps between them. Paging follows the indexes, not a screen's earlier sort:

| List            | Newest first by                                                        | Index range per readable aircraft                                                                              |
| --------------- | ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Flights         | Start instant (`startedAt`)                                            | `started`: `[aircraftUuid, startedAt, uuid]`, below the flight cutoff                                          |
| Problem reports | Creation time                                                          | `status`: `[aircraftUuid, status, createdAt, uuid]`, resolved only                                             |
| Work orders     | Completion date; a cancelled order without one after every dated order | `status`: `[aircraftUuid, status, completionDate, uuid]`, completed and cancelled                              |
| Parts requests  | Creation time                                                          | `created`: `[programUuid, aircraftUuid, createdAt, uuid]`, and aircraft "" (stock) for a program administrator |
| Purchase orders | Creation time                                                          | `created`: `[programUuid, createdAt, uuid]`, one range for the program                                         |
| Flight plans    | Departure instant (`departedAt`)                                       | `departed`: `[aircraftUuid, departedAt, uuid]`, below the flight cutoff                                        |

- **Equal keys by uuid, highest first.** Every index ends in `uuid`, so the server reads ties in the oracle's order and a cursor resumes inside a tie. Convex otherwise breaks ties by creation time, which a demo or a backup restore cannot reproduce. Adding a field to an index needs no backfill: Convex builds the index from stored fields.
- **Flights by instant, not by the recorded text.** The text keeps the pilot's offset, so it does not sort by instant across offsets; `startedAt` is that text in milliseconds. The Flight log sorts by instant too.
- **Work orders by completion date, not opening.** Every order the window leaves out is closed, and the owner portal and the paper check list closed work by completion date; no column holds `recordedAt`. A cancelled order may have no completion date ("") and sorts last. `closedAt` is absent on every open order and on a cancelled order without dates, so its range would mix open orders into history; the `status` index never reads an open order. The Work orders screen lists closed orders by completion date, under the open ones (newest opened first).
- **No older row sorts before its list's start** (`historyStart`): a flight started, report created or order completed on or after the cutoff's day is never older history, so each range starts there.

## Derived columns and tables

The window's queries need indexes on fields that live inside a record's JSON payload, so each row copies those fields into columns of its own. `encode` in `convex/collections.ts` sets them on every write of a payload row, and `flightColumns` on every write of a flight's start; decoding never returns them, so the workspace, the change log and the readable records copy are unchanged. Every column is optional, so rows written before a column existed stay valid until the backfill fills them.

- **Flights:** `startedAt`: the start time in milliseconds, since the stored text keeps the pilot's offset and does not sort by instant; `latestAt`: the later of start and submission. Indexes: `[aircraftUuid, startedAt, uuid]`, `[aircraftUuid, status]`, `[aircraftUuid, latestAt]`.
- **Problem reports:** none: the fields are columns already. Indexes: `[aircraftUuid, status, createdAt, uuid]`, `[aircraftUuid, resolvedAt]`.
- **Work orders:** `status`; `completionDate`; `numberKey` (the number in lower case, as the uniqueness check compares it); once closed, `closedAt`: the later of the close-out and the completion date's UTC midnight, absent for an order cancelled with neither; `changedAt`: the latest of the order's own dated events (`workOrderActivity`). Indexes: `[aircraftUuid, status, completionDate, uuid]`, `[aircraftUuid, closedAt]`, `[aircraftUuid, numberKey]`, `[aircraftUuid, changedAt]`.
- **Job cards:** `workOrderUuid`; `numberKey`; once closed, `closedAt`: the card's last update, since a closed card takes no more edits. Indexes: `[workOrderUuid]`, `[aircraftUuid, workOrderUuid]`, `[aircraftUuid, closedAt]`, `[aircraftUuid, numberKey]`.
- **Archived job cards:** `workOrderUuid`; `numberKey`. Indexes: `[workOrderUuid]`, `[aircraftUuid, numberKey]`.
- **Cost records:** `kind`; a work order's record also `workOrderUuid`; `changedAt`: the record's latest labor or other entry. Indexes: `[programUuid, kind]`, `[workOrderUuid]`, `[programUuid, kind, changedAt]`.
- **Parts requests:** `sourceWorkOrderUuid` and `sourceUuid` from the request's source; `numberValue` (the sequence the next number continues); `aircraftUuid` ("" for stock), `createdAt` and `settledAt` ([below](#the-purchasing-window-h5)). Indexes: `[sourceWorkOrderUuid]`, `[sourceUuid]`, `[programUuid, numberValue]`, `[programUuid, aircraftUuid, createdAt, uuid]`, `[programUuid, aircraftUuid, settledAt]`.
- **Purchase orders:** `numberValue`; `createdAt`; `settledAt`. Indexes: `[programUuid, numberValue]`, `[programUuid, createdAt, uuid]`, `[programUuid, settledAt]`.
- **Flight plans:** `departedAt` (the departure in milliseconds: the text keeps the filer's offset) and `createdAt`. Indexes: `[aircraftUuid, departedAt, uuid]`, `[aircraftUuid, createdAt]`.
- **Files:** job-card evidence carries its card's work order, and an inventory file its item's program (`convex/fileColumns.ts`). Indexes: `[aircraftUuid, workOrderUuid]`, `[programUuid]`.

Why three of the columns exist:

- **`changedAt` on work orders.** `closedAt` dates only the closing, so an order revised, corrected or with an item removed after it closed would drop out of the workspace; `completionDate` is a user's date.
- **`changedAt` on cost records.** It finds a closed order whose only change in the window is a cost entry; without it every work order's cost record would be read.
- **`latestAt` on flights.** The window's flights are read in one range instead of two overlapping ones (start and submission), about 900 fewer documents at the size test's volume.

The file copies are kept in step on upload, when a card joins an order and when a transfer moves an item, and are filled and corrected by the backfill.

Every write goes through `encode`, including job-card evidence (`convex/taskCards.ts`), template copies and their progress (`convex/workOrderCopies.ts`), task-file imports (`convex/taskImports.ts`), recurring parts requests (`convex/recurringParts.ts`), purchase-order receipts' request updates (`convex/purchaseOrders.ts`) and the sample program (`convex/sampleProgram.ts`). Flight submissions and reviews (`convex/operations.ts`), the sample program and the load test's generator set `startedAt`. Every flight read decodes the row first (`decodeFlight`), so the column never reaches a screen or a change-log entry.

Three tables hold no records: each is rebuilt from the records, and none writes the change log.

- `recordNumbers`: every work order and live job card number by aircraft (`aircraftUuid`, `kind`, `key`, `uuid`), indexed by `[aircraftUuid, kind, key]` and by `uuid`. Keyed by aircraft, the numbers move with an aircraft's records ([Numbering](#numbering)).
- `costLedger`: work-order spending by day (`programUuid`, `aircraftUuid`, `workOrderUuid`, `date`, `laborSeconds`, `laborCents`, `partsCents`, `otherCents`), indexed by `[programUuid, aircraftUuid, date]` and by `workOrderUuid` ([Cost ledger](#cost-ledger-s4)).
- `purchasingKeys` (`convex/purchasingKeys.ts`): what each parts request and purchase order is looked up by, one row per key (`programUuid`, `table`, `kind`, `key`, `uuid`), indexed by `[programUuid, table, kind, key]` and by `[table, uuid]`. The keys are the request ids a record's history holds (`requestId`), the components a request line or an order's repair line names (`component`), the requests an order line is allocated to (`allocation`: `key` the request, `uuid` the order, deleted when a line drops the request), and an active recurring list's aircraft (`list`). They sit in arrays inside the payload, and a Convex index cannot index an array, so a key table stands in for columns. Every write of a request or order syncs its rows (`writeChanged`, a receipt's request updates, recurring occurrences, the sample program).

### Running the backfill

On a deployment that holds rows from before a column or key existed, and after restoring a backup:

```bash
npx convex run migrations:backfillHistoryColumns
```

It fills every column and lookup key above, table by table, 100 rows per transaction, writes no change-log row and changes no record. It answers `{ missing, tables }`: how many rows lacked their columns or keys, now filled, in all and by table. Run it again until `missing` is 0. It is safe to rerun and beside live traffic, since every write sets the columns; a run cut short (an action's 10-minute limit) keeps what it filled, and the next run fills the rest. A payload its schema refuses stops it with "Cannot derive the columns of <table> row <uuid>.", after the pages before it are filled.

Until it reports 0, the saves can miss rows: they find rows by their derived columns, so a row without them is invisible to them. A work order could close with an open job card that lacks its `workOrderUuid`, and a request or order without its lookup keys could hide a reused request id, an open repair or an allocation. Component corrections are the exception, reading orders without a closing time too. The snapshot is never short ([below](#the-windowed-workspace-s7)), and the history pages refuse rows without their columns.

## Bounded saves

Each save loads only what its domain rules read; the appliers in `src/domain` are unchanged. The bounded reads live in `convex/workingSet.ts`, each within the caller's Flight Program, and return rows in the order a whole-history load does (by aircraft, then creation time), so a rule that takes the first match finds the same record. Inspections, component and inventory records, ADs, checklists and templates still load whole. What each save reads of history:

- **Work order** (`convex/workOrders.ts`): the order by uuid; its job cards (`[workOrderUuid]`); the program's cards on no work order, templates among them (`[aircraftUuid, workOrderUuid]`); the aircraft's open problem reports, the work items it offers.
- **Component correction**: also every order closed out since the corrected one (`[aircraftUuid, closedAt]`) and every order without a closing time, which covers rows written before the column. Past 200 later close-outs it refuses with "Manual review required: later component maintenance or movement exists. …" rather than check a partial history.
- **Template copy** (`convex/workOrderCopies.ts`): the aircraft's cards on no work order, and the order's own cards.
- **Recurring parts** (`convex/recurringParts.ts`): requests raised on the order (`[sourceWorkOrderUuid]`) or on its items' records, the lists among them (`[sourceUuid]`), and the program's highest-numbered request (`[programUuid, numberValue]`).
- **Job card** (`convex/taskCards.ts`): the card by uuid; the work orders and problem reports its fields, its link or the stored card name; those orders' cards; the cards on no work order of its aircraft (the CSV import check); its prerequisites and theirs, by uuid, until none is missing.
- **Job card evidence**: the card and its work order.
- **Parts request** (`convex/partsRequests.ts`): the request it names; by lookup key, the requests whose history holds its request id and those naming a component its draft repairs; the highest-numbered request; the orders allocated to those requests; for an active recurring list, the active lists on the loaded orders' aircraft and the requests raised on those orders. The work order, job card (live or archived) and problem report its draft and stored request name; the order owning that card; those orders' cards, archived cards and cost records, on which an issue records the stock item's unit cost; the program's open work orders, which a saved recurring list serves.
- **Cost** (`convex/costs.ts`): the program's budgets and labor rate and the order's cost records, the record before a change among them; a part's unit cost also the order's live and archived cards and the requests raised on the order or on those cards.
- **Purchase order** (`convex/purchaseOrders.ts`): the orders it names; by lookup key, those whose history holds its request id; the highest-numbered order. For its draft lines, or the lines of the orders it names: the orders allocated to the same requests or repairing the same components, the requests the lines are allocated to, and the work orders they point to.
- **AD** (`convex/airworthiness.ts`): the work orders its actions or compliance entry name.
- **Weekly summary** (`convex/auditHistory.ts`): the cost records, parts requests and purchase orders that change-log rows the visibility rule still hides name, by uuid, round by round: those records only widen what the rule shows. Past 100 records looked up, the period is reported cut short, as past 4,000 rows or 3 MiB read ([below](#weekly-summary-reads)). History's pages look them up the same way ([History's pages](#historys-pages)).
- **Flight review** (`operations:reviewFlight`, `reviewReplayDocs`): the reviewed flight; the aircraft's latest accepted flight and the latest one starting before the review's change, newest first by `[aircraftUuid, startedAt, uuid]`; the flights starting within the change, from the earlier to the later of the flight's stored start (if it was accepted) and its new start (if accepted now); then later flights in start order until the bounded replay settles ([below](#the-bounded-flight-review)). Every flight of the aircraft when the replay cannot trust what is stored, or while a flight lacks `startedAt`.

Every save reads the same at one, two and three fleet-years, which `historyCost.test.ts` holds to within 10% of year 1 ([the counts](#reads-at-the-size-tests-volume)). `convex/boundedSaves.test.ts` runs each save, and a new order and card numbered blank and a work item with a template and a recurring list, at one and three fleet-years, and expects the same result and the same rows written.

### The bounded flight review

Accepting or rejecting a flight once replayed every flight of the aircraft from its baseline (`rebuildFlights`), so its cost grew with the aircraft's history and passed one second by 15 years in the load test (S9 [below](#measured-at-20-fleet-years-s8-h5-release)). The review now replays from a checkpoint (`replayFromCheckpoint`, `src/domain/flightReplay.ts`); the demo runs the same domain function on every flight.

- **The checkpoint** is the latest accepted flight starting before the review's change; of flights at one instant, the one with the highest uuid, as the start index orders them. The state after it is what a full replay has there: its stored starting readings and closing readings give the meters, the counter changes before it the time source and total time adjustment, and its start the latest flight time. Stored state can be trusted this way because only these write an accepted flight's starting readings or an aircraft's totals: a replay; a submission applying a flight after the latest one, which starts it from those totals; a counter change, recorded after the latest flight with what it changed; the sample program's insert, a baseline and one flight; and a restore, which brings back a whole snapshot as it was.
- **The window** runs from the checkpoint to the first later flight past which the reviewed and the stored history differ only in the landings and cycles counted on: each meter either version of the reviewed flight records has been read again by a later flight or set by a counter change, and a counter change that set a count the review moves, or that the moved flight crosses, lies behind it. Past that flight every starting reading is unchanged, so the review moves the stored landings and cycles by the difference and keeps the other totals. A window reaching the latest flight ends on the replay itself.
- **Checks before trusting it.** The review replays every flight as before when a counter change recorded before 2026-11-03 lacks what it changed; when the aircraft's latest flight time is not its latest accepted flight's start; when the checkpoint has no starting readings, or lacks the reading of a meter the aircraft carried then or the review moves (the collective hourmeter and the flight time log gained starting readings later than Hobbs and tach); when the stored flights of the window, replayed from the checkpoint, refuse or do not give back their stored starting readings; and when a window reaching the latest flight does not end on the stored meters, time source and latest flight time, or on a count a counter change in the window set. Nothing stored is rewritten to make the window fit, and no backfill is needed. Given a window by the server, a review that would need every flight fails with an internal error rather than replay the window from the baseline.
- **What is trusted past the window.** Past a window that settles before the latest flight, every stored total is kept: the meters, time source and latest flight time as stored, and the landings and cycles as stored moved by the review's difference, even when a counter change in the window pins the counts. A window that reaches the latest flight checks the stored meters, time source and latest flight time, and the stored counts only when a counter change in the window pins them. The reviews measured it on random histories with damaged totals: stored landings 7 too high were kept by 754 of 816 bounded reviews (133 of them with a window reaching the latest flight) and a stored Hobbs an hour off by 349; with a pin inside a window that settled at flight 8 of 12, stored landings 7 too high were kept (2,218 stored, against the full replay's 2,211). The full replay would have rewritten such totals silently, with no change-log entry for the totals. `flightTotals:reconcile` ([below](#the-flight-totals-reconcile)) is what shows them.
- **What it reads** is the latest flight, the checkpoint, the flights within the change and usually one or two later flights: accepting a held flight from the oldest part of the history reads 18 documents in `convex/flightReviewCost.test.ts` with 30 flights or 300, against 73 and 613 before. A flight moved across years reads the flights it crosses. When a meter the review moves is never read again (tach no longer logged on a Hobbs aircraft, or a time source switched by a counter change), the window runs to the latest flight; the loader then asks the replay again only at doubling counts of later flights, about log₂ of them (12 replays for 400 later flights, against one per flight before), and every later flight's starting reading for that meter is rewritten, as the full replay would.
- **Equal to the full replay.** `src/domain/flightReplay.test.ts` reviews random histories built through submissions, offline legs, counter changes and earlier reviews, accepting and rejecting at the start, middle and end with corrected readings and moved dates, on every flight and on a step-for-step simulation of the server's loader (`tests/fixtures/dailyFlights.ts`), and expects exactly what the full replay stores: totals, each flight's status and starting readings, the audited moves and each refusal. `convex/flightReviewLoad.test.ts` runs the loader itself: a window when the stored history checks out, and every flight for each case above.

### The flight-totals reconcile

`npx convex run flightTotals:reconcile` replays every aircraft's flights from its baseline, 500 flights per call (`pageSize` to change it), counter changes recorded before 2026-11-03 worked out on the way, and compares each stored total (the four meters, landings, cycles, time source, total time adjustment, latest flight time) and each accepted flight's starting readings with the replay. It answers `differing` (how many aircraft differ, refuse to replay or could not be checked) and, per aircraft, every total that differs, then how many starting readings differ with the first 20, and logs the first 20 registrations. It changes nothing and writes no change-log row. An aircraft with a flight lacking `startedAt` is listed as unchecked until `migrations:backfillHistoryColumns` has run. Rows stored before the collective hourmeter and the flight time log had starting readings are listed too, every one of them.

Run it after a restore or an import ([release steps](#before-deploying-s7)). If it lists any aircraft, change nothing: keep its output and send it to the vendor. A non-empty result blocks going live until the vendor has looked at it. There is no remedy in the app yet. A counter change is not one: one that sets the differing total stands as set, so it hides the difference from this reconcile without explaining it; one that changes the time source or total time adjustment carries a wrong time source reading forward, which every later full replay of the aircraft, and this reconcile, then refuse as an inconsistent chronology.

### Parts requests and purchase orders (H5)

Since decision H5 (option A) every parts-request and purchase-order command reads the requests and orders its rules name, not every one the program holds. The appliers are unchanged: each rule still runs over the records it is given, and a request or order it reads but does not need changes nothing, so the loads may take more than a rule needs but never less.

- The record a command names (`partsRequests.ts` `previous`, `purchaseOrders.ts` `saveDrafts`, `changeOrder`): by uuid, within the Flight Program, so another program's uuid reads as missing, as before.
- A request id used before, replayed or refused (`findReplay`, `replayedOrders`): the requests or orders whose history holds it (`requestId` key), in creation order, so the first match is the same.
- The next number (`nextRequestNumber`, `saveDrafts`): the highest-numbered request or order (`[programUuid, numberValue]`), and those the command creates.
- A component's open repair request (`hasOpenRepair`): the requests whose lines name a component the draft repairs (`component` key), and the orders allocated to them.
- A request line's progress, status and commitments (`requestLineProgress`, `isCommitted`, `cancelRequest`, `checkLineBalances`): the orders allocated to the request (`allocation` key).
- Another live repair line for the same component (`hasOtherRepairLine`): the orders whose lines repair a component the command's lines name (`component` key).
- An allocation's request, a receipt's reservations, a repair shipment's date (`checkAllocation`, `reserveAllocation`, `shipForRepair`): the requests the lines are allocated to, by uuid.
- The lists a saved list serves, and what each has served (`generateRecurringRequests`): the active lists on the loaded work orders' aircraft (`list` key), and the requests raised on those orders (`[sourceWorkOrderUuid]`).

- A command also reads the key rows of each request or order it writes, one range each.
- What still grows is what every command loads whole, as ADR-0013 keeps it complete: stock, components and their records, and inspections, and for a request the ADs. At the load test's volume component movements add about 0.03 MB a year and ADs' compliance history 0.07 MB ([Measured at 20 fleet-years](#measured-at-20-fleet-years-s8-h5-release)).
- `convex/purchasingCommands.test.ts` pins every command's result and exact refusal where a rule reads a record other than the one named, each with a newer record beside it, so only the key can find it, and with rows stored before the keys and filled by the backfill. It passes on whole-history loads as well. `convex/purchasingKeys.test.ts` pins the keys each record derives, and `boundedSaves.test.ts` the same result and writes at one and three fleet-years.

### Numbering

A work order or job card save numbers from `recordNumbers` (`convex/recordNumbers.ts`) instead of every record: the rows equal to the number the command or the record names, and those starting with the year's prefix (`workOrderNumberPrefix`, `cardNumberPrefix`). The domain keeps its rules (the first free number, unique ignoring case, live cards only) and takes the numbers as an option; the demo reads its snapshot. `writeChanged` and the direct inserts (template copies, task-file imports, the sample program) write a record's row, and deleting a job card (archiving it with a removed item, or deleting its template) drops it.

Parts request and purchase order numbers continue from the highest `numberValue`, which one index row gives; they need no number rows. The `numberKey` indexes could check one work order or card number's uniqueness, but the next free number scans a year's numbers, and Convex reads whole documents: a year of job cards is about 1,000 documents, against 1,000 small number rows.

### Rebuilding the number rows

After restoring any backup, after loading the load test's generated history, and on a deployment holding records from before the number rows:

```bash
npx convex run migrations:rebuildRecordNumbers
```

It writes each work order's and live job card's missing or stale row, then deletes rows no live record holds, 100 rows per transaction, and answers `{ missing, tables }`: rows written or deleted, in all and by table paged (`recordNumbers` counts the deleted). Run it until `missing` is 0; until then a blank number can repeat one an older record holds. It writes no record and no change-log row, and is safe beside live traffic. A payload its schema refuses stops it with "Cannot derive the columns of <table> row <uuid>.".

## Cost ledger (S4)

`costLedger` holds each work order's cost by day for each program that paid: labor time and money, parts and other costs. It stays with the program that paid when an aircraft transfers, since cost records stopped moving with an aircraft on 19 Nov: a ledger that moved would show the destination's board money it never spent. `workOrderLedger` (`src/domain/costs/ledger.ts`) derives the rows by summing `workOrderCosts` per day with stock costs left out, so over any period they sum to the domain's total at the prices the records fix: labor, other costs, and parts at a manual unit cost, else the price recorded at issue. A part priced only by its stock item's current cost, an issue from before issues recorded the stock unit cost, with no manual cost, counts nothing: that cost changes without a cost write, so no stored total could follow it. The board and the Costs screen both read the ledger, so such an issue counts nothing on either; recording a price on it, an audited correction, makes it count everywhere.

- **Kept in step** (`convex/costLedger.ts`, `syncWorkOrderLedger`) in the transaction of each write that changes a work order's cost: a cost command, a parts issue (through the cost records an issue writes) and a job card joining a work order (`taskCards.save`). A work order save writes none: archiving a card keeps its work order, a work order save links no existing card, and a request on it counts the same live or archived. The rows are derived, so they write no change-log row.
- **Every request of the paying program on an order counts,** including one on no aircraft, such as a stock request a work order names, on the board as on the Costs screen.
- **The board** sums each aircraft's rows of the year (one index range per aircraft) for its quarter, year and budget status, and reads only the budgets of the cost records: no job card, parts request or work-order cost record. `budgetAndSettingsDocs` (`convex/workingSet.ts`) adds one range for rows the backfill has not given a `kind`, so a budget is never missed before it runs.
- **`history.costReport({ aircraftUuid, from, to })`** (`convex/history.ts`) sums an aircraft's rows over a period by work order, with the totals and the aircraft's budgets for the years the period touches. Program administrators only; it refuses an aircraft the caller cannot read with "History not found.", as the other history queries do; the rule is `assertCostReportReader` (`src/domain/costs/costReport.ts`). The Costs screen reads it, and the demo builds the same report from its records (`snapshotCostReport`).
- **History's pages** read the cost records, parts requests and purchase orders their visibility rule needs by uuid, as rows name them, as the Weekly summary does. Past 100 records looked up, a page ends short and resumes where it stopped.
- **The nightly reconcile** (`migrations:reconcileCostLedger`, 09:37 UTC) compares every work order's rows with its records and logs the work orders that differ, the first 20 by uuid; it changes nothing.

### Rebuilding the cost ledger

After restoring any backup, after the reconcile logs a difference, after loading the load test's generated history, and on a deployment holding costs from before the ledger:

```bash
npx convex run migrations:rebuildCostLedger
```

It rewrites each work order's rows for every program that paid, then deletes rows whose work order no longer exists, 100 rows per transaction, and answers `{ missing, tables }`: rows written or deleted, in all and by table paged (`costLedger` counts the deleted). Run it until `missing` is 0; until then the board can show less than was spent. It writes no record and no change-log row, and is safe beside live traffic.

## Paged queries

`convex/history.ts` holds the queries, `Backend` the methods (`historyPage`, `workOrderHistory`, `flightsInRange`), and `src/data/demoHistory.ts` the demo's, which scopes its full snapshot and runs the same domain functions.

- `history.flights` (`aircraftUuid?`, `status?`): the next page of older flights, and the pilots and copilots they name.
- `history.discrepancies` (`aircraftUuid?`): the next page of older problem reports, and the reporters and resolvers they name.
- `history.workOrders` (`aircraftUuid?`): the next page of older work orders, each with its job cards, archived job cards (which page with their order) and cost record.
- `history.partsRequests` (`aircraftUuid?`, `source?`): the next page of older requests, each with its purchase allocations; narrowed to one record's list by `requestMatchesSource`, which matches through the request's list and work-order task, read on the server.
- `history.purchaseOrders` (`vendor?`): for Flight Program administrators ("inventory administrators" in the app's messages): the next page of older orders, narrowed to a vendor by `vendorKey`; anyone else gets an empty, done page, as their workspace holds no orders.
- `history.flightPlans` (`aircraftUuid?`): the next page of older plans, with the flights logged against them and the pilots those name.
- `history.workOrder` (`uuid`): one work order, in the window or not, with its job cards, archived job cards, costs, evidence, files and every request the order counts, its job cards' included, with their purchases (`workOrderHistory`).
- `history.records` (`discrepancyUuids`, `taskCardUuids`, `flightPlanUuids`, `partsRequestUuids`, `purchaseOrderUuids`): records by uuid, inside the window or not, requests with their purchases: at most 100 uuids, equal to `lookupRecords` on the caller's scoped snapshot.
- `history.flightsInRange` (`aircraftUuid`, `from`, `to`): one aircraft's flights started in `[from, to)`, newest first, with their pilots; more than 1,000 is refused, so a longer span is asked in parts.
- `history.costReport` (`aircraftUuid`, `from`, `to`): an aircraft's costs over a period ([Cost ledger](#cost-ledger-s4)).

The list queries take `{ programUuid, aircraftUuid?, cursor, numItems }` and answer `{ records, members, isDone, continueCursor }`, as `historyPage` does.

- **Checks.** Each query calls `checkContext` first, which refuses a session-less caller, a stale program, aircraft owners and board members. Only aircraft passing `can(state, a, "read")` are read (a request for stock only for a program administrator), and any other `aircraftUuid` or work order is refused with "History not found.", the same as one that does not exist. Rows come back through `scopedSnapshot`, so a non-administrator's costs lose their rates and other costs as in the workspace. A work order's cost records are read only for the active program, which paid.
- **Reads.** A list reads one index range per readable aircraft (two for work orders: completed and cancelled), from the later of the cursor and the list's start (`historyStart`), merged by position (`convex/historyScan.ts`). A work order the window keeps on its own fields costs no further reads; one that may be older brings its job cards and costs, by work order. A request stops at a quarter of Convex's limits (1,000 index ranges or 4 MiB), returning a short page that is not done, whose cursor resumes where it stopped.
- **Purchasing rows** are judged as `historyPage` judges them on the caller's scoped snapshot (`convex/purchasingPages.ts`): a request on its own fields, its orders' allocations (`purchasingKeys`) and whether the work order it counts toward is kept (judged as the work-order pages judge it); an order on its own fields and the requests it allocates.
- **Equal to the oracle.** Short of the read budget, a page equals `historyPage` on the caller's scoped snapshot, cursor included: `convex/history.test.ts` checks every list for an administrator, a one-aircraft pilot and a mechanic at several page sizes and with each filter, and `convex/historyVolume.test.ts` on two fleet-years of the size test's program, where the window and the pages together hold every record once. `convex/tenantIsolation.test.ts` attacks the purchasing lists and the wider lookup from another program.
- **Columns first.** A list or range over rows still missing their derived columns is refused with "History columns are missing on …; run migrations:backfillHistoryColumns." rather than skipping those rows.
- **Members.** A page loads the users its rows name and keeps those the workspace's rule keeps for those rows: the caller, active members of the program, and the pilots and copilots of the page's own flights. The full-history snapshot also names a former member who flew any flight, so it can name a former member who reported or resolved an older report when a page cannot (pinned in `convex/history.test.ts`).

## Screens and features

Two data modules read the paged queries for the browser; nothing else calls them, so every older record still passes the server's checks and `scopedSnapshot`.

- `src/data/historyPages.ts`: `useHistoryPages` pages one list for a screen, a page at a time while connected. Pages live in memory only: a change of user, program or list filter drops them, and a new change-log entry of the list's kind (`flight.`, `discrepancy.`, or `workOrder.`, `taskCard.`, `labor.` and `cost.` for work orders; `partsRequest.` and `po.` for requests, whose purchases orders change, `po.` for orders, and `plan.` and `flight.` for plans) reloads as many pages as were loaded, since pages are not reactive. `withHistory` joins loaded rows to the snapshot by uuid, and a request's purchase allocations by order, line and request, the snapshot's copy winning. `HistoryRecordsContext` carries a screen's joined records to the components under it (`useRecordsSnapshot`), and `useWorkOrderHistory` loads one older work order whole.
- `src/data/historyLoads.ts`: whole-history reads for features that need every record: an aircraft's lists to the end with older orders' files, named work orders, flights over a span (asked in halves when the server refuses one as too long), closed work orders back to a date, and one month.
- `src/components/HistoryPager.tsx`: "Showing the last 3 months · Load older" under a list (6 months for flights, `historyWindowMonths`), ending "· All records loaded" once nothing older is left. Offline the button is disabled, with "Older records need a connection". Change history and record history use it too, in place of Load more.

What each screen does with records the window leaves out:

- **Flight log:** load older under the last row. Aircraft and status filters go to the server (H2); search, counts and charts cover the loaded flights, and a line under the search says so. Sorted by start instant, as the pages run.
- **Discrepancies:** under All, Load older adds older resolved reports. The counts cover the workspace, and the pager reads "N reports in the last 3 months" (H3). A report created before the window (`mayHaveOlderWorkOrders`, `discrepancyList.ts`) offers Find older work orders, which loads its aircraft's closed orders back to its date; offline it says it needs a connection.
- **Work orders:** with closed orders included, Load older adds older closed orders for the chosen aircraft, with their job cards, archived job cards ("Archived tasks") and costs. Open orders first, then closed ones by completion date. An older order opened loads its attachments, evidence and parts requests (`workOrderHistory`); offline it says to reconnect.
- **Job card dialog:** a card the screen does not hold loads with its work order; offline it says to reconnect, and an unknown card says it was not found, never a blank New job card (`TaskCards.tsx:936`). Lists pass the card's work order with the selection. A report the window left out is loaded by uuid (`history.records`) for the card's report choice and label; offline the choice says to reconnect.
- **Parts requests, and a record's or stock item's request list** (`PartsRequests.tsx`): Load older under the table; older requests come with their purchases, so status and progress are whole. A record's older requests are matched on the server, through work orders the device may not hold. The editor loads a request's older report, job card or work-order task before it opens, or says why it cannot edit; an order the screen lacks loads by uuid when its number is chosen, and offline it says to reconnect. The Parts / repair requests button counts open requests, which are all kept. A request's PDF (`partsRequestPdf.ts`) reads the screen's records, which hold an older request's purchases once its page has loaded.
- **Purchase orders** (`PurchaseOrders.tsx`): Load older under the list; core returns cover the orders loaded. A line's older work order stays a choice, named once loaded (`history.workOrder`), not shown as No work order. A request the order names but the screen lacks loads by uuid (`history.records`); until it has, the line says Request not loaded, the order cannot be printed (`poPdf.ts`), and offline the detail says to reconnect.
- **A vendor's orders** (`VendorOrders.tsx`): an Orders button on each vendor opens its orders with Load older, and totals what the orders listed placed, by currency. The vendor row does not count orders, which the window would make short.
- **Flight plans** (`FlightPlans.tsx`): Load older, for the chosen aircraft; an older plan joins its aircraft's Logged and removed plans, Logged or Not flown from the flights it came with. A proposed plan departing before the window's flights with no flight in the workspace (`isPlanFlightOlder`) leaves the queue and the guided flight's choices (`GuidedFlight.tsx`): whether it flew is older history, and a plan that old is copied rather than flown. Flight plans looks up the newest 100 such plans' flights (`history.records`) and says Logged or Not flown; offline, that it needs a connection.
- **Records package:** connected, pages the aircraft's whole history and older orders' attachments (H4). Made offline, the flights, discrepancies and work orders tables and the README say they are partial and what the device kept. It lists no parts requests.
- **AD report, AD tasks, PO lines:** the report loads the work orders its compliance history names; AD tasks and PO lines show an older order's number (`WorkOrderNumber`), not its uuid.
- **Removal tag** (`inventoryPrinting.ts`): the work order's number loads into a still blank Reference; offline the dialog says to reconnect or enter it.
- **Paper check:** loads the month's flights (`flightsInRange`) and completed work orders. Offline, a month starting before the window is refused rather than checked against missing records.
- **Logbook import:** rows older than the workspace's flights are checked for duplicates against the server's flights; offline the preview says the check covered the device only.
- **Costs:** the report, its month chart, CSV and the budget bars (the Costs page and an aircraft's summary) read `history.costReport` (`src/data/costReports.ts`), with flight hours from `flightsInRange`; it reloads after any write. Offline it says the report needs a connection. Budgets come from the workspace, which keeps them all.
- **Logbook photos:** a photo of a record shown from a history page carries `olderRecord`: it uploads once connected instead of waiting for the record to reach the snapshot, and the Sync center does not call it orphaned. The server checks the record as for any upload.
- **Purchasing checks on the device:** request-id and recurring-list checks (`findReplay`, `hasOccurrence`) run in the saves on the server's load by lookup key, and on the demo's full snapshot; on the device recurring lists are always kept, so `requestMatchesSource` finds a request's list. PO line allocations, `partsOnOrder` and `partsRequestPurchases` are whole: the orders kept for kept requests make their purchases whole, and every issued order is open and kept. A component's open repair request is always kept; the repair check itself runs in the save.

The client's change-log visibility rule for cost rows (`src/domain/programs.ts:493`) still reads the workspace's cost records; the server's reads them by uuid (`REFACTOR_ROADMAP.md`).

**The demo** builds its workspace with `workspaceWindow` over its full snapshot (`demoWorkspaceView`, `src/data/demoHistory.ts`), as the server does, so older records load through its history reads. `tests/e2e/history-paging.spec.ts` stores records older than the window, since the demo's own records are dated now.

**Offline.** The device keeps the windowed snapshot for its seven days. A pilot logging a flight needs the aircraft, inspections, ADs, open problem reports, checklists, plans and crew, which are all open items or complete collections the window keeps; `history-paging.spec.ts` logs a flight offline from the windowed copy. The device also keeps open requests and orders, those changed in the last three months, and plans still to fly or departed in the last six months, which is what working open requests needs. Load older says it needs a connection, and a form or document naming an older request or order says to reconnect, never showing a uuid or leaving a line out.

## The windowed workspace (S7)

`operations.snapshot` reads what the window can keep (`convex/historyWindow.ts`, and `convex/windowedPurchasing.ts` for [purchasing](#the-purchasing-window-h5)) and narrows it with `workspaceWindow`. Every read is a superset of what the window keeps, holding all that decides it, so the rule picks over it exactly what it picks over whole history. `convex/snapshotWindow.test.ts` holds the result equal to the whole-history loader (kept as a test fixture, `tests/fixtures/legacySnapshot.ts`) narrowed by the window, for an administrator, a partial pilot, a mechanic, an owner and a board member at three fleet-years, before and after the backfill, and across the day boundary with the pages.

- **Flights:** held ones (`[aircraftUuid, status]`), and those whose start or submission is within six months, by `latestAt`, the later of the two (`[aircraftUuid, latestAt]`).
- **Problem reports:** open ones, and resolved ones created or resolved within the window. A deferral needs an open report and resolving stamps `resolvedAt`, so a resolved report deferred in the window was resolved in it too.
- **Work orders:** orders without `closedAt` (every open one), those whose own events reach the window by `changedAt` (`[aircraftUuid, changedAt]`), the latest completed with every tie (one range, newest first), and the orders that job cards (open, or closed in the window) and cost records (an entry in the window, `[programUuid, kind, changedAt]`, on an aircraft the caller may read) belong to.
- **Job cards, archived job cards, costs:** each of those orders' own, by `workOrderUuid`: of its job cards only those open or closed before the cutoff (`[workOrderUuid, closedAt]`), since the window's card ranges hold those closed since, and every cost record of the order: before the backfill the cost save can give an order a second record (`REFACTOR_ROADMAP.md`). Also cards on no work order, the program's budgets and labor rate, and the cost records of aircraft that left the program, which the window always keeps.
- **Files:** each kept work order's files, and its job cards' evidence by work order (`[aircraftUuid, workOrderUuid]`), the evidence of cards on no work order per aircraft; a program administrator's inventory files by program (`[programUuid]`).
- **Members:** from the flights read: the window's scoping then keeps the pilots of kept flights. A pilot already among the program's members is not read again.

- **Never short before the backfill.** Each range also reads the rows its column is missing on, and every file row without its copy, across programs, so before `migrations:backfillHistoryColumns` the snapshot is larger, not wrong.
- **Only the caller's aircraft.** The window is judged on scoped records, so history is read only for the aircraft the caller may read.
- **Reduced views** read problem reports and work orders through the same ranges, without job cards or costs, as the board and owner whitelists are built without them.
- **Index ranges follow the kept work orders,** five per kept order (its earlier job cards, archived cards, costs, files and evidence), not history ([System operations](#system-operations-2026-12-01)).

### Before deploying S7

These are the release steps for any release that adds derived columns or lookup keys, and after every restore. In this order, each until it reports 0 (see [one-off steps](deployment.md#one-off-steps-for-deployments-with-older-data)):

1. `migrations:backfillHistoryColumns` ([above](#running-the-backfill)), which fills every derived column and lookup key;
2. `migrations:rebuildRecordNumbers` ([above](#rebuilding-the-number-rows));
3. `migrations:rebuildCostLedger` ([above](#rebuilding-the-cost-ledger)), then check that `migrations:reconcileCostLedger` returns `differing: 0`;
4. after a restore or an import, `flightTotals:reconcile` ([above](#the-flight-totals-reconcile)). If it lists any aircraft, change nothing, keep its output and escalate to the vendor; going live waits until the vendor has looked at it.

The snapshot is correct before step 1, only larger; the history pages, the three purchasing lists included, refuse rows without their columns until it runs.

## The purchasing window (H5)

Decision H5, option A: closed parts requests, purchase orders and flight plans leave the workspace like other history, and load page by page. The rules live in `src/domain/purchasingWindow.ts`, which `retainedSnapshot` and `historyPage` apply beside the others ([The window](#the-window) lists them).

- **An open request** is not cancelled and not fulfilled as `requestStatus` reads it, from its purchases: issued in full, received back for a repair, or received or issued for a restock. A recurring list is kept, cancelled or not: its occurrences and a record's request list look it up by `templateUuid`.
- **An open order** is a draft or issued, or closed with a repair component still out (shipped more than received) or an exchange core not yet credited. A closed or cancelled order never has receipts outstanding.
- **Changed** is a record's latest dated event, since none carries one change time: a request's creation, saves, issues and history (`requestActivity`), an order's creation, saves, issue and history (`purchaseOrderActivity`), a plan's filing. A plan's cancellation is not dated on the plan, so a plan cancelled lately but filed and departed long ago is older history.
- **Allocations both ways.** A kept request keeps every order allocating it, so its progress and status are whole; a draft or issued order keeps the requests it allocates. The closure stops there: a closed order kept for one request can name others the window leaves out, and its detail loads them by uuid.
- **Kept work.** A request counts toward a work order as the order's costs count it (`countsToward`): raised on the order, or on a job card the order owns, archived cards included. Requests on job card templates follow their own state.
- **Not kept for a work order:** the orders whose lines name a kept work order. No screen lists a work order's orders, and the reverse lookup would need another derived table.

Purchase orders are judged on the program's orders whatever the caller sees (`workspaceWindow`): a non-administrator sees no orders, but their requests' purchases (`partsRequestPurchases`) and the parts on order (`partsOnOrder`) derive from them, so the orders kept for the caller's requests stay until the final scoping turns them into those.

### What the snapshot reads

`convex/windowedPurchasing.ts` reads a superset of what the window keeps, holding every record its rule reads, as `convex/historyWindow.ts` does for the rest.

- **Parts requests:** per readable aircraft, and stock (""): requests whose `settledAt` is absent (they may be open, or are recurring lists), and those settled since the cutoff or since the earliest loaded work order or job card on a work order on that aircraft, whichever is earlier (a request settles no earlier than it was raised; a template or other card on no work order counts toward none, so its age bounds nothing); the requests open orders allocate, by uuid; rows the backfill has not filled.
- **Purchase orders:** orders whose `settledAt` is absent (open, or not yet filled) or since the cutoff, and those allocating a loaded request created before the cutoff that the window may keep (`purchasingKeys` allocation keys, by request), less those read already. The window may keep a request that may be open, changed since the cutoff, counted by a loaded work order, or allocated to an open order (`mayKeepRequest`); any other was cancelled or issued in full before the cutoff, which no order changes. An order allocating a request saved after the request existed, so one allocating a newer request changed since the cutoff and is read already.
- **Flight plans:** per readable aircraft: departing from the flight cutoff on, filed since the cutoff, rows the backfill has not filled, and, by uuid, any plan the loaded flights were logged against that those ranges did not read.

- `settledAt` on a request: its latest event once its own record shows it closed (cancelled, or every line issued in full), absent while it may be open or is a recurring list (`requestSettledAt`). A repair, or a restock received rather than issued, is fulfilled by its orders' receipts, which its row cannot show: it stays without `settledAt`, so the snapshot reads it, and its orders, for good, though the rule leaves it out. Neither fixture nor load test has one; a program with many will see reads grow by them.
- `settledAt` on an order: its latest event once it is no longer open (`purchaseOrderSettledAt`).
- The `allocation` keys of `purchasingKeys` ([above](#derived-columns-and-tables)) find a request's orders, and serve the bounded purchasing saves too ([below](#parts-requests-and-purchase-orders-h5)).
- **Never short before the backfill.** Rows without the new columns are read whole; an order written before the allocation keys existed has no `settledAt` either, so it is read too. After the backfill, every order with columns has its allocation keys.
- **Index ranges** add a fixed number to the window's: two request ranges per readable aircraft and for stock, three plan ranges per readable aircraft, and one allocation-key lookup per request from before the window that it may keep, with one per order it finds that is not read already.

## Reads at the size test's volume

What each read costs by convex-test's transaction metrics on the size test's model, pinned in `convex/__golden__/historyCost.json`: 6 aircraft; per aircraft and year 300 flights, 12 work orders of 15 job cards, 30 problem reports, 60 flight plans, 30 parts requests and 20 purchase orders. The earlier years close their orders, and the newest year adds one edge per purchasing rule on three aircraft (`tests/fixtures/purchasingEdges.ts`). Every row reads the same at one, two and three fleet-years, and `historyCost.test.ts` holds each to within 10% of year 1, 4 MiB and a quarter of Convex's index ranges.

| Read                                  | Documents      | MiB          | Index ranges |
| ------------------------------------- | -------------- | ------------ | ------------ |
| Snapshot, administrator               | 5,297          | 6.90         | 629          |
| Snapshot, pilot (two of six aircraft) | 3,258          | 3.98         | 264          |
| Snapshot, owner                       | 1,735          | 1.02         | 69           |
| Snapshot, board                       | 1,814          | 1.04         | 77           |
| The window's history alone            | 2,448          | 3.88         | 349          |
| Work order save                       | 1,485          | 0.94         | 50           |
| Job card save                         | 1,239          | 0.75         | 36           |
| Job card evidence check               | 16             | 0.01         | 15           |
| Part unit cost                        | 1,079          | 0.73         | 58           |
| Parts request commands (five)         | 1,466 to 1,475 | 0.89 to 0.91 | 38 to 39     |
| Purchase order commands (six)         | 1,219 to 1,232 | 0.70 to 0.72 | 23 to 26     |
| Weekly summary, 7 days                | 1,038          | 0.63         | 32           |
| `history.costReport`                  | 40             | 0.02         | 27           |

- **Nothing else grows here:** the fixture's ADs record no compliance and no component moves, which ADR-0013 keeps complete and the load test shows growing ([below](#measured-at-20-fleet-years-s8-h5-release)).
- **Year 1 reads more for an administrator** than a real program would: the fixture dates every newest-year cost entry the day before seeding, so the window keeps that whole year of work orders. A program whose costs are entered as work is done keeps far fewer.
- **The Weekly summary row reads no change-log row:** the fixture created them all at seeding time, after the period, and the summary reads rows by creation time. Its periods are measured with rows created at their own time in [Weekly summary reads](#weekly-summary-reads).
- **The parts request commands** are save (new), edit, reserve, issue and cancel; **the purchase order commands** save (new), edit (allocated), issue, receipt, core shipped and close.

### System operations (2026-12-01)

At 20 fleet-years the load test measured the administrator's snapshot at about 12 s of wall time, against 1.6 s at one year, while its documents and bytes barely grew; one run in four was refused with "Your request timed out performing too many system operations", Convex's limit on time spent in database calls, apart from the one second of user code. Each index range and each `db.get` is one such call, so `convex/snapshotOps.test.ts` counts them apart from documents for an administrator, a mechanic, a pilot of two aircraft, an owner and a board member, at one and three fleet-years (more would not fit the test machine's memory). Its volume is the size test's with every fifth flight linked to its flight plan and a job card template from the oldest year, as real programs have; the counts are pinned in `convex/__golden__/snapshotOps.json`. Ranges, gets and documents must be the same at three years as at one, and the same once the plans are linked and the template added, but for the template's own row; the result must equal whole history narrowed by the window. `convex/snapshotWindow.test.ts` also gives two kept orders a second cost record, as the cost save makes before the backfill, and checks every role against whole history.

| Role     | Index ranges, 1 / 3 years, before | After     | Gets, before / after | Documents at 3 years, before / after |
| -------- | --------------------------------- | --------- | -------------------- | ------------------------------------ |
| Admin    | 819 / 879                         | 627 / 627 | 2 / 2                | 5,919 / 5,298                        |
| Mechanic | 376 / 376                         | 261 / 261 | 4 / 4                | 3,494 / 3,257                        |
| Pilot    | 376 / 436                         | 261 / 261 | 4 / 3                | 3,556 / 3,258                        |
| Owner    | 72 / 72                           | 66 / 66   | 3 / 3                | 1,760 / 1,736                        |
| Board    | 80 / 80                           | 74 / 74   | 3 / 3                | 1,839 / 1,815                        |

On the load test's own generated data, loaded into convex-test without the change log, the administrator's snapshot made 607 ranges and gets before, flat from one to twenty years, and 385 after, flat from one to three; a pilot of two aircraft 257 and 171, an owner 75 and 69, a board member 83 and 77. What changed:

- **Templates bounded nothing.** A job card on no work order counts toward none, but its creation time pulled the requests' `settledSince` back to it: a template from the program's first year made the snapshot read every request the aircraft settled since, with one allocation lookup each, about 30 ranges and documents per aircraft and year.
- **Flown plans were read twice:** each linked flight in the window looked its plan up by uuid, though the plan ranges had read it (180 of the administrator's 607 at the load test's volume).
- **Allocation lookups only where the window may keep the request,** and no order fetched again that the order ranges read.
- **No re-reads:** a cost-named order the caller cannot read, a kept order's recently closed job cards the window's ranges read, a pilot already among the members, and the five latest completions read twice per aircraft. A kept order's other job cards come through a new `taskCards` index, `workOrderClosed` (`[workOrderUuid, closedAt]`), which Convex builds from stored fields on deploy, with no backfill.

What still costs a range per record: each kept work order's earlier job cards, archived cards, cost records, files and evidence; each request from before the cutoff that the window may keep; each removed component's inspections; each transferred change-log row (a get); and the ranges that read rows without their derived columns, empty once the backfill has run (`REFACTOR_ROADMAP.md`). In the Convex runtime each document of a range is also a call of its own (`queryStreamNext`), so the documents a read takes still count.

## Measured at 20 fleet-years (S8, H5 release)

The load test's history-paging sweep (`scripts/loadtest/paging.sh`, [its README](../scripts/loadtest/README.md#the-history-paging-sweep)) loaded 1, 3, 10 and 20 years of the size test's program into a fresh local backend, ran the release steps after each import, and measured every operation below with the backend's own counts: bytes read as the 16 MiB limit counts them, index ranges, and user time. The volume is the generator's: 6 aircraft; per aircraft and year 300 flights, 60 flight plans, 30 problem reports, 12 work orders of 15 job cards, 30 parts requests, 20 purchase orders, 10 component movements and recurring AD compliance; 100 components, 30 inspections and 40 ADs per aircraft, and 300 stock records. The generator closes every request and order but the newest two per aircraft. Times are a shared four-core machine's, not Convex's cloud.

Measured on the H5 release (the purchasing window, the bounded parts-request and purchase-order saves, and the Weekly summary's single read of each change-log row). After each import `migrations:backfillHistoryColumns`, `migrations:rebuildRecordNumbers` and `migrations:rebuildCostLedger` each reached 0, and `migrations:reconcileCostLedger` returned `differing: 0`, at every size.

The plan's bar is 4 MiB read, 1,000 index ranges and 250 ms, a quarter of each limit; Convex refuses past 16 MiB, 4,096 ranges or 1 s. MiB read / index ranges / user ms, in bold where a cell misses the bar:

| Operation                                   | 1 year               | 3 years              | 10 years               | 20 years             |
| ------------------------------------------- | -------------------- | -------------------- | ---------------------- | -------------------- |
| Snapshot, administrator                     | **7.27 / 649 / 478** | **7.37 / 657 / 539** | **7.88 / 665 / 507**   | **8.84 / 673 / 606** |
| Snapshot, mechanic                          | **7.24 / 650 / 507** | **7.37 / 658 / 523** | **7.95 / 666 / 533**   | **8.80 / 674 / 632** |
| Snapshot, pilot of every aircraft           | **7.25 / 654 / 524** | **7.36 / 662 / 618** | **7.85 / 670 / 565**   | **8.84 / 678 / 578** |
| Snapshot, pilot of two aircraft             | **4.45 / 306 / 282** | **4.56 / 310 / 329** | **5.13 / 314 / 344**   | **6.00 / 318 / 382** |
| Snapshot, owner                             | 1.78 / 116 / 216     | 2.00 / 116 / 168     | 2.78 / 116 / 220       | 3.88 / 116 / 248     |
| Snapshot, board (the board view)            | **1.82 / 122 / 257** | 2.04 / 122 / 224     | 2.82 / 122 / 240       | **3.92 / 122 / 320** |
| Parts request save, numbered                | 1.22 / 70 / 181      | 1.45 / 70 / 155      | **2.22 / 70 / 251**    | **3.33 / 70 / 321**  |
| Parts request reserve or issue              | 1.29 / 89 / 160      | 1.52 / 91 / 180      | 2.30 / 92 / 237        | 3.42 / 93 / 243      |
| Purchase order save, numbered               | 0.86 / 46 / 140      | 0.95 / 46 / 140      | 1.25 / 46 / 152        | 1.69 / 46 / 175      |
| Work order save                             | 1.20 / 102 / 157     | 1.43 / 102 / 142     | 2.20 / 102 / 212       | **3.31 / 102 / 269** |
| New work order, numbered                    | 1.14 / 87 / 147      | 1.36 / 87 / 157      | 2.14 / 87 / 184        | **3.24 / 87 / 283**  |
| Job card save                               | 0.91 / 61 / 139      | 0.99 / 61 / 128      | 1.30 / 61 / 133        | 1.74 / 61 / 133      |
| New job card, numbered                      | 0.95 / 80 / 127      | 1.05 / 81 / 139      | 1.37 / 82 / 176        | 1.82 / 83 / 189      |
| Job card evidence (filing)                  | 0.02 / 44 / 49       | 0.02 / 44 / 51       | 0.02 / 44 / 51         | 0.02 / 44 / 74       |
| Part unit cost                              | 0.90 / 64 / 102      | 1.00 / 65 / 129      | 1.32 / 66 / 130        | 1.78 / 67 / 135      |
| AD save                                     | 1.06 / 57 / 131      | 1.28 / 57 / 184      | 2.07 / 57 / 188        | 3.20 / 57 / 179      |
| New flight                                  | 1.08 / 69 / 182      | 1.33 / 69 / 190      | 2.20 / 69 / 213        | **3.45 / 68 / 288**  |
| Held flight accepted, oldest year (S9)\*    | 1.20 / 365 / 169     | 2.10 / 966 / 243     | **5.26 / 3,067 / 786** | refused: 1 s         |
| Weekly summary, 7 days                      | 1.75 / 69 / 197      | 1.93 / 76 / 214      | 2.30 / 82 / 227        | 2.90 / 90 / 222      |
| Weekly summary, 31 days                     | 1.92 / 94 / 180      | 2.09 / 101 / 166     | 2.49 / 107 / 197       | **3.02 / 111 / 254** |
| Weekly summary, 365 days                    | 3.00 / 101 / 200     | 3.02 / 106 / 195     | 3.11 / 110 / 206       | 3.02 / 110 / 243     |
| History (change log), first page†           | 1.75 / 50 / 136      | 1.86 / 50 / 155      | 2.17 / 50 / 148        | 2.61 / 50 / 198      |
| `history.flights`, first / deep page        | 0.07 / 53 / 75       | 0.07 / 53 / 77       | 0.07 / 53 / 88         | 0.07 / 53 / 108      |
| `history.discrepancies`, first page         | 0.05 / 48 / 62       | 0.05 / 48 / 66       | 0.05 / 48 / 83         | 0.05 / 48 / 69       |
| `history.workOrders`, first page            | 2.39 / 168 / 226     | **3.39 / 219 / 276** | **3.39 / 219 / 266**   | **3.39 / 219 / 256** |
| `history.partsRequests`, first page (H5)    | 0.27 / 101 / 94      | 0.29 / 101 / 96      | 0.29 / 101 / 91        | 0.29 / 101 / 99      |
| `history.purchaseOrders`, first page (H5)   | 0.13 / 38 / 85       | 0.14 / 39 / 73       | 0.14 / 39 / 118        | 0.14 / 39 / 80       |
| `history.flightPlans`, first page (H5)      | 0.12 / 104 / 114     | 0.12 / 104 / 111     | 0.12 / 104 / 92        | 0.12 / 104 / 130     |
| `history.workOrder`, oldest year            | 0.06 / 72 / 62       | 0.06 / 72 / 84       | 0.06 / 72 / 90         | 0.06 / 72 / 91       |
| `history.records`, 100 from the oldest year | 0.16 / 174 / 78      | 0.16 / 174 / 68      | 0.16 / 174 / 73        | 0.16 / 174 / 71      |
| `history.flightsInRange`, 30 days           | 0.02 / 41 / 68       | 0.02 / 41 / 54       | 0.02 / 41 / 52         | 0.03 / 41 / 64       |
| `history.costReport`, this year             | 0.10 / 51 / 66       | 0.10 / 51 / 49       | 0.10 / 51 / 63         | 0.10 / 51 / 63       |

\* Measured before the review was bounded ([the bounded flight review](#the-bounded-flight-review)). Re-measured at 20 years on 1 Dec 2026, on a quiet machine, it read 2,328 documents and 1.89 MB in 123 to 151 ms of user time, with no timeout; index ranges were not counted.

† Measured before History's pages shared the Weekly summary's merge ([History's pages](#historys-pages)); not yet measured since.

The history pages are the administrator's; the mechanic's and the two-aircraft pilot's read the same or less (a non-administrator's purchase-order page is empty), apart from time: a work-order page takes up to 317 ms for a mechanic. Deep pages, from halfway back through the loaded years, read about the same as first pages. The Weekly summary's 7- and 31-day rows are by calendar days ending today.

**Against the pass criteria:**

- **Every operation succeeds at 20 years:** yes, since the held-flight review was bounded. Accepting a held flight from the oldest year passed one second when first measured (S9 in the table above); re-measured since, it takes 123 to 151 ms. Every snapshot succeeds.
- **The snapshot at 20 years within 10% of year 1:** no, for any role, but the growth is small: the administrator's reads 7.27 MiB at one year and 8.84 at twenty (4.52 to 5.74 MiB returned), and the owner's and board member's grow by about 0.11 MiB a year (0.24 to 0.63 and 0.68 to 1.57 MiB returned).
- **Four times headroom:** index ranges yes, for every operation but the held-flight review as measured before it was bounded (not counted since). Bytes no for the administrator's, mechanic's and pilots' snapshots, which read 4.45 to 7.27 MiB at year 1, before history grows, but at most 8.84 MiB at 20 years, about half the limit. Time no for the snapshots (up to 632 ms) and, at 20 years, several saves (up to 321 ms) and older work-order pages (up to 317 ms); none is near one second.

**What still grows.** The window's own reads are flat, as `historyCost.test.ts` holds, and so are every history page and the purchase order save's index ranges. What grows is what ADR-0013 keeps complete: the ADs' compliance history and component movement records, about 0.1 MiB read a year in every snapshot and every save that loads ADs or components whole. Per year at this volume: snapshots 0.08 (administrator) to 0.11 MiB (owner, board); the work order, parts request, AD and new-flight saves 0.11 to 0.12 MiB; the job card and purchase order saves 0.04 MiB; the Weekly summary's week 0.06 MiB. At these rates the administrator's snapshot would reach the 16 MiB limit after about a hundred years and the saves after more than a century; the 4 MiB bar is already passed by the snapshots and is reached by the work order, parts request, AD and new-flight saves at about 25 years.

**Other findings.**

- **The parts request and purchase order saves are bounded:** 3.33 and 1.69 MiB at 20 years, growing only by the stock, components and ADs they read whole (`REFACTOR_ROADMAP.md`).
- **The Weekly summary** reads 1.75 MiB for a week at one year and 2.90 at twenty. A month is not cut short up to 10 years; at 20 years it reaches the 3 MiB budget and says it was cut short, because what the visibility rule reads whole (component movements above all) leaves less of the budget for change-log rows. A year is cut short at every size, at 3.0 to 3.1 MiB.
- A page of older work orders still reads 3.39 MiB with each order's job cards and takes up to 317 ms (`REFACTOR_ROADMAP.md`).
- **Index ranges** follow the readable aircraft and the kept work orders, not history: the administrator's 649 to 673 from 1 to 20 years, since files are read by program and by work order (`convex/fileColumns.ts`).

## Weekly summary reads

The Summary (`auditHistory.summary`) once read about 15 MiB, 90 to 94% of Convex's limit, whenever a period reached its 4,000-row cut: it took 100 rows a round from the program's index, each readable aircraft's and the rows transfers listed, so a round read about 700 rows to count 100 and read the rest again on the next. It is bounded (option A). What each call reads now:

- **The caller's context and the records the visibility rule reads whole:** inventory, components and their movements, checklists, templates and expiring dates. About 0.8 MiB at the load test's first year and 1.6 MiB at its twentieth, as component movements grow.
- **Each change-log row once.** Each source is read 25 rows at a time from where it stopped, only from the period's first midnight up to the midnight after its last day, and a row is counted once every source has read past it. A row holds its record before and after: 2 to 4 KB, a work order's up to 15 KB.
- **Only the rows of an aircraft the program's index misses:** those another program wrote before the aircraft joined, and those with no program. Each such tag is a range of the `audit` index `aircraftProgram` (`[aircraftUuid, programUuid]`; no backfill, Convex builds it from stored fields), found by walking the aircraft's tags down from each side of the program's: one probe per tag, each reading that range's newest row, which the read then starts from, and one probe more per side. A range whose newest row is older than the period is not read. The rows transfers listed are read by id only once counted. A row two ranges hold is counted once. History's pages read the same ranges through the same merge (`convex/auditMerge.ts`).
- **The records hidden rows name,** three index ranges each, up to 100.
- **A byte budget beside the row budget.** The summary stops, and says the period was cut short, once the call has read 3 MiB (`SUMMARY_READ_BUDGET`), leaving 1 MiB of the 4 MiB bar for the round that crosses it. The 4,000-row and 100-record budgets stay.
- **The same rule decides each row,** from the same records: nothing the caller cannot see is counted, and nothing they can see is left out (`convex/auditSummary.test.ts` pins both against the earlier scan).

In the unit fixture (`convex/__golden__/historyCost.json`, `auditHistory.summary.*`), with each change-log row created at its own time (`seedProgramVolumeOverTime`) and periods ending the day before seeding; the same at one and three fleet-years:

| Period   | MiB / documents / index ranges | Cut short          |
| -------- | ------------------------------ | ------------------ |
| 7 days   | 0.84 / 1,134 / 35              | No                 |
| 31 days  | 1.26 / 1,368 / 45              | No                 |
| 365 days | 3.01 / 2,513 / 90              | Yes, at 1,475 rows |

- `historyCost.test.ts` holds every period to 4 MiB and a quarter of Convex's index ranges, the same at three fleet-years as at one, and checks that the week and the month are not cut short and the year is. `auditSummary.test.ts` checks the stop at 3 MiB with 30 KB rows.

### Why a quarter or a year is cut short

The load test finds 92- and 366-day summaries cut short at every size, and they should be: the periods' change-log rows do not fit the bar. In the generator's 20 years (129,672 rows, 3.7 KB on average as imported and 15 KB at most), the periods ending at its last row hold:

| Period   | Rows  | MiB of rows |
| -------- | ----- | ----------- |
| 7 days   | 216   | 0.89        |
| 31 days  | 372   | 1.07        |
| 92 days  | 1,458 | 4.89        |
| 366 days | 6,330 | 22.06       |

Beside the rows, a call reads the caller's context and what the visibility rule reads whole: about 2 MiB at 20 years (the 7-day summary's 2.90 MiB less its 0.89 MiB of rows). A quarter would need about 6.9 MiB and a year about 24 MiB: a quarter's rows alone pass the 4 MiB bar, and a year's pass Convex's 16 MiB limit on any one query. The 3 MiB budget stops both and says so; a month just reaches it at 20 years. No small change lets a quarter complete within the bar: it would take a budget above the bar, about 7 MiB, or reading less than whole rows, which hold each record before and after (`REFACTOR_ROADMAP.md`). Sharing History's merge changes nothing here: in the load test every row carries the program and no transfer is listed, so the summary already read each row once.

## History's pages

`auditHistory.page` pages the change log newest first: one record's rows (the `audit` index `entity`), one aircraft's (`aircraft`), or the whole program's. The load test found the program's page taking 6.6 to 7.1 s at 20 years with only 0.14 to 0.17 s of user time and a flat 2,984 documents read: the cost was in the reads, not the code. Each round read a page from the program's index, every readable aircraft's index and the transfers' listing, kept only the rows above the newest last row of a full page, and read the rest again on the next round. It now reads through the Weekly summary's merge (`convex/auditMerge.ts`):

- **The same ranges as the summary:** the program's index; the rows transfers listed, read by id only once a page takes them; and each readable aircraft's ranges the program's index misses ([above](#weekly-summary-reads)), not its whole index.
- **Each row once.** A range is read on from where it stopped; a row is taken once every range has read past it, and a row two ranges hold is taken once.
- **Reads sized to the page.** The program's index first reads the page and one row more, so `isDone` is exact; later reads take what the page still needs, scaled by how many of the rows judged so far were visible, up to 101 rows. A sparse range first reads one row, or starts from the newest row finding it read, and each later read takes twice the rows it has given the page so far, at most what the page needs. Missed ranges can overlap in time: an install that ran before rows carried a program has them on every aircraft, and a fleet transferred in together brings them at once. Sized this way, each range reads about what the page takes from it, not a page of its own.
- **The same budgets:** 4,000 rows read, each now counted once, and 100 records looked up; a page cut short resumes from the row it stopped at.
- **Equal to the earlier scan.** Short of the budgets, every page and cursor is the earlier one: `convex/auditPageEquivalence.test.ts` pages random histories with real transfers between three programs, whose uuids sort below and above the paged one, and rows with no program, for a program administrator, a two-aircraft member, the other programs' administrators and a system administrator in a program and in Unassigned records, at page sizes from 1 to 100, against the earlier scan kept as `tests/fixtures/legacyAuditPage.ts`; filtered pages and refusals too. One history moves records out and back in a fixed order: an aircraft through both other programs and back, another through two, and a location out twice, so the program above lists rows twice. `convex/auditHistory.test.ts` and the transfer tests in `convex/programs.test.ts` hold as before.

What a page of 50 reads in convex-test (`convex/auditPageCost.test.ts`, `convex/__golden__/auditPageCost.json`): six aircraft, 581 rows a stretch of history after 360 rows the program's index misses (legacy rows with no program, rows another program wrote before an aircraft joined, rows a transfer listed), at one and ten stretches; the last page is the 30 oldest rows. Documents / index ranges / change-log rows read (distinct):

| Page                          | Before                                       | After                 |
| ----------------------------- | -------------------------------------------- | --------------------- |
| Administrator, first          | 917 / 137 / 800 (403)                        | 70 / 33 / 53 (53)     |
| Administrator, halfway back   | 447 to 467 / 79 / 380 to 400 (333 to 353)    | 74 / 38 / 54 (54)     |
| Administrator, last           | 56 / 36 / 30 (30)                            | 58 / 54 / 32 (32)     |
| Member of two aircraft, first | 1,017 / 375 / 800 (336)                      | 177 / 145 / 157 (157) |
| Member, halfway back          | 884 to 1,017 / 375 / 667 to 800 (278 to 336) | 178 / 143 / 158 (158) |
| Member, last                  | 36 / 35 / 10 (10)                            | 36 / 40 / 10 (10)     |
| Fleet of 30, administrator†   | 940 to 3,040 / 74 / 900 to 3,000             | 310 / 254 / 270 (270) |
| Fleet of 30, member†          | 100 to 140 / 46 / 60 to 100                  | 96 to 97 / 66 / 57    |

† From the first row of the program's own index down, where every row is one another program wrote or one with no program, on 30 aircraft, overlapping in time: 10 rows of each range at one times the history and 100 at ten. The administrator's page is 100 rows, the member's 50. Before the sizing above, the administrator's page read 940 documents at one times and 4,144 at ten, where it was cut short at 56 rows by the 4,000-row budget.

- **Flat with history, each row once:** the test holds index ranges and change-log rows equal, and documents and bytes within 10%, at ten stretches and at one, and no row read twice; for the fleet, documents, bytes and index ranges within 10%, and full pages. Bytes read fell from 0.47 to 1.00 MB to 0.07 (administrator) and 0.20 MB (member).
- **Index ranges grow with the readable aircraft and their tags.** Finding an aircraft's other tags takes up to as many probes as it has tags, plus two; each missed range then costs a read or more once the page reaches it. Only the fleet's 30 aircraft of three other tags make that visible: 120 probes and 254 ranges against the earlier 74, on every page of the administrator's, the first included, while its documents fall to a third. At the end of history, where only the missed ranges are left, the probes outweigh what the merge saves (the last page above). About 100 aircraft of three tags would reach the plan's bar of 1,000 ranges; a list of each aircraft's tags would replace the probes (`REFACTOR_ROADMAP.md`).
- **What is left is the lookups:** 114 to 117 of the member's index ranges look up, three tables each, the records named by rows the rule hides, most of them other aircraft's (`REFACTOR_ROADMAP.md`); about 20 are the caller's context, what the rule reads whole and the transfers' listing; 8 or 9 read the change log. The administrator's page reads 14 or 15 ranges of change log, 13 of them finding the aircraft's other tags.
- **Not yet measured on the load test's backend.** There the page's documents grew only from 1,838 at one year to 2,984 at twenty while its time grew from 0.6 to 7 s, which points at each read's cost on a large database; reading a fifth (member) to a fifteenth (administrator) of the change-log rows should cut the time, but that is untested.

## What else the window changes

Not lookups by uuid, but lists and totals that shrink with the window:

- **Job cards screen** (`src/components/TaskCards.tsx:1903`) lists every job card, so older completed cards leave it. It has no Load older.
- **Flight log** counts and charts (`src/domain/flightLog.ts:83`) cover loaded flights (H2 labels the search). **Discrepancies** totals (`src/components/Discrepancies.tsx:233`) get the H3 label.
- **Oil use** (`src/domain/flightFluids.ts:173`, from `FlightLog.tsx:216`): an aircraft's oldest kept flight has no previous flight to measure against.
- **Suggestions** (`GuidedFlight.tsx:764`, `src/domain/flightSuggestions.ts:40`): an aircraft not flown for six months loses its last destination. The **forecast** (`forecast.ts:393`) falls back to six months of flights.
- **Costs report and board totals** (`src/domain/costs/report.ts:38`, `:142`; `costs/workOrderCosts.ts:126`): the board totals from `costLedger`, and the Costs screen from `history.costReport`.
- **Paper check** (`src/domain/reconciliation.ts:150`, `:155`) and the **records package** (`recordsPackage.ts:329`, `:338`, `:414`) use the paged queries (H4).
- **Owner portal** (`src/components/OwnerPortal.tsx`) lists the latest completed work orders by `RECENT_COMPLETED_WORK_ORDERS`, the number the window keeps.
