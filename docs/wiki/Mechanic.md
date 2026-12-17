# Mechanic and inspector guide

[User guide](Home.md)

You keep the aircraft's maintenance current: inspections, ADs (airworthiness
directives, the FAA's mandatory fixes), component limits, work orders and job
cards. This page is your start. Each task below links to the full steps.

The default **Maintenance technicians** group can report and resolve problems
and manage maintenance on its aircraft. Changes need a connection. Records
already on the device stay readable offline ([Offline](Offline.md)).

The same group works the program's stock: **Inventory** and **Vendors** are in
your menu, where you add, edit, receive, issue and adjust stock and keep the
vendor list ([Inventory](Inventory-and-Parts-Requests.md#inventory)). Purchase
orders, costs, issuing against a request and low-stock alerts stay with the
Flight Program administrators.

In the demo, you are signed in as Alex Morgan, an administrator, so every
button works. The demo has three aircraft: N206DF, N208DF and N182DF.

## The rule that matters most: you add, you never change

These are safety records. To fix a mistake, add a **correction** with a
**reason**. The original stays visible. That is why a closed work order is
read-only and a cleared signoff stays in the card's history. A work order's
number cannot change after its first save. You will meet this as **Revise work
order**, **Correct entry** and **Reason for change**.

## A work order's life

```mermaid
flowchart LR
  A["Open the work order"] --> B["Add tasks"]
  B --> C["Request and use parts"]
  C --> D["Sign each job card"]
  D --> E["Close the work order"]
  E --> F["Logbook entry, signed on paper"]
  F --> R["Record resolution on the problem report"]
  R --> M["Mark resolved"]
  E -.->|"mistake found later"| G["Revise with a reason"]
```

Before closing, you can still change tasks and cards. After it, you can only
add a revision.

## See what is due

**What this is for:** spotting work before it grounds an aircraft.

**Example:** The 100-hour inspection on N206DF is due at 2350 hours, and the
aircraft has 2341.2. You check **Planning** to see when it will be reached.

1. Open **Planning** under **Maintain** and choose **Next 30 days**.
2. Read the tiles: **Next 30 days**, **Overdue**, **Aircraft affected**.

![Planning: counts and the projected workload](images/planning.png)

Dates for hours limits are estimates. More in
[Planning and due items](Planning-and-Due-Items.md).

## Open a work order

**What this is for:** one place that holds the work on one aircraft.

**Example:** N208DF has an open problem report: the left landing light is
intermittent. You open a work order for it.

1. Choose **Open work order** on **Work orders**.
2. Choose **N208DF**. Leave **Work order number** blank.
3. Enter **Date opened**, **Supervisor** and **Priority**.
4. Under **Requested work**, choose the problem report.
5. Choose **Add selected work**.
6. Choose **Open work order**.

![The Open work order form](images/open-work-order.png)

The new order, such as `WO-2026-0001`, appears in the list. Fixes:
[Work orders](Work-Orders.md#open-a-work-order).

## Add an inspection and its tasks

**What this is for:** tracking something that repeats, like an annual.

**Example:** You add a 50-hour oil check for N182DF.

1. Open **Inspections** and choose **New inspection**.
2. Choose the aircraft, then enter the reference, intervals and last-done
   values.
3. Choose **Save inspection**.
4. To work it, choose **Add to work order** on its row.

![The New inspection form](images/mech-new-inspection.png)

You will see the inspection in the list with a meter of what remains. See
[Inspections and ADs](Inspections-and-ADs.md#add-an-inspection).

## Record work on a job card and sign off

**What this is for:** proving who did what, and who checked it.

**Example:** You fix the landing light connector on N208DF and sign. A second
qualified person signs as inspector.

1. Open the job card from its work order.
2. Enter the **Completion date** and **Actual work performed**, then save.
3. Choose **Technician signoff**.
4. If **Inspection signoff required** is ticked, another person chooses
   **Inspection signoff**.
5. Set the status to **completed** and save.

![A job card with its signoffs](images/job-card.png)

You will see both signoffs on the card. Details and every refusal message:
[Job cards](Job-Cards.md#complete-and-sign-a-job-card).

## Install or remove a component

**Example:** The engine on N206DF goes to a shop. In **Components**, choose
**Details** on the engine, then **Move / service**, pick the work order and
storage location, and choose **Add movement to work order**.

![Component service: planning a movement on a work order](images/mech-component-service.png)

The part does not move until you close the work order. See
[Components](Components.md#install-or-remove-a-component).

## Record AD compliance

**What this is for:** showing the FAA that a directive was done.

**Example:** AD 2019-99-02 on N208DF is the demo's cargo pod drain fitting AD.
The demo marks it Not applicable and gives it no actions, so **Record compliance** does not appear. On an applicable AD, the steps are:

1. Open **Airworthiness directives**.
2. Choose **Details** on the AD.
3. Choose **Record compliance** on the action.
4. Enter the method, date, counters and your certificate.
5. Choose **Save compliance**.

![The Airworthiness directives screen](images/airworthiness.png)

Closing a work order does not do this. The button is off until the AD is
reviewed as applicable. See
[Inspections and ADs](Inspections-and-ADs.md#record-ad-compliance).

If an entry is wrong, choose **Correct entry** in the compliance history and
give a reason. You can correct it even when it is out of order with the entries
around it; the entry with the latest date sets the next due. See
[Correct a compliance entry](Inspections-and-ADs.md#correct-a-compliance-entry).

## Close a work order and write the logbook entry

**What this is for:** finishing the job and making the legal record.

**Example:** The light is fixed and the card is signed. You close the order,
then mark the problem report resolved.

1. Complete or cancel every task.
2. On the work order, set **Status** to completed.
3. Fill in **Closeout**.
4. Choose **Save work order** and confirm the warning.
5. On the closed order, choose **Details**, then **Generate logbook entry**.
6. Sign the paper logbook.
7. Open **Discrepancies** and choose **Record resolution** on the report.
8. Answer **What fixed the problem?** and choose **Mark resolved**.

You will see the order read-only and the report under Resolved. Closing the
order does not resolve the report; step 7 does. Steps:
[Work orders](Work-Orders.md#close-out), [Logbook entries](Logbook-Entries.md)
and [Discrepancies](Discrepancies.md#resolve-a-problem).

## Fly an aircraft you maintain

If you fly an aircraft you maintain and it is grounded, you can override the
grounding with a reason in the flight form. The items stay open, and the
program's administrators and maintenance are told
([the dispatch gate](Flight-Log.md#the-dispatch-gate)).

## Your certificate

You need an approved, numbered mechanic certificate to sign as inspector.

1. Choose **My certifications**, or **Settings → My account → Edit my
   certifications**.
2. Tick **Certified mechanic**. Enter the number, issue date and ratings.
3. Choose **Save certifications**.

It reads "Waiting for approval" until an administrator approves it. Nobody
approves their own. See [Job cards](Job-Cards.md#who-can-sign).

## If something goes wrong

- **A button is grayed out:** read the note beside it; it names what is
  missing.
- **"This record was changed by someone else":** see
  [Troubleshooting](Troubleshooting.md#this-record-was-changed-by-someone-else).
- **You made a mistake on a closed record:** add a revision or correction with
  a reason. See the rule above.
