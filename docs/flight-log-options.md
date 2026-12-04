# Aircraft options in the flight log

> **In short:** options on an aircraft's profile add fields to its flight form, flights opened from a flight plan included.

Aircraft profile options control additional fields in the flight form, including flights opened from a flight plan:

| Aircraft options                          | Additional fields                                                      |
| ----------------------------------------- | ---------------------------------------------------------------------- |
| None, or Twin only                        | None                                                                   |
| Turbine                                   | Start time (engine-start duration in seconds), Start max EGT (°C)      |
| Twin and Turbine                          | Separate left and right start durations and maximum start EGT readings |
| Amphibious, with any engine configuration | Sea/Land selection beside the landing count                            |

The new readings are optional. Empty readings stay unrecorded rather than becoming zero. Start duration may include fractional seconds. Maximum EGT records the observed value; no aircraft-specific temperature limits are inferred. A Sea/Land selection describes the landing count for that flight entry, rather than maintaining separate sea and land counters.

Recorded readings appear in the flight log and survive offline queuing, synchronization, corrections and counter rebuilds. Historical engine positions and landing surfaces remain editable if the aircraft profile options later change. Switching aircraft in a new-flight form resets the aircraft-specific inputs to prevent carrying readings to another aircraft. Existing flight dates, meter readings, cycles and landing totals retain their prior behavior.

## Flight time log

Enable **Flight time log** in the aircraft profile beside Twin, Turbine, and the other options. Enter its current cumulative hours, then select **Flight time log** as the default maintenance time source if required. Switching sources preserves aircraft total time through the existing adjustment calculation.

Pilots enter the updated cumulative takeoff-to-touchdown hours, in tenths, rather than takeoff and touchdown timestamps. When this is the selected source, Hobbs and tach ending readings are optional. The selected source drives aircraft total time and the maintenance/component tracking that uses aircraft time. Flight time log readings also appear in work-order completion, logbook entries, and aircraft status sheets.

The new input and source option are hidden when the aircraft option is off. Previously recorded flight readings remain available for history and corrections. Disabling the option while it is the selected source switches back to Hobbs and preserves total time. Existing aircraft are unchanged until the option is enabled.

## Same as last flight and place suggestions

On a new flight (not one from a plan, a flight session, a retry or a review), **Same as last flight** fills the pilot, copilot, origin and destination from the most recent flight of the chosen aircraft that you can see; rejected flights are skipped. It never fills meter readings, times, fuel, oil, remarks or the date: starting readings still come from the aircraft's totals. The button appears only when the aircraft has a previous flight. A pilot or copilot who can no longer be chosen is not filled in.

The Origin and Destination fields suggest the Flight Program's eight most-used places from its own flight records, origins and destinations counted together, most used first and then most recent. Spellings that differ only in letter case or spaces count as one place. Any other place can still be typed. No outside lookup is made.

## Flight types

The flight form's **Type of operation** offers the install's flight types: one list for every Flight Program, which system administrators keep under **Settings → Organization → Flight types**. A new install starts with Private (Part 91), Training (Part 61/141), Commercial (Part 135) and Maintenance/ferry, with Private the default; a new flight starts with the default.

- **Add a flight type** takes a name of 1–40 characters. Names that differ only in letter case or runs of spaces count as one type. An install lists at most 40 types, retired ones included.
- **Retire** takes an optional reason, kept in the change log. A type is retired, never deleted: flights logged with it keep it, and so does a flight queued on a device, or started at **Start flight**, before it was retired; it syncs as logged. New flights no longer offer it. **Restore** brings it back.
- **Make default** and the move buttons set the default and the order the form lists the types in. The default cannot be retired until another type is the default.
- To fix a spelling, add the corrected type and retire the old one. Renaming would change the type stored on flights already logged.

A form opened before a type was retired keeps it chosen, and saving a new flight with it is refused with "“<type>” is retired. Choose a current type of operation." Changes need a connection; offline the block reads "Reconnect to change." A change made against a list another administrator has changed since is refused with "This record was changed by someone else. Review the differences.", and the block then shows their list. Each change is one entry in Change history, under "Organization and system settings". When the stored list cannot be read, follow the [incident runbook](runbooks/incident-response.md#stored-flight-type-list-cannot-be-read).

## Finding flights

The flight log lists flights newest first. Its search matches the aircraft registration, pilot or copilot name, origin, destination, remarks and the date, typed as recorded (`2026-11-03`) or as shown (`Nov 3, 2026`). The Aircraft select narrows the log to one aircraft, and the status choices to accepted, held for review or rejected flights; each status count covers the flights matching the search and aircraft. The log shows the first 50 matching flights, and **Show more** adds 50 at a time; changing a filter starts again at 50.
