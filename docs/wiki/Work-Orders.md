# Work orders

[User guide](Home.md)

A **work order** (`WO-YYYY-NNNN`) holds the requested work on one aircraft,
from opening to close-out. It is under **Maintain**. Closing it records inspection compliance, moves the parts you installed or removed and locks the hours.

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

Use the tiles (Open, In progress, Closed this month), the search box and the
**Aircraft** filter. Tick **Include closed work orders** to see completed and
cancelled orders, and **Load older** to fetch more ([below](#load-older)).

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
aircraft's current readings; later flights do not change them. On a problem
report, inspection, AD action or component requirement, **Add to work order**
offers only open orders on that aircraft.

If something goes wrong: a refused field is named in the message. If no
aircraft can be picked, you need maintenance permission on it. If "Preparing
job cards: X of Y" stops, choose **Resume preparation**.

## Work the order

- **Tasks:** each task has a **Status** list: `requested`, `in-progress`, `parts-delay`, `completed` or `cancelled`. Reorder tasks with **Move up** and **Move down**.
- **Job cards:** open one to record work and signoffs
  ([Job cards](Job-Cards.md)). **Add missing job card templates** never makes
  duplicates.
- **Parts:** **Request parts for task** on a saved task
  ([Parts](Inventory-and-Parts-Requests.md#parts-requests)).
- **Records:** attach PDF, JPEG or PNG files up to 7 MiB each after opening.
- **Costs:** see [Work order costs](Work-Order-Costs.md).

You set the order's own **Status** from the list `open`, `in-progress`, `awaiting-approval`, `parts-delay`, `completed` or `cancelled`. It does not follow its tasks.

```mermaid
stateDiagram-v2
    state "open, in-progress, awaiting-approval or parts-delay" as Working
  [*] --> Working: Open work order
  Working --> completed: Close-out
  Working --> cancelled: Set Status to cancelled
  completed --> completed: Save correction
  cancelled --> cancelled: Save correction
```

A task with job cards can be marked completed only when every card that is not canceled is completed with its required signoffs. A canceled card does not block the task.

### Cancel a work order

1. Open the order and set **Status** to `cancelled`.
2. Choose **Save work order**.
3. Confirm the warning. Cancelling is permanent, like closing.

Every job card must be completed or canceled first. A cancelled order keeps its status and items; correct its header, notes or wording later with **Save correction**.

## Close-out

**What this is for:** finishing the job and freezing the record.

**Example:** The landing light connector is fixed and its card is signed.

1. Complete or cancel every task. Every job card must be completed or
   cancelled. Tick **Include in log book entry** on at least one completed task
   or job card, unless component work (repaired, overhauled, installed or
   removed) already describes the job.
2. Set **Status** to completed. Under **Closeout**, enter the **Completion
   date** and choose a **Release statement**.
3. Confirm the total time, Hobbs, tach, landings and (on a turbine) cycles.
   They must fall between the opening readings and the current totals.
4. Under **Component work performed**, choose for each component: **Inspected
   / serviced only**, **Repaired**, **Overhauled** or **Repaired and
   overhauled**.
5. Choose **Save work order** and confirm: "Closing this work order is
   permanent."
   If a task, a job card, the completion date, the release outcome or the log
   book wording is missing, the form tells you first and does not ask.

You will see the order read-only. Closing never stores placeholder text; a
release statement or work description you leave empty is refused.

| Close-out does                                        | Close-out does not                     |
| ----------------------------------------------------- | -------------------------------------- |
| Records compliance for completed inspections          | Resolve problem reports                |
| Applies planned component installs and removals       | Record AD compliance                   |
| Sets time since repair or overhaul back to zero       | Change the aircraft's status by itself |
| Freezes readings, work performed and your certificate | Sign the paper logbook                 |

If something goes wrong: a reading outside the opening and current totals is
refused, so check for a typo. A completion date before a completed card's date
is refused. A component marked for review changed after you opened the order.

## Logbook entry

After close-out, generate the logbook text from **Details → Generate logbook
entry**. Exporting is not a signature; you sign the paper logbook. Steps are
in [Logbook entries](Logbook-Entries.md).

## Correct a closed order

**What this is for:** fixing a typo without changing history.

A closed order is corrected in its own form, never reopened. Turn on
**Include closed work orders**, choose **Details**, change what is wrong and
enter a **Reason for the change**, then choose **Save correction**.

- **You can change:** the date opened, supervisor, scope, priority, completion
  date, release statement, each task's notes, parts delay and manual
  reference, and **Work performed / logbook wording**.
- **You can't change:** the status, number, aircraft, the task list and each
  task's status, component work, header components and close-out figures. They
  are shown grayed out with "Recorded at close-out. It cannot change."
- A completed order keeps its completion date, release statement and recorded
  wording: clearing one is refused.
- The original is kept. Each correction is listed under **Revisions** with its
  reason, and the logbook entry prints the corrected wording. Compliance,
  component tracking, job cards, parts and costs stay as recorded.
- After 100 corrections, or when the order's record is full, the next save is
  refused: "This work order has reached 100 revisions. No further corrections
  can be saved." Contact support. A very large order can be refused its first
  correction: "This work order is too large to correct…"; contact support.
- If you change the completion date, compliance and component records from
  the close-out stay dated as recorded: "Compliance and component records from
  this close-out stay dated <date>. Correct them under Inspections and
  Components."
- While the completion date differs from the close-out's, the order's
  component close-out can't be corrected: set the completion date back first,
  correct the component work, then change the date again.
- If a job card was set back after the order closed, a notice names it: "Job
  card TC-… was set back to Ready after this work order was closed." Correct
  the card on its own.

## When two people save at once

If someone saved after you opened the order, you see "This record was changed
by someone else. Review the differences." See
[Troubleshooting](Troubleshooting.md#this-record-was-changed-by-someone-else).

## Load older

The device holds open orders, those changed in the last 3 months, and the 5
latest completed orders per aircraft. Tick **Include closed work orders**,
then **Load older** to fetch more. Needs a connection.
