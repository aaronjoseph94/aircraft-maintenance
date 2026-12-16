# Getting started: mechanics and inspectors

> **In short:** check what is due, take a discrepancy or an inspection into a work order, record the work on job cards and sign them off, then close the order and print the logbook entry for signature. These are safety records: a mistake is fixed by adding a correction with a reason, never by changing history.

## The daily round

```mermaid
flowchart LR
  A["Check aircraft status<br/>and what is due"] --> B["Discrepancy, inspection<br/>or component requirement"]
  B --> C["Add to a work order"]
  C --> D["Job cards: technician signs,<br/>then a different inspector"]
  D --> E["Close the work order"]
  E --> F["Logbook entry,<br/>signed on paper"]
  F --> G["Record resolution<br/>on the discrepancy"]
```

Closing a work order records inspection compliance, so the aircraft's computed status can change: an inspection completed on the order is no longer due soon or overdue. Closing never resolves a discrepancy, and never changes the operational status stored on the aircraft's profile ("Profile status"): record the resolution on the discrepancy itself.

## 1. See which aircraft may fly and what is due

<img src="../images/aircraft-status.png" alt="The aircraft dialog for demo aircraft N206DF: Due soon, OK to fly with the reason 100-hour inspection due soon, its Hobbs, tach and landings and inspection schedules" width="720">

Each aircraft shows one status (airworthy, due soon or grounded) and the reasons for it. **Alerts** and **Planning** list what is coming due.

```mermaid
flowchart TD
  L["A maintenance limit"] --> U{"Usage or calendar?"}
  U -->|"hours, cycles, landings"| U0["Overdue at 0 remaining:<br/>the next flight would exceed it"]
  U -->|"calendar date"| C0["Due soon through the due date,<br/>overdue from the next day"]
  U0 --> G["An overdue inspection, component<br/>requirement or AD grounds the aircraft"]
  C0 --> G
```

Component screens call a usage limit at exactly 0 "Due now" and one beyond it "Past due"; both are overdue ([GLOSSARY](../../GLOSSARY.md), "Overdue").

<img src="../wiki/images/alerts.png" alt="The Alerts page, What needs attention, with two Coming due alerts for the demo aircraft N182DF and N206DF" width="720">

## 2. Report or pick up a discrepancy

<img src="../images/phone-report-problem.png" alt="The Report a problem form on a phone for N206DF, describing a crack in the left wingtip fairing, with Aircraft not airworthy until resolved ticked" width="260">

Anyone with discrepancy permission can report a problem, on a phone and offline too. **Aircraft not airworthy until resolved** grounds the aircraft until the report is resolved or deferred. Use **Add to work order** on the discrepancy to take it into the work.

## 3. Work the order

<img src="../images/work-order.png" alt="Work order WO-2026-0001 for N206DF: supervisor, priority and status, the requested 100-hour inspection, and the aircraft readings captured when the order opened" width="720">

- Opening an order records the aircraft's readings at that moment.
- Each requested task can carry job cards copied from templates. A task with job cards can be completed only when every card that is not canceled is completed and signed.
- On a job card the technician signs first; the inspection signoff must be by a different person with an approved mechanic, repairman or inspection authorization certificate. Editing a card's content clears its signoffs ([job card signoff rules](../wiki/Job-Card-Signoff-Rules.md)).
- Creating or changing an order needs maintenance permission and a connection.

## 4. Close out and write the logbook entry

<img src="../images/logbook-entry.png" alt="The sample log book entry on a work order: aircraft identity and times, the work order number, Task 1 100-hour inspection performed, and blank certificate and signature lines" width="720">

To complete an order, complete or cancel every task, include at least one completed task or job card in the log book entry, and enter a completion date and release outcome. Close-out records compliance for the completed inspections in the same transaction. Then **Details → Generate logbook entry** gives the unsigned 14 CFR 43.9 or 43.11 wording as text or a PDF ([logbook entries](../logbook-entries.md)).

A closed order keeps its close-out. A mistake found later is fixed with **Save correction** and a reason, which keeps the earlier record in its history ([Work orders](../work-orders.md#correcting-a-closed-order)).

## More

- Every screen step by step: the [mechanic and inspector guide](../wiki/Mechanic.md).
- [Work orders](../work-orders.md), [job cards](../task-cards.md), [airworthiness directives](../airworthiness.md) and [maintenance workflows](../maintenance-workflows.md).
- File your certificate before your first inspection signoff ([user certifications](../user-certifications.md)).
