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
