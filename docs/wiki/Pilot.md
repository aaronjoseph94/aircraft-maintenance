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

1. Install the app on your phone ([how](Home.md#install-it-on-a-phone)) and
   set a screen lock.
2. Sign in once with a connection. After that it opens offline for seven days
   at a time.
3. In **Reference library**, choose **Keep on this device** on the manuals you
   fly with ([how](Reference-Library.md#keep-on-this-device)).
4. In **Settings → Alerts**, switch on **Alert this device**
   ([Alerts](Alerts.md#email-and-device-alerts)).

## What you see

You get the pilot view if you may log flights but have no maintenance, resolve
or administrator permission. It shows **Overview**, **Flight plans**,
**Checklists**, **Flight log** and **Discrepancies** under Fly, plus
**Reference library**, **Sync center**, **Glossary** and **Settings** under
Manage. On a phone the bottom bar has **Overview**, **Flight log** and **Log
flight**. The rest is under **More**. Your alerts are under the bell
([Alerts](Alerts.md)).

## Check an aircraft is airworthy before flight

**What this is for:** to see, in one line, whether the aircraft may fly.

**Example:** Jordan Lee is flying N206DF from KFDK in the morning and checks
the app first.

1. Tap **Overview** and find the card for **N206DF**. It reads **OK to fly**
   or **Not OK to fly**, with the main reason.
2. Tap **View aircraft** to read every status note and the inspections and ADs
   coming due. (An AD, or airworthiness directive, is an FAA order to inspect
   or fix something.)

![The Overview on a phone: fleet counts, then one card per aircraft](images/fly-pilot-ok-to-fly.png)

In the demo, N206DF reads **Due soon** and **OK to fly**. An amber note means
something is coming due, but it can still fly. **Not OK to fly** means it is
grounded ([how status is decided](Overview-and-Aircraft.md#aircraft-status)).
**Setup incomplete** means the records are not finished; tell an
administrator. If a grounded aircraft blocks your flight, ask an administrator
to resolve or defer the items, or to record a dispatch override
([the dispatch gate](Flight-Log.md#the-dispatch-gate)).

## Log a flight

**What this is for:** to record a flight so the Hobbs, tach and landings stay
right. Those numbers drive every inspection and limit.

**Example:** Jordan flew N206DF from KFDK for 1.4 hours. The starting Hobbs was
2341.2, so the ending Hobbs is 2342.6.

1. Tap **Log flight** in the bottom bar.
2. Check **Aircraft**, **Pilot**, **Copilot** and **Flight date & time**.
3. Compare **Starting Hobbs** and **Starting tach** with the meters. You cannot
   change them.
4. Type **Ending Hobbs**, using a point for decimals: `2342.6`.
5. Enter **Origin**, **Destination**, **Landings**, flight rules and type of
   operation.
6. Write any problem in the **Discrepancy** box. It opens a report
   ([more](#report-a-problem)).
7. Tap **Save flight**.

![The Log a flight form on a phone](images/fly-log-flight-1.png)

You see "Entry synchronized successfully." The flight is saved on the phone
first, then sent. Open **Flight log** to see it.

![The Overview after saving a flight](images/fly-log-flight-2.png)

- **Needs review** means the app held the flight, for example because a
  reading was lower than the aircraft's current one. An administrator reviews
  it ([why flights are held](Flight-Log.md#flights-held-for-review)).
- A date far in the past is refused or held. Check the year.
- No signal: save it anyway ([offline](#what-to-do-offline)).

For a two-step flight, see
[Start flight and End flight](Flight-Log.md#start-flight-and-end-flight).

## Start a flight from a flight plan

**What this is for:** to fill in a flight from your ICAO flight plan.

**Example:** Jordan has a filed plan for MYNN to KTPA, uploads the PDF and
starts the flight on N206DF.

1. Tap **Flight plans** under **Fly**, then **Upload flight plan PDF**.
2. Check the fields the app read, then tap **Save flight plan**.
3. On the plan, tap **Start / resume flight**, tick the confirmations and tap
   **Save preflight & start flight**. After landing, tap **End flight**.

![The upload review: aircraft, date, airports and times read from the PDF](images/fly-plan-upload-1.png)

Uploading a plan needs a connection. Full steps and fixes:
[Flight plans and checklists](Flight-Plans-and-Checklists.md).

## Run a checklist

**What this is for:** to work a ForeFlight-style checklist on your phone, even
with no signal.

1. Tap **Checklists** under **Fly**, then pick a checklist and a category.
2. Tap an item, or tap **Check next item**. **Skip next item** marks it
   skipped.

![A checklist with two items checked and one skipped](images/fly-checklist-run-1.png)

Your checkmarks stay on this phone and are not a flight record. More in
[Flight plans and checklists](Flight-Plans-and-Checklists.md#run-a-checklist).

## Report a problem

**What this is for:** to put a defect on record so a mechanic sees it.

**Example:** after landing at KFDK, Jordan finds the left landing light on
N206DF will not come on. A night flight is planned, so Jordan marks the
aircraft not airworthy.

1. Tap **More**, then **Discrepancies**, then **Report a problem**. (Or tap
   **Report a problem** on the aircraft card.)
2. Choose the **Aircraft** and describe it under **What did you observe?**
3. Tick **Aircraft not airworthy until resolved** only if it must not fly.
4. Tap **Save report**.

![The Report a problem form with a landing light report](images/fly-discrepancy-report-1.png)

The report appears in the list and the Open and Grounding tiles go up by one.
A blank description is refused, and the message names the field.

![Discrepancies after the report: Open is 2 and Grounding is 1](images/fly-discrepancy-report-2.png)

What happens next, and the limit on open reports, are in
[Discrepancies](Discrepancies.md).

## What to do offline

**What this is for:** to keep logging and reporting with no signal.

1. Log the flight or report the problem as usual and save it.
2. A line under the top bar shows how many entries wait.
3. With signal, the app sends them. You can also tap **Sync now** in **Sync
   center** (under **Manage**).

![The Sync center when nothing is waiting](images/sync-center.png)

An entry marked **Needs attention** was refused and shows why. Tap **Edit and
retry**. Empty **Sync center** before you sign out on a shared device. More in
[Offline](Offline.md).

## Your regular checks

1. Before each flight: the aircraft reads **OK to fly**, and the starting
   meters match the aircraft.
2. After each flight: the flight is in the **Flight log**, and nothing waits in
   **Sync center**.
