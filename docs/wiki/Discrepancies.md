# Discrepancies

[User guide](Home.md)

A **discrepancy** is a defect reported on an aircraft. It stays open until it
is resolved or deferred. "Problem" is the act of reporting; "discrepancy" is
the record. The screen is under **Fly**.

![The Discrepancies list with one open report](images/discrepancies.png)

## From report to fixed

**What this is for:** to see the whole life of a defect before the steps.

**Example:** the demo has one open report: "Left landing light is intermittent"
on N208DF. A pilot reports it, a mechanic fixes it, and the record keeps every
step.

```mermaid
flowchart TD
  A["Pilot reports the problem"] --> B{"Aircraft not airworthy?"}
  B -->|"yes"| C["Grounded"]
  B -->|"no"| D["Open"]
  C -->|"MEL or 91.213 deferral"| E["Deferred: flies with a placard"]
  C --> F["Mechanic adds it to a work order"]
  D --> F
  E --> F
  F --> G["Work signed off"]
  G --> R["Record resolution"]
  R --> H["Mark resolved"]
```

Reporting, deferring and resolving happen on this screen. The work order
and its signoff are covered in [Work orders](Work-Orders.md) and
[Job cards and signoff](Job-Cards.md).

## The screen

| Part              | Shows                                                           |
| ----------------- | --------------------------------------------------------------- |
| Tiles             | Open, Grounding, Deferred, Resolved this month                  |
| **Open**, **All** | Open reports only, or every report                              |
| Each row          | The problem, the aircraft, who reported it and when, its status |

A report's status, and what moves it:

```mermaid
stateDiagram-v2
  state "Open" as Open
  state "Grounds aircraft" as Grounds
  state "Deferred" as Deferred
  state "Deferral expired" as Expired
  state "Resolved" as Resolved
  [*] --> Open: Report a problem
  [*] --> Grounds: reported as not airworthy
  Open --> Deferred: Defer (MEL / 91.213)
  Grounds --> Deferred: Defer (MEL / 91.213)
  Deferred --> Expired: MEL repair interval runs out
  Open --> Resolved: Record resolution
  Grounds --> Resolved: Record resolution
  Deferred --> Resolved: Record resolution
  Expired --> Resolved: Record resolution
  Resolved --> [*]
```

**Grounds aircraft** and **Deferral expired** ground the aircraft; the other
statuses do not. A work order holds the repair but never changes the status.

## Report a problem

**What this is for:** to put a defect on record. Anyone with "Report
discrepancies" permission can report, online or offline.

**Example:** Jordan Lee lands N206DF at KFDK and finds a crack in the left wingtip fairing. The crack is growing, so Jordan marks it not airworthy.

1. Choose **Report a problem**.
2. Choose the **Aircraft** and answer **What did you observe?**
3. Tick **Aircraft not airworthy until resolved** if it must not fly. The
   aircraft is then grounded until the report is resolved or deferred.
4. Choose **Save report**.

![The report form on a phone, with the grounding box ticked](images/fly-discrepancy-report-1.png)

**What you'll see afterwards:** the report in the list. The **Open** and
**Grounding** tiles each go up by one, and N206DF reads **Not OK to fly**.

![The list after saving: Open is 2 and Grounding is 1](images/fly-discrepancy-report-2.png)

A pilot can also report from the flight form's **Discrepancy** field.

**If something goes wrong:**

- A description that is empty or only spaces is refused: "Describe what was
  observed in 1–5000 characters." This applies to every way of reporting, so an
  aircraft is never grounded with no reason shown.
- "You have too many open problem reports": see the limits below.
- Offline: the report is saved on the device and sent when you reconnect.

The limits on open reports are in [Limits and older reports](Discrepancy-Limits-and-Extras.md#limits-on-open-reports).

## Resolve a problem

**What this is for:** to close a report once the defect is fixed. Needs
"Resolve discrepancies online" permission and a connection.

**Example:** a mechanic replaces the connector on N208DF's left landing light
and resolves the report.

1. Choose **Record resolution** on the report.
2. Answer **What fixed the problem?**
3. Choose **Mark resolved**.

"Your name, the time, and this explanation will remain in the history."
Resolved reports are read-only.

**What you'll see afterwards:** the report leaves **Open** and counts under
**Resolved this month**. A grounded aircraft is released if nothing else grounds
it.

## Defer a problem

**What this is for:** to let an aircraft fly with a known defect when the
rules allow it. It needs the same permission as resolving.

**Example:** the landing light on N208DF cannot be fixed before tomorrow's
daytime flight. A mechanic defers it under the operator's MEL as category C.

Choose **Defer (MEL / 91.213)** on the report (under **More actions** on a
phone).

![The defer form](images/defer.png)

1. Choose the **Deferral basis**: **Minimum Equipment List (MEL) item** or
   **14 CFR 91.213(d) inoperative equipment**.
2. Enter **Date the defect was found**. The repair interval counts from this
   day, not the day you defer.
3. For an MEL item: the **MEL item number** and **Repair category**, and for
   category A the **Days allowed by the MEL**. For 91.213(d): tick the
   confirmation that the equipment was determined not to be a hazard and is
   removed or deactivated and placarded.
4. Enter the **Placard text**.
5. Choose **Record deferral**.

**What you'll see afterwards:** the report reads **Deferred**, the aircraft is
no longer grounded by it, and the placard text is on record.

| Category  | Repair interval, after the day the defect was found |
| --------- | --------------------------------------------------- |
| A         | The days the MEL states (1 to 365)                  |
| B         | 3 calendar days                                     |
| C         | 10 calendar days                                    |
| D         | 120 calendar days                                   |
| 91.213(d) | No expiry                                           |

An expired deferral grounds the aircraft. The deferral is recorded with your
name and today's date; the deferral date must be today. Resolving the
discrepancy ends the deferral.

**If something goes wrong:** a category A deferral needs the **Days allowed by
the MEL** (1 to 365). An expired deferral grounds the aircraft again, so resolve
the report before it runs out.

## More

[Other actions on a report](Discrepancy-Limits-and-Extras.md#other-actions-on-a-report) (parts, job card templates, work orders) and
[loading older reports](Discrepancy-Limits-and-Extras.md#load-older) are on their own page.
