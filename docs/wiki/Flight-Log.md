# Flight log

[User guide](Home.md)

The **Flight log** (under **Fly**) lists every flight, newest first. Logging a
flight advances the aircraft's Hobbs, tach, total time, cycles and landings.
Those totals drive every hours-based limit. You can log flights offline.

![The Flight log](images/flight-log.png)

The page header holds **Start flight** and **Log a completed flight**, beside
**Paper check (month)** and **Import logbook**. A flight in progress shows under
the header with **End flight**. **Start flight**, **Log a completed flight** and
**Import logbook** show only to a person who may fly an aircraft in the Flight
Program; the server refuses anyone else's flight whatever the page shows.

## Find a flight

**What this is for:** to look up a flight you or someone else logged.

**Example:** Jordan Lee wants last month's flights on N206DF.

1. Open **Flight log** under **Fly**.
2. Type a registration, name, airport or date such as `2026-11-03`.
3. Or pick an **Aircraft**, or a status: **Accepted**, **Needs review** or
   **Rejected**.
4. Choose **Show more** to add 50 flights already loaded, or **Load older**
   for flights over 6 months old
   ([how](Flight-Log-Imports-and-Corrections.md#load-older)).

You see only the flights that match. A held flight shows **Needs review**
until an administrator decides.

## Log a flight

**What this is for:** to record a completed flight.

**Example:** Jordan Lee flew N206DF from KFDK for 1.4 hours and logs it on a
phone. The full steps, with a picture, are in the
[Pilot guide](Pilot.md#log-a-flight).

1. Choose **Log a completed flight** on the Flight log. (On a phone, tap **Log
   flight** in the bottom bar. On a keyboard, press **N**.)
2. Check **Aircraft**, **Pilot** and **Flight date & time**. Enter your local
   time; your time zone shows under the field.
3. Check **Starting Hobbs** and **Starting tach** against the meters. You
   cannot change them.
4. Type **Ending Hobbs**, using a point for decimals.
5. Enter **Origin**, **Destination** and **Landings**, and check **Type of
   operation**.
6. Add fuel, oil and any **Discrepancy**.
7. Choose **Save flight**.

**Type of operation** lists the install's flight types, which a system
administrator keeps under Settings → Organization
([Flight types](../flight-log-options.md#flight-types)). A retired type is no
longer offered, but flights logged or queued with it keep it.

You see "Entry synchronized successfully." A date far in the past is refused or
held for review, so check the year. **Same as last flight** fills crew and
route, never readings. Every field's rule, and the extra fields some aircraft
add, are in
[Flight form field rules](Flight-Log-Imports-and-Corrections.md#flight-form-field-rules).

### Start flight and End flight

**What this is for:** to save the preflight now and the ending readings after
landing.

**Example:** Jordan starts N206DF at KFDK, flies, and ends the flight on the
same phone an hour later.

1. Choose **Start flight** on the Flight log.
2. Check the maintenance status and starting readings, tick both
   confirmations, and choose **Verified — continue to flight information**.
3. Enter the flight details, then **Save preflight & start flight**.
4. After landing, choose **End flight** on the started flight under the page
   header, enter the ending readings and choose **End flight & save**.

The started flight is kept only on the device that started it, so end it
there. Both buttons work offline. **Cancel flight** removes it and records no
hours. A flight started from a flight plan can also be ended from the plan
([Flight plans](Flight-Plans-and-Checklists.md#fly-copy-or-remove-a-plan)).

### Import a logbook

To bring in flights from ForeFlight or Garmin Pilot, see
[Import a logbook](Flight-Log-Imports-and-Corrections.md#import-a-logbook).

## Rules

### The dispatch gate

You cannot log a flight on a grounded aircraft. The form says the aircraft "is
grounded. Flights cannot be logged until these items are resolved or
deferred:" and lists why.

| You are                                              | What you can do                                                          |
| ---------------------------------------------------- | ------------------------------------------------------------------------ |
| Pilot with flight access only                        | "Maintenance or an administrator must resolve, defer or override these." |
| Maintenance on that aircraft (a pilot too), or admin | Enter an **Override reason**, at least 10 characters                     |

An override resolves nothing: the items stay overdue or open. The flight log
shows **Grounding overridden** on the flight, with who, when, the reason and
the items; Change history shows it as **Grounding overridden**. The program's
administrators and maintenance on that aircraft get an alert, also in their
daily digest ([why](../adr/0022-maintenance-may-override-a-grounded-aircraft.md)).
The server checks the same rule when the flight syncs, so an override made
offline is refused there if your access changed meanwhile.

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

A flight that reaches the server after the aircraft moved on is held, not
lost. Every reason, with its usual cause, is in
[Why flights are held](Flight-Log-Imports-and-Corrections.md#why-flights-are-held).
Several flights logged offline on one aircraft are queued in order. If an
earlier leg is held, the later legs are held too.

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

## Logbook page photos

While your organization keeps paper logbooks, attach a photo of the handwritten
line. Choose **Add a photo of the logbook line** in the **Flight saved** notice,
or the camera button in the flight's **Logbook page** column later. On a
computer, choose "All files" in the picker to attach a PDF.

Anyone with flight permission on the aircraft can add one. Files are JPEG,
PNG, WebP or PDF up to 7 MiB; HEIC is refused
([fix](Troubleshooting.md#a-photo-is-refused)). Offline, the photo waits marked
**Waiting** and uploads after its flight syncs. Photos are never deleted;
**Archive photo** asks for a reason.

More on the log: [import, correct and compare with paper](Flight-Log-Imports-and-Corrections.md).
