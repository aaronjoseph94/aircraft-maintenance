# Flight log: import, correct and compare

[User guide](Home.md)

These jobs belong to the [Flight log](Flight-Log.md). Importing and the paper
check are for administrators and mechanics. Correcting a flight is for Flight
Program administrators.

## Import a logbook

**What this is for:** to bring in flights you kept in another app.

**Example:** Alex Morgan has a CSV exported from ForeFlight with last year's
flights on N182DF.

1. On the Flight log, choose **Import logbook**.
2. Choose the **Logbook CSV** exported from ForeFlight or Garmin Pilot.
3. Set **Operation for imported flights** and **Flight rules**.
4. Choose **Preview flights** and check each row.
5. Choose the **Import** button, which counts the rows you selected.

**What you'll see afterwards:** the imported flights in the log. Each row is
checked like a logged flight, so some may be held for review.

**If something goes wrong:** rows without the aircraft's required meter reading
cannot be imported. Add the reading to the file and try again.

## Correct a flight

**What this is for:** to fix an accepted or rejected flight without erasing it.
The original always stays in Change history.

**Example:** Alex finds an accepted flight on N206DF with the wrong landings.

1. On the Flight log, choose **Correct** on the flight.
2. Change the wrong value.
3. Under **Review decision**, accept the corrected entry, or reject it to
   exclude it from totals.
4. Write the required **Explanation** and choose **Record review**.

**What you'll see afterwards:** the corrected flight, with the original and your
explanation in Change history. Corrections need a connection. Oil already
issued from stock is not returned; fix stock with an inventory adjustment.

A review is refused when it would move the aircraft's totals below the last
compliance recorded on an inspection or a service requirement, and the message
names the record and its value, for example "Correction would move cycles below
the last compliance of Phase 2 (5,400 cycles)." Demo mode also checks an
aircraft AD; the live service does not check aircraft ADs in a review yet.
Correct that record, then record the review again.

The same holds for the held flights of an aircraft whose totals were lowered on
the aircraft itself below one of those records: none of them can be reviewed
until the record is corrected, also a review that raises the totals but not past
it. Editing the totals on the aircraft is not refused: see
[Time source and total time](Aircraft-Page.md#time-source-and-total-time).

## Paper check

**What this is for:** to tick the app's records against the paper logbook.

**Example:** at month end, Alex checks N206DF against the paper book.

1. Choose **Paper check (month)** on the Flight log or in an aircraft's detail.
2. Choose the **Aircraft** and the **Month**.
3. Tick each row in the **Checked** column against the paper logbook.

**What you'll see afterwards:** one aircraft's flights and completed work orders
for the month. See
[Records package and exports](Records-Package-and-Exports.md#paper-check).

## Load older

The log holds the last 6 months of flights, plus every held flight. **Load
older** under the list (after any **Show more**) fetches older flights 50 at a
time, for the chosen aircraft and status. It needs a connection. Offline it
reads "Older records need a connection". The search, counts and charts cover
the flights loaded. See [what the device keeps](Offline.md#what-the-device-keeps).

## Flight form field rules

**What this is for:** to check what each field on the log-a-flight form expects.

| Field                   | Rule                                                                                                                                      |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Starting Hobbs and tach | Read-only, from the aircraft's totals. Check them against the meters.                                                                     |
| Ending readings         | Required for the aircraft's tracking meter. Use a point for decimals, not a comma or thousands separator. The message names the field.    |
| Flight date & time      | Enter your local time; your time zone shows under the field. A date far in the past is refused or held for review, so check the year.     |
| Fuel and oil            | Starting level is before additions. Enter 0 when none was added.                                                                          |
| Engine oil from stock   | **Use inventory for engine oil** issues oil marked **Engine oil**. It is deducted once when the flight syncs, even if the flight is held. |
| Discrepancy             | Opens a linked problem report, even if the flight needs review.                                                                           |

Aircraft options add fields: cycles and maximum start EGT (exhaust gas temperature) for turbines, left and right
for twins, **Landing surface** for amphibians, **Collective hourmeter** for
helicopters, and a reading for **Flight time log**. **Same as last flight**
fills crew and route, never readings.

## Why flights are held

The reasons, checked in this order:

| Reason shown                                                                                                                             | Usual cause                                                 |
| ---------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| "The aircraft was grounded during this flight."                                                                                          | A grounding problem was reported while flying               |
| "Aircraft totals changed after this entry was started."                                                                                  | Someone else logged a flight first                          |
| "Flight predates an aircraft counter change and requires chronology review."                                                             | The aircraft's totals were corrected after this flight      |
| "Backdated or duplicate-time flight requires a chronology review."                                                                       | The start time is at or before the aircraft's latest flight |
| "Hobbs reading is lower than the current counter." (or Collective hourmeter, Flight time log, Tach)                                      | A typing slip, or a missed flight                           |
| "Flight date is more than a year in the past and requires a chronology review."                                                          | A mistyped year, or a flight logged long after the fact     |
| "Hobbs reading is N hours past the current counter, longer than any single flight. Check for a missed decimal point or a decimal comma." | More than 24 hours on a meter: usually 23425 for 2342.5     |

### A flight held for a counter change

An administrator can accept a flight dated before a change to the aircraft's
counters (for example a replaced Hobbs meter set to 0.0, or landings brought up
to date). The flight's readings count only up to the change: the counters keep
what the change set, and the flight adds nothing to them. When the change set
the reading of the meter total time comes from, total time, hour-based
inspection due points and component time leave out that flight's hours; when it
set landings or cycles, those totals leave out its landings or cycles. The
review entry does not say so. If the change was entered without that flight,
record a new counter change that adds it, with the reason. The review is
refused only when the change switched the total time source or changed the
total time adjustment, and the flight would move the time source reading that
change carried forward. Record such a correction as a new counter change
instead. See
[Flight review after a counter change](../aircraft-programs.md#flight-review-after-a-counter-change).

### Dates that are refused or held

- **Refused:** a flight dated before 17 December 1903, the first powered
  flight: "Flight date is before 17 December 1903. Check the year." A flight
  more than five minutes in the future is refused too: "Flight time cannot be in
  the future." Both are almost always a mistyped year, such as 0026 for 2026.
- **Held:** a flight you log by hand, offline or in the guided flow that is
  more than a year old. It waits for review, so it can't quietly change the
  aircraft's totals.
- **Not held for age:** rows from a logbook import, because importing history
  is on purpose. They still get the 1903 limit and every other check.
- A failed entry that you edit and retry from Sync center counts as a manual
  entry, so the one-year hold applies to it. Correcting a stored flight does not
  apply the hold again.
