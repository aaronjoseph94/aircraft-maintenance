# Job cards and signoff

[User guide](Home.md)

A **job card** (`TC-YYYY-NNNN`) is where the work is recorded: findings,
actual work, parts used, evidence and signoffs. Cards usually belong to a work
order; a card can also stand alone. The screen is **Job cards** under
**Maintain**.

Changes need maintenance permission and a connection. Cards already on the
device stay readable offline.

Signoffs are part of the permanent record. A signoff is never erased
silently: if you change a signed card, the old signoff stays in the card's
history and you sign again.

## The list

| Control             | Does                                                              |
| ------------------- | ----------------------------------------------------------------- |
| Search              | Matches card number, title, description, registration, work order |
| Aircraft, status    | Filter; **Reusable templates** lists templates                    |
| Order               | **Order by zone** or **Order by card number**                     |
| **New job card**    | A standalone card                                                 |
| **Import Jobs CSV** | Loads cards from a CSV file                                       |

## Job card templates

A **job card template** is a card kept on an inspection, component service
requirement or problem report, as reusable instructions, notes and required
parts. It is never worked or signed.

1. On the inspection, requirement or report, choose **Job card templates**,
   then **Create job card template**.
2. Fill it in and choose **Save job card template**.
3. When its source is added to a work order, each template is copied in as a
   new job card. Later edits change future copies only.

## Complete and sign a job card

**What this is for:** recording the work and who did and checked it.

**Example:** You fix the intermittent left landing light on N208DF. You
record the work and sign. A second qualified person signs as inspector.

![The job card form](images/job-card.png)

1. Open the card from its work order, or **New job card**.
2. Fill in the title, description, ATA chapter and **Maintenance-data
   reference** (or a **Reference library manual** and page), then **Save job
   card**. A new card starts as **Ready**, and the save fills in today's
   **Completion date**.
3. Under **Execution**, enter **Actual work performed** (optional). If the
   work finished on another day, enter that day as the **Completion date**;
   if the filled-in date is right, choose **Keep this date**. Otherwise the
   first technician signoff moves the date to the day of signing; signing
   again later keeps it.
4. Record parts under **Parts used and component changes** with **Add part
   used**: a **Non-stock item**, or **Inventory stock** from a location.
5. Upload evidence (photos, documents or parts traceability; PDF, JPEG or PNG,
   up to 7 MiB). Save the job card first.
6. Choose **Technician signoff**. With unsaved changes, the button saves them
   first, then signs.
7. If **Inspection signoff required** is ticked, a second person chooses
   **Inspection signoff**.
8. Set the status to **Completed** and save.

You will see both signoffs on the card ("Signed off by" and "Signed off on"),
then the status **Completed**. The box **Before saving** at the top lists what
a save would refuse. You can also sign straight from the job card list under a
work order item: one click signs.

If something goes wrong:

- **A signoff click did not sign:** read the message beside the buttons;
  [Signoff messages and rules](Job-Card-Signoff-Rules.md) says what each one
  means. The buttons are never greyed out, but the server still checks every
  rule.
- **A field is refused:** the message names the field. Fix it and save again.
- **A signoff vanished:** you changed the content or added evidence. Sign
  again. A completed card whose signoffs vanish goes back to **Ready**.

| Status              | Means                                                 |
| ------------------- | ----------------------------------------------------- |
| draft               | Not ready to sign; choose it only to hold a card back |
| ready, in progress  | Can be signed                                         |
| awaiting parts      | Waiting for parts                                     |
| awaiting inspection | Waiting for the inspection signoff                    |
| completed, canceled | Can be corrected; a completed card goes back to Ready |

## Correct a completed or canceled card

Open the card and change what is wrong, whether its work order is open or
closed. Before you save, the form says "Saving these changes sets this job
card back to Ready and clears its signoffs." when that is what the save will
do. After the save, sign the corrected card again.

- Changing the content, or adding evidence, clears the signoffs and sets a
  completed card back to **Ready**. Changing only the status keeps them,
  except **Draft**.
- A completed or canceled card cannot be signed: set it to **Ready**, save,
  then sign.
- On a closed work order's card, **Parts used** cannot change; the order's
  logbook entry already lists them.
- Evidence can be added. Beside **Upload evidence** the form says when the
  upload clears the signoffs ("Adding evidence sets this job card back to
  Ready and clears its signoffs."). Evidence is never removed from a closed
  work order's card, and on an open order's card only when it has no
  signoff. An archived card stays read-only.
- A completed or canceled card cannot be linked to another record until it is
  set back to **Ready**.
- The work order, its logbook entry and its compliance records do not change.

## Who can sign

| Signoff    | Who                                                                                           | Why                                                              |
| ---------- | --------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| Technician | Anyone with maintenance permission on the aircraft                                            | 14 CFR 43.3(d) lets supervised uncertificated people do the work |
| Inspection | A different person, with an approved, numbered mechanic certificate issued on or before today | It is the approval under 14 CFR 43.7                             |

A pilot certificate alone does not qualify. A card from new to completed:

```mermaid
flowchart TD
  A["New job card: saved as Ready, completion date filled in"] --> D["Technician signoff"]
  D --> E{"Inspection signoff required?"}
  E -->|"yes"| F["Inspection signoff by a different person,<br/>with an approved mechanic certificate"]
  E -->|"no"| G["Task status set to completed, saved"]
  F --> G
  D -.->|"content or evidence changed"| X["Signoffs cleared: sign again"]
  F -.->|"content or evidence changed"| X
  X --> D
```

Why a click cannot sign, and what clears a signoff, is in
[Signoff messages and rules](Job-Card-Signoff-Rules.md).

## What a card does not do

Completing a card does not record inspection compliance, resolve a problem or
move a component. Close the work order for compliance
([Work orders](Work-Orders.md#close-out)); resolve problems on
[Discrepancies](Discrepancies.md). Linking stock to a card records where a
part came from; issue the stock separately with **Inventory → Move stock**.

Signoffs record your account and the server's time. They are not a return to
service; the signed paper logbook is.

## Older cards

A card whose work order is older than the device holds loads with its order
when you are connected. Offline, the card says to reconnect.
