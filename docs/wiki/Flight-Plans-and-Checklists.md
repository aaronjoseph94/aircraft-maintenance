# Flight plans and checklists

[User guide](Home.md)

Both are under **Fly**. Flight plans check what maintenance falls due across an
aircraft's queued flights. Checklists are ForeFlight-compatible checklists you
can run on the device.

## Flight plans

### Upload a plan

**What this is for:** to turn your ICAO flight plan into a queued flight, and to
see if maintenance falls due before or during it.

**Example:** Jordan Lee has a filed plan for MYNN to KTPA, saved as the PDF
`icao-flight-plan.pdf`. The PDF names a different aircraft, so Jordan chooses
N206DF and confirms the change.

1. Choose **Flight plans**, then **Upload flight plan PDF**.
2. Select the original single-page ICAO PDF (up to 10 MiB). Scanned or
   multi-page PDFs are refused.
3. Review the fields the app read. Fill in anything missing.
4. Check the **Aircraft**. If it differs from the PDF, tick **Aircraft differs
   from the PDF: confirm reassignment**.
5. Confirm the estimated landings, and cycles on a turbine aircraft (default 1).
6. Choose **Save flight plan**.

![The review step: aircraft, date, airports and times read from the PDF](images/fly-plan-upload-1.png)

**What you'll see afterwards:** the plan in the queue, headed MYNN → KTPA, with
its estimate. The PDF itself is not stored, only the fields. Times are UTC.

**If something goes wrong:**

- "Scanned or multi-page": use the original single-page PDF from your planner.
- A field is blank: type it in before you save.
- Upload needs a connection and flight permission.

### Read the queue

![Flight plans: one queued plan with its maintenance flags and buttons](images/flight-plans.png)

Plans are listed by departure time. Each row adds the plan's estimated time to
the aircraft's total and checks inspections, component limits, open problems
and the profile status. Open **N maintenance flags** on a row to read them. An
inspection the queue would reach reads "Due before further Flight" after its
name. These are estimates and change no totals.

### Fly, copy or remove a plan

**What this is for:** to start the flight from the plan, or reuse or cancel it.

**Example:** Jordan starts the MYNN to KTPA flight from the queue.

1. On the plan's row, choose **Start / resume flight**.
2. Tick the confirmations and choose **Verified — continue to flight
   information**. The route, date, rules, cycles and landings are already in.
3. Verify the pilot and time, then choose **Save preflight & start flight**.
4. After landing, choose **Start / resume flight** again, or **End flight** on
   the Flight log, and enter the ending readings.

![The Start flight step for a plan: verify the aircraft before you continue](images/fly-plan-start-1.png)

| Button                    | Does                                                                                                                                 |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| **Start / resume flight** | Runs [Start flight and End flight](Flight-Log.md#start-flight-and-end-flight) with the plan filled in                                |
| **Copy plan**             | Opens a copy. Set the new flight date and departure time, then **Save copy**.                                                        |
| **Edit plan**             | Changes a proposed plan                                                                                                              |
| **Remove**                | **Remove from queue** cancels a proposed plan. A plan with a flight logged or waiting to sync has no flight, edit or remove buttons. |

**What you'll see afterwards:** the flight under **Flight log** as started, and
the plan marked as flown once the flight is saved.

A plan can be flown once. Rejecting its flight makes the plan available again.
Uploading, copying, editing and removing plans, and starting a plan's flight,
need a connection and flight permission. Offline, **Start / resume flight** is
off and says "Starting needs a connection: this device's copy of the plan may be
out of date." Once a plan's preflight is saved on this device, **Start / resume
flight** resumes it offline too. Flown and removed plans are under **Logged and
removed plans**.

Plans still to fly, and those departed in the last 6 months, are on the device.
**Load older** under the list fetches older plans and needs a connection.

## Checklists

### Add a checklist

**What this is for:** to load the checklists you fly with.

**Example:** Alex Morgan imports the sample ForeFlight file
`sample-checklist.fmd`. It holds a checklist set named N441DF with 12 lists.

1. Choose **Checklists**, then **Import .fmd**.
2. Select the ForeFlight file.
3. Review the name, aircraft and contents.
4. Choose **Save checklist**.

**What you'll see afterwards:** the checklist, ready to run.

| Button             | Does                                                                                          |
| ------------------ | --------------------------------------------------------------------------------------------- |
| **Import .fmd**    | Reads a ForeFlight checklist file                                                             |
| **New checklist**  | A blank set with Normal, Abnormal and Emergency categories                                    |
| **Edit checklist** | Change groups, checklists, items, headings and notes. Nothing saves until **Save checklist**. |
| **Export .fmd**    | Downloads the saved checklist for ForeFlight                                                  |

Editing an aircraft's checklist needs flight or maintenance permission on it.
Editing the program-wide library needs a Flight Program administrator. Edits
need a connection.

### Run a checklist

**What this is for:** to work a checklist on the device, offline too.

**Example:** before engine start, Jordan runs the first list on a phone.

1. Open the checklist and pick a category tab.
2. Tap an item, or use **Check next item**. **Skip next item** marks it skipped.
3. When done, choose **Reset checklist**, or **Reset all checklists** for the
   whole set.

![A checklist on a phone with two items checked and one skipped](images/fly-checklist-run-1.png)

**What you'll see afterwards:** a progress bar and a line such as "2 of 7
checked · 1 skipped". Your checkmarks are personal and kept on this device.
They are not a flight record or a signoff. A new revision of the checklist
starts fresh progress.

**If something goes wrong:** a file that is damaged, or is not a ForeFlight
`.fmd` file, is refused. You see "This is not a complete ForeFlight .fmd
checklist. The file is too short or damaged." or "Unable to read this FMD file.
It may be damaged or use an unsupported format." Export it again from
ForeFlight.

### Guided flight trial

To run a whole flight from one screen, see the
[guided flight trial](Guided-Flight-Trial.md).
