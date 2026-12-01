# Pilot guide

[User guide](Home.md)

This is your start page. Pick the job you need to do.

| I want to...                            | Go to                                                                   |
| --------------------------------------- | ----------------------------------------------------------------------- |
| Check an aircraft is airworthy          | [Check before you fly](#check-an-aircraft-is-airworthy-before-flight)   |
| Log a flight from my phone              | [Log a flight](#log-a-flight)                                           |
| Upload a flight plan and start a flight | [Start a flight from a flight plan](#start-a-flight-from-a-flight-plan) |
| Run a checklist                         | [Run a checklist](#run-a-checklist)                                     |
| Report a problem                        | [Report a problem](#report-a-problem)                                   |
| Keep working with no signal             | [What to do offline](#what-to-do-offline)                               |

## Your first day

1. Install the app on your phone ([how](Home.md#install-it-on-a-phone)).
2. Set a screen lock on the phone.
3. Sign in once while you have a connection. After that the app opens offline
   for seven days at a time.
4. In **Reference library**, choose **Keep on this device** on the manuals you
   fly with ([how](Reference-Library.md#keep-on-this-device)).
5. In **Settings → Alerts**, switch on **Alert this device**
   ([Alerts](Alerts.md#email-and-device-alerts)).

## What you see

A member who may log flights, but has no maintenance, resolve or administrator
permission, gets the pilot view:

| Group  | Screens                                                       |
| ------ | ------------------------------------------------------------- |
| Fly    | Overview, Flight plans, Checklists, Flight log, Discrepancies |
| Manage | Reference library, Sync center, Glossary, Settings            |

Your alerts are under the bell in the top bar ([Alerts](Alerts.md)). On a
phone the bottom bar has **Overview**, **Flight log** and **Log flight**. The
other screens are under **More**.

## Check an aircraft is airworthy before flight

**What this is for:** to see, in one line, whether the aircraft may fly.

**Example:** Jordan Lee is flying N206DF from KFDK in the morning. Before
walking out, Jordan checks the app.

1. Tap **Overview**.
2. Find the card for **N206DF**. It reads **OK to fly** or **Not OK to fly**,
   with the main reason.
3. Tap **View aircraft** to read every status note, the inspections coming due
   and the ADs. (An AD, or airworthiness directive, is an FAA order to inspect
   or fix something.)
4. Compare what you read with the aircraft in front of you.

![The Overview on a phone: fleet counts, then one card per aircraft](images/fly-pilot-ok-to-fly.png)

**What you'll see afterwards:** a clear answer. In the demo, N206DF reads
**Due soon** and **OK to fly**, with "100-hour inspection due soon". An amber
note means something is coming due soon, but the aircraft can still fly. **Not
OK to fly** means it is grounded. See
[how the status is decided](Overview-and-Aircraft.md#aircraft-status).

**If something goes wrong:**

- The card says **Setup incomplete**. The aircraft is not grounded, but its
  records are not finished. Tell an administrator.
- You cannot log a flight because the aircraft is grounded. Ask a Flight
  Program administrator to resolve or defer the items, or to record a dispatch
  override ([the dispatch gate](Flight-Log.md#the-dispatch-gate)).

## Log a flight

**What this is for:** to record a flight so the aircraft's Hobbs, tach and
landings stay right. Those numbers drive every inspection and limit.

**Example:** Jordan flew N206DF from KFDK for 1.4 hours. The starting Hobbs was
2341.2, so the ending Hobbs is 2342.6.

1. Tap **Log flight** in the bottom bar. (On the Overview you can also tap
   **Log flight** on the aircraft card.)
2. Check **Aircraft**, **Pilot**, **Copilot** and **Flight date & time**.
   **Same as last flight** fills the crew and route from the last flight.
3. Compare **Starting Hobbs** and **Starting tach** with the meters in the
   aircraft. You cannot change them.
4. Type the ending reading in **Ending Hobbs**. Use a point for decimals:
   `2342.6`.
5. Enter **Origin**, **Destination**, **Landings**, the flight rules and the
   type of operation.
6. Enter fuel and oil if your organisation records them.
7. Write any problem in the **Discrepancy** box. It opens a report on the
   aircraft ([more](#report-a-problem)).
8. Tap **Save flight**.

![The Log a flight form on a phone](images/fly-log-flight-1.png)

**What you'll see afterwards:** the notice "Entry synchronized successfully."
The flight is saved on the phone first, then sent. Open **Flight log** to see
it. If your organisation photographs the paper logbook, a **Flight saved**
notice offers **Add a photo of the logbook line**.

![The Overview after saving a flight](images/fly-log-flight-2.png)

**If something goes wrong:**

- "Use a point for decimals". Remove thousands commas and use `.`, not `,`.
- The flight shows **Needs review**. The app held it, for example because a
  reading was lower than the aircraft's current one. An administrator reviews
  it ([why flights are held](Flight-Log.md#flights-held-for-review)).
- The date is refused or held. Check the year: a flight dated far in the past
  is not accepted as typed.
- No signal. Save it anyway ([offline](#what-to-do-offline)).

To log a flight in two steps (preflight now, end later), see
[Start flight and End flight](Flight-Log.md#start-flight-and-end-flight).

## Start a flight from a flight plan

**What this is for:** to fill in a flight from your ICAO flight plan, and to see
what maintenance falls due across the flights you have queued.

**Example:** Jordan has a filed plan for MYNN to KTPA. Jordan uploads the PDF,
then starts the flight on N206DF.

1. Tap **Flight plans** under **Fly**, then **Upload flight plan PDF**.
2. Choose the original single-page ICAO PDF.
3. Check the fields the app read. Choose the right **Aircraft**.
4. Confirm **Estimated landings**, then tap **Save flight plan**.
5. On the plan, tap **Start / resume flight**.
6. Tick the confirmations and tap **Verified — continue to flight
   information**. Check the details, then tap **Save preflight & start
   flight**.

![The upload review: aircraft, date, airports and times read from the PDF](images/fly-plan-upload-1.png)

**What you'll see afterwards:** the plan sits in the queue with its route and
any maintenance flags, and the flight shows under **Flight log** as started.
After landing, tap **End flight**. The full steps are in
[Flight plans and checklists](Flight-Plans-and-Checklists.md).

**If something goes wrong:** the PDF is refused when it is scanned or has
several pages. Uploading a plan and starting a flight from it need a
connection.

## Run a checklist

**What this is for:** to work through a ForeFlight-style checklist on your
phone, even with no signal.

**Example:** Jordan opens the imported checklist and works the first list.

1. Tap **Checklists** under **Fly**.
2. Pick the checklist and a category tab.
3. Tap an item, or tap **Check next item**. **Skip next item** marks it
   skipped.
4. When done, tap **Reset checklist**.

![A checklist with two items checked and one skipped](images/fly-checklist-run-1.png)

**What you'll see afterwards:** a progress bar and a count such as "2 of 7
checked · 1 skipped". Your checkmarks stay on this phone and are not a flight
record. More in
[Flight plans and checklists](Flight-Plans-and-Checklists.md#run-a-checklist).

## Report a problem

**What this is for:** to put a defect on record so a mechanic sees it. Anyone
who flies can report one.

**Example:** after landing at KFDK, Jordan finds the left landing light on
N206DF will not come on. A night flight is planned, so Jordan marks the
aircraft not airworthy.

1. Tap **More**, then **Discrepancies**, then **Report a problem**. (Or tap
   **Report a problem** on the aircraft card.)
2. Choose the **Aircraft**.
3. Describe it under **What did you observe?** Say what and where.
4. Tick **Aircraft not airworthy until resolved** only if it must not fly.
5. Tap **Save report**.

![The Report a problem form with a landing light report](images/fly-discrepancy-report-1.png)

**What you'll see afterwards:** the report in the list, and the Open and
Grounding tiles go up by one.

![Discrepancies after the report: Open is 2 and Grounding is 1](images/fly-discrepancy-report-2.png)

**If something goes wrong:** an empty or spaces-only description is refused,
and the message names the field. "You have too many open problem reports" means
an administrator should resolve or defer some of yours.

### From report to fixed

```mermaid
flowchart TD
  A["You report it"] --> B{"Not airworthy?"}
  B -->|"yes"| C["Grounded"]
  B -->|"no"| D["Open"]
  C --> E["Mechanic opens a work order"]
  D --> E
  C -->|"deferred under the MEL"| F["Deferred: may fly, with a placard"]
  E --> G["Work done and signed off"]
  F --> G
  G --> H["Resolved"]
```

See [Discrepancies](Discrepancies.md) for each step.

## What to do offline

**What this is for:** to keep logging and reporting when the field has no
signal.

**Example:** Jordan lands at a strip with no coverage and logs the flight.

1. Log the flight or report the problem as usual and save it.
2. A line under the top bar says how many entries wait, such as "1 entry
   waiting to send".
3. When you have signal again, the app sends them. You can also tap **Sync
   now** in **Sync center** (under **Manage**).

![The Sync center when nothing is waiting](images/sync-center.png)

**What you'll see afterwards:** the waiting line goes away and **Sync center**
is empty. Checklists, manuals kept on the device and screens you have already
opened still work.

**If something goes wrong:** an entry marked **Needs attention** was refused
and shows why. Tap **Edit and retry** to fix it. Before you sign out on a
shared device, make sure **Sync center** is empty
([signing out](Offline.md#signing-out)). More in [Offline](Offline.md).

## Your regular checks

1. Before each flight: the aircraft reads **OK to fly**, and the starting
   meters match the aircraft.
2. After each flight: the flight is in the **Flight log**, and nothing waits in
   **Sync center**.
