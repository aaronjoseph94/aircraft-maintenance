# Flight log

[User guide](Home.md)

The **Flight log** (under **Fly**) lists every flight, newest first. Logging a
flight advances the aircraft's Hobbs, tach, total time, cycles and landings.
Those totals drive every hours-based limit. You can log flights offline.

![The Flight log](images/flight-log.png)

## Find a flight

**What this is for:** to look up a flight you or someone else logged.

**Example:** Jordan Lee wants last month's flights on N206DF. In the log,
choose **Aircraft**, pick N206DF, and read the list.

1. Choose **Flight log** under **Fly**.
2. Type in the search box, or use the filters below.

| Control        | Does                                                                                                        |
| -------------- | ----------------------------------------------------------------------------------------------------------- |
| Search         | Matches registration, pilot, copilot, origin, destination, remarks and date (`2026-11-03` or `Nov 3, 2026`) |
| **Aircraft**   | One aircraft, or **All aircraft**                                                                           |
| Status         | **All flights**, **Accepted**, **Needs review**, **Rejected**                                               |
| **Show more**  | Shows 50 more of the flights already loaded                                                                 |
| **Load older** | Loads flights older than the last 6 months ([how](Flight-Log-Imports-and-Corrections.md#load-older))        |

**What you'll see afterwards:** only the flights that match. A held flight shows
**Needs review** until an administrator decides.

## Log a flight

**What this is for:** to record a completed flight.

**Example:** Jordan Lee flew N206DF from KFDK for 1.4 hours and logs it on a
phone. The steps are in the [Pilot guide](Pilot.md#log-a-flight).

Start from **Log a completed flight** on the Flight log, **Log a flight** on the
Overview, **Log flight** on an aircraft card or in the phone's bottom bar, or
press **N** on a keyboard.

| Field                   | Rule                                                                                                                                                       |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Starting Hobbs and tach | Read-only, from the aircraft's totals. Check them against the meters.                                                                                      |
| Ending readings         | Required for the aircraft's tracking meter. Use a point for decimals.                                                                                      |
| Flight date & time      | Your time zone is shown; the flight is stored with a UTC timestamp. A date far in the past is refused or held for review, so check the year.               |
| Fuel and oil            | Starting level is before additions. Enter 0 when none was added. Changing a unit does not convert values.                                                  |
| Engine oil from stock   | **Use inventory for engine oil** issues oil an administrator marked **Engine oil**. It is deducted once when the flight syncs, even if the flight is held. |
| Discrepancy             | Opens a linked problem report, even if the flight needs review.                                                                                            |

Aircraft options add fields. Turbine aircraft get cycles, engine start time and
maximum start EGT. Twins get left and right. Amphibians get **Landing surface**
(Sea or Land). Helicopters get the **Collective hourmeter**. An aircraft with
**Flight time log** on adds that reading.

The **Origin** and **Destination** fields suggest the program's eight
most-used places. **Same as last flight** fills crew and route, never readings.

### Start flight and End flight

**What this is for:** to save the preflight now and the ending readings after
landing.

**Example:** Jordan starts N206DF at KFDK, flies, and ends the flight on the
same phone an hour later.

1. Choose **Start flight** on the Flight log.
2. Check the aircraft's maintenance status and starting readings, tick both
   confirmations, and choose **Verified — continue to flight information**.
3. Enter the flight details and preflight fuel and oil, then **Save preflight
   & start flight**.
4. After landing, choose **End flight** beside the started flight on the
   Flight log.
5. Enter the ending readings and choose **End flight & save**.

**What you'll see afterwards:** the flight in the log with its hours added.
"Preflight is saved in this browser on this device." Return on the same device
to end the flight. Both buttons work offline.

A flight started from a flight plan can also be ended with **Start / resume
flight** on the plan. Starting one from a plan needs a connection
([Flight plans](Flight-Plans-and-Checklists.md#fly-copy-or-remove-a-plan)).

**If something goes wrong:** **Cancel flight** removes a started flight and
records no hours. A started flight is kept only on the device that started it.

### Import a logbook

To bring in flights from ForeFlight or Garmin Pilot, see
[Import a logbook](Flight-Log-Imports-and-Corrections.md#import-a-logbook).

## Rules

### The dispatch gate

You cannot log a flight on a grounded aircraft. The form says the aircraft "is
grounded. Flights cannot be logged until these items are resolved or
deferred:" and lists why.

| You are                      | What you can do                                                                                                                 |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Pilot or mechanic            | "Ask a Flight Program administrator to resolve or defer these items, or to record a dispatch override."                         |
| Flight Program administrator | Enter an **Administrator dispatch override reason** (at least 10 characters). It is kept with the flight and in Change history. |

A flight on an aircraft grounded only by a problem reported after the flight
began is not refused. It is held with "The aircraft was grounded during this
flight."

### Flights held for review

What happens to a flight after you save it:

```mermaid
flowchart TD
  A["Save flight"] --> B["Saved on this device, listed in Sync center"]
  B -->|"connected"| C{"The server checks the entry"}
  C -->|"refused, for example a grounded aircraft"| D["Stays in Sync center: Needs attention"]
  D -->|"Edit and retry"| B
  C -->|"a hold reason applies"| E["Needs review: totals unchanged"]
  C -->|"nothing in the way"| F["Accepted: totals advance"]
  E --> G{"An administrator chooses Review"}
  G -->|"Accept corrected entry and recalculate totals"| F
  G -->|"Reject entry and exclude it from totals"| H["Rejected: left out of totals"]
```

A flight that reaches the server after the aircraft moved on is held, not lost.
The reasons, checked in this order:

| Reason shown                                                                                                                             | Usual cause                                                 |
| ---------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| "The aircraft was grounded during this flight."                                                                                          | A grounding problem was reported while flying               |
| "Aircraft totals changed after this entry was started."                                                                                  | Someone else logged a flight first                          |
| "Flight predates an aircraft counter change and requires chronology review."                                                             | The aircraft's totals were corrected after this flight      |
| "Backdated or duplicate-time flight requires a chronology review."                                                                       | The start time is at or before the aircraft's latest flight |
| "Hobbs reading is lower than the current counter." (or Collective hourmeter, Flight time log, Tach)                                      | A typing slip, or a missed flight                           |
| "Hobbs reading is N hours past the current counter, longer than any single flight. Check for a missed decimal point or a decimal comma." | More than 24 hours on a meter: usually 23425 for 2342.5     |

Several flights logged offline on one aircraft are queued in order, so the
later legs are not held. If an earlier leg is held, the later legs are held too.

### Review a held flight

**What this is for:** to decide whether a held flight counts. Flight Program
administrators only.

**Example:** Alex Morgan sees a flight on N206DF held with "Hobbs reading is
lower than the current counter." The pilot typed 2332.6 for 2342.6.

1. Filter the Flight log to **Needs review**.
2. Choose **Review** on the flight. The reason is on top, and each reading that
   differs is shown beside the aircraft's current total.
3. Correct the readings if needed.
4. Under **Review decision**, choose **Accept corrected entry and recalculate
   totals** or **Reject entry and exclude it from totals**.
5. Write an **Explanation** (at least 5 characters) and choose **Record
   review**.

**What you'll see afterwards:** the flight is **Accepted** or **Rejected**. Both
decisions keep the original values and the explanation in Change history.
Accepting rebuilds the totals and later flights.

### Number formats

Number fields refuse a decimal comma: "Use a point for decimals, as in 2342.5,
and leave out thousands commas." The message names the field.

## Logbook page photos

While your organisation keeps paper logbooks, attach a photo of the handwritten
line:

1. Choose **Add a photo of the logbook line** in the **Flight saved** notice, or
   in the flight's **Logbook page** column later.
2. On a phone the camera opens. On a computer a file picker opens and shows
   images only: to attach a PDF, choose "All files" in the picker.

| Rule     | Detail                                                                                               |
| -------- | ---------------------------------------------------------------------------------------------------- |
| Who      | Members with flight permission on the aircraft                                                       |
| Files    | JPEG, PNG, WebP or PDF, up to 7 MiB. HEIC is refused ([fix](Troubleshooting.md#a-photo-is-refused)). |
| Offline  | The photo waits on the device, marked **Waiting**, and uploads after its flight syncs                |
| Removing | Photos are never deleted. **Archive photo** asks for a reason.                                       |

More on the log: [import, correct and compare with paper](Flight-Log-Imports-and-Corrections.md).
