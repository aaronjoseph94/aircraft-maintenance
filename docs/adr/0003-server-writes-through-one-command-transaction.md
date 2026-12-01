---
status: accepted
date: 2026-11-01
---

# Server writes go through one command-transaction module

Twenty-two Convex mutations in seventeen files hand-write the same sequence around a tested domain applier: check the Flight Program context, hydrate a partial Snapshot from payload-blob tables, call the applier, diff, upsert rows, replay the applier's audit entries, and sometimes de-duplicate by request id. We decided to give that sequence one interface, a `runCommand` module in `convex/`, and move all twenty-two mutations onto it in one change rather than in stages, so that two persistence styles never coexist.

The module's interface fixes these invariants for every command:

- The domain applier contract `(snapshot, command) => void` is unchanged; `runCommand` owns hydrate, diff and persist.
- Every command carries a request id, recorded in one `commandRequests` table (the former `managementRequests`); a replay returns the earlier outcome and writes nothing.
- A command whose record versions are stale is rejected with a `ConvexError`, uniformly, instead of last-writer-wins.
- `runCommand` is the sole writer of audit rows for commands: it replays the applier's entries stamped with `programUuid` and `aircraftUuid`. The per-mutation summary rows and the seven raw `ctx.db.insert("audit", …)` calls are removed. `access.audit()` remains for non-command mutations (administration, uploads).
- Only the collections a command declares in its `needs` list are hydrated; the rest are `undefined`, never an empty array, so a rule that reads an unloaded collection fails loudly.
- One post-apply hook receives the context and the applied Snapshot, for the work-order job scheduling that must run between apply and persist.
- Commands that carry no version today (management, parts requests, fleet, engine trends) gain a version of the record they target; there is no exemption list.
- The applier's parameter is typed as a partial Snapshot (only the declared `needs` are present), so the compiler, not a runtime surprise, reports a rule that reads an unloaded collection.
- A replayed command returns success with no payload; the reactive snapshot query already carries its effect.

## Considered options

- Keep per-mutation glue and add tests to each (rejected: the glue is the same code eighteen times; the bugs it has produced, such as audit rows without `programUuid`, recur per copy).
- Change appliers to return results instead of mutating (rejected for now: 66 tested domain modules and the demo adapter speak the mutate-in-place contract).
- Introduce the shared command table for the demo adapter in the same change (deferred: server-only first, demo parity follows once the table shape has proven itself).

## Consequences

- The per-mutation convex-test glue suites are replaced by one `runCommand` suite covering hydrate, persist, audit stamping, idempotency and version rejection for each persistence shape, plus one happy-path test per command.
- Command schemas that lack a request id or a version field gain them; the client already generates request ids for offline operations.
- `docs/maintenance-workflows.md`'s promise that every write checks record versions and audits in the same transaction becomes true in one place.

## Status

Implemented in part.

- **Done.** `convex/runCommand.ts` owns the transaction and `writeAudit` is the single audit insert. The payload-table writes of twelve command files go through `writeChanged`, which encodes rows with the codec in `convex/collections.ts`, rewrites only rows that changed and never deletes; a new record whose uuid is stored outside the rows the command loaded is refused with one `ConvexError`, "Record belongs to another Flight Program.", for every record type.
- **Change-log entries.** Appliers record their own entries through `auditEntry` (`src/domain/changeLog.ts`), and the mutation replays them: AD, deferral, resolution, discrepancy parts, checklist, job card, fleet, costs, recurring parts, parts requests, purchase orders, flight plans, templates, flight submission and review, the `workOrder.<action>` summary row and `inspection.component_transferred`. Each entry names its Flight Program (the aircraft's, else the active one, or the program a fleet command saves); stored rows keep their values. `CommandLog.replayOldestFirst` writes a change log kept newest first in the order the changes happened.
- **Request ids.** Every `runCommand` command accepts one, recorded in `commandRequests`; a replay succeeds with no payload and writes nothing, and reusing an id for another payload is refused. The id is optional, so a command sent without one runs each time. Exceptions: `operations.submit`, idempotent on the outbox entry's uuid; parts requests and purchase orders, which keep their required ids, replayed from the record history; and `operations.reviewFlight`, whose id is required so that a review sent again is never applied twice. `managementRequests` is retired but still declared in `convex/schema.ts`: nothing reads or writes it, and a production deployment that predates the switch may hold rows, which Convex refuses to deploy a schema without. A later change drops it once it is empty; until then a request id recorded there before the switch is not replayed.
- **Still open.** Uniform stale-version rejection, `undefined` for unloaded collections and the partial-Snapshot type. The work-order summary row is composed by the mutation and the demo, not by `saveWorkOrder`; the demo writes no `inspection.component_transferred` rows; rows written through `access.audit()`, such as account, attachment, manual, FAA and template-copy resumption rows, name no program.
