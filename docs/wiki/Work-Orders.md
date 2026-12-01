# Work orders

[User guide](Home.md)

A **work order** (`WO-YYYY-NNNN`) holds the requested work on one aircraft,
from opening to close-out. It is under **Maintain**. Closing it records
inspection compliance, applies component movements and freezes the readings.

Creating or changing an order needs maintenance permission and a connection.
Offline, you see "Cached work orders are available. Reconnect to make
changes."

```mermaid
flowchart LR
  A["Open"] --> B["Tasks"]
  B --> C["Parts"]
  C --> D["Job cards signed"]
  D --> E["Close-out"]
  E --> F["Logbook entry"]
```

## The list

| Control                        | Does                                                       |
| ------------------------------ | ---------------------------------------------------------- |
| Tiles                          | Open, In progress, Closed this month                       |
| Search                         | Number, registration, supervisor, scope and requested work |
| **Aircraft**                   | One aircraft or all                                        |
| **Include closed work orders** | Shows completed and cancelled orders                       |
| **Load older**                 | Fetches older closed orders ([below](#load-older))         |

## Open a work order

**What this is for:** gathering the work on one aircraft in one place.

**Example:** N208DF has an open problem report about the left landing light.
You open a work order for it.

![The Open work order form](images/open-work-order.png)

1. Choose **Open work order**.
2. Choose the **Aircraft**, N208DF. Leave **Work order number** blank to get
   the next number. The number cannot change after the first save.
3. Enter **Date opened**, **Supervisor** and **Priority** (routine, high,
   urgent).
4. Under **Requested work**, choose **Existing work item**, pick the problem
   report, then **Add selected work**. You can also use **Add requested work**
   (free text) or **Install/remove component**.
5. Under **Component times in header**, tick the engines or propellers whose
   times belong on the order.
6. Choose **Open work order**.

You will see the order in the list with its tasks. Opening records the
aircraft's current readings; later flights do not change them.

On a problem report, inspection, AD action or component requirement, **Add to
work order** offers only open orders on that aircraft.

If something goes wrong:

- A field is refused: the message names the field. Fix it and save again.
- No aircraft to pick: you need maintenance permission on it.
- "Preparing job cards: X of Y": wait, or choose **Resume preparation** if it
  stops.

## Work the order

| Task                         | How                                                                                                  |
| ---------------------------- | ---------------------------------------------------------------------------------------------------- |
| Track each task              | Status: requested, in progress, delayed for parts, completed, cancelled                              |
| Reorder tasks                | **Move up**, **Move down**, then **Save work order**                                                 |
| Job cards                    | Open one to record work and signoffs ([Job cards](Job-Cards.md))                                     |
| Add job cards from templates | **Add missing job card templates**; it never makes duplicates                                        |
| Request parts                | **Request parts for task** on a saved task ([Parts](Inventory-and-Parts-Requests.md#parts-requests)) |
| Attach records               | PDF, JPEG or PNG, up to 7 MiB each, after the order is opened                                        |
| Costs                        | **Add labor**: mechanics and administrators. **Add cost** and totals: Flight Program administrators. |

You set the order's own **Status**; it does not follow its tasks.

```mermaid
stateDiagram-v2
  state "open, in-progress, awaiting-approval or parts-delay" as Working
  [*] --> Working: Open work order
  Working --> Completed: Close-out
  Working --> Cancelled: every job card completed or canceled
  Completed --> Completed: Revise work order
  Cancelled --> Cancelled: Revise work order
```

A task with job cards can be marked completed only when every card is
completed with its required signoffs.

## Close-out

**What this is for:** finishing the job and freezing the record.

**Example:** The landing light connector is fixed and its card is signed.

1. Complete or cancel every task. Every job card must be completed or
   cancelled.
2. Set **Status** to completed. Under **Closeout**, enter the **Completion
   date** and choose a **Release statement**.
3. Confirm the total time, Hobbs, tach, landings and (on a turbine) cycles.
   They must fall between the opening readings and the current totals.
4. Under **Component work performed**, choose for each component: **Inspected
   / serviced only**, **Repaired**, **Overhauled** or **Repaired and
   overhauled**.
5. Choose **Save work order** and confirm: "Closing this work order is
   permanent."

You will see the order read-only. Closing never stores placeholder text; a
release statement or work description you leave empty is refused.

| Close-out does                                        | Close-out does not                     |
| ----------------------------------------------------- | -------------------------------------- |
| Records compliance for completed inspections          | Resolve problem reports                |
| Applies planned component installs and removals       | Record AD compliance                   |
| Resets TSR on repair, TSO on overhaul                 | Change the aircraft's status by itself |
| Freezes readings, work performed and your certificate | Sign the paper logbook                 |

If something goes wrong:

- A reading is refused: it is outside the opening and current totals. Check
  for a typo.
- Completion date refused: it cannot be before a completed card's date.
- A component needs review: it changed after you opened the order.

## Logbook entry

After close-out, generate the logbook text from **Details → Generate logbook
entry**. Exporting is not a signature; you sign the paper logbook. Steps are
in [Logbook entries](Logbook-Entries.md).

## Revise a closed order

**What this is for:** fixing a typo without changing history.

Closed orders are never edited. Choose **Revise work order** and enter a
**Reason for revision**. You can correct the supervisor, scope, release
outcome and **Work performed / logbook wording**. The original is kept and
each revision is listed. Dates, readings, task completion, compliance and
component tracking stay as recorded.

## When two people save at once

If someone saved after you opened the order, you see "This record was changed
by someone else. Review the differences." See
[Troubleshooting](Troubleshooting.md#this-record-was-changed-by-someone-else).

## Load older

The device holds open orders, those changed in the last 3 months, and the 5
latest completed orders per aircraft. Tick **Include closed work orders**,
then **Load older** to fetch more. Needs a connection.
