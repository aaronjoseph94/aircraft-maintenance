# Aircraft page

[User guide](Home.md)

The **Aircraft** page (under **Manage**) lists the aircraft with their meters
and profile. It is where administrators and mechanics add and edit aircraft.
For the status each aircraft shows, see
[Overview and aircraft](Overview-and-Aircraft.md#aircraft-status).

## Find and change an aircraft

**What this is for:** to see an aircraft's totals and change its details.

**Example:** Alex Morgan, an administrator, opens the page to check the Hobbs
and tach of N208DF, then edits its photo.

1. Choose **Aircraft** under **Manage**.
2. Find the card for N208DF. Its registration, status and **Total time** are
   at the top (on a phone, Total time moves under the registration), with the
   type, serial number and options under the registration. The panel below
   lists each meter the aircraft has: the total time source with its
   adjustment, Hobbs / tach, the flight time log, the collective hourmeter,
   landings (with cycles or engine starts) and the profile status.
3. Choose **Edit aircraft**, the last button on the card (bottom right on a
   wide screen, on its own line at the bottom left on a phone), to change
   identity, options, readings or the time source.

![The Aircraft page: the status strip and N206DF's card with its meters, what needs attention and its buttons](images/aircraft-page.png)

| Button                 | Does                                                                                   | Who                   |
| ---------------------- | -------------------------------------------------------------------------------------- | --------------------- |
| **Add aircraft**       | Adds an aircraft to the active Flight Program                                          | Administrators        |
| **Set up an aircraft** | Loads an aircraft's history step by step ([how](Administration.md#set-up-an-aircraft)) | Administrators        |
| **Track flight**       | Opens Flight Tracking on the aircraft ([how](Flight-Tracking.md#track-flight))         | See flight tracking   |
| **Edit aircraft**      | Changes identity, options, readings and the time source                                | Maintenance           |
| **Add component**      | Adds an installed component                                                            | Maintenance           |
| **Manuals**            | Opens the aircraft's manuals ([Reference library](Reference-Library.md))               | Everyone who reads it |
| **Engine trends**      | Shows engine-monitor file summaries against limits ([below](#engine-trends))           | Everyone who reads it |

**Add component** and **Edit aircraft** are greyed out while you are offline.

The strip at the top counts the aircraft by status: **Airworthy**, **Due
soon**, **Setup incomplete** and **Grounded**. The page shows 10 aircraft at a
time; use the page buttons under the cards for the rest. For the picture an
aircraft without its own photo shows, see
[Overview and aircraft](Overview-and-Aircraft.md#read-the-overview).

When something needs attention, the card lists it: under **Why it is
grounded** (red dots) for a grounded aircraft, under **Needs attention**
(yellow dots) otherwise. Administrators see an aircraft's missing setup steps
as chips after **Finish setup**, such as "Components missing" or "ADs not
reviewed"; each opens the setup step that fills it. Everyone else sees those
steps in the list.

**Dashboard photo** at the top of **Edit aircraft** sets the picture on the
aircraft's Overview card: JPEG, PNG or WebP, up to 5 MiB. It saves at once.

**What you'll see afterwards:** the change on the aircraft's card and on its Overview card.

**If something goes wrong:** a reading is refused because it falls below the last
compliance recorded on an inspection or AD ([below](#time-source-and-total-time)).

## Engine trends

**Engine trends** on an aircraft's card charts each imported flight's engine
readings and flags the ones outside the aircraft's limits. It needs a
connection.

**Example:** after a flight in N206DF, a mechanic imports the engine monitor file
to see whether any cylinder ran hot.

1. On the aircraft's card, choose **Engine trends**, then **Import engine monitor CSV** and pick the file: a JPI EDM
   CSV export, or a Garmin G1000/G3X data log from the SD card (up to 7 MiB). Only a summary of each file is kept;
   the raw samples are not stored.
2. Check the **Engine summary to save**, then choose **Save engine summary** under it. Nothing is stored until then;
   picking another file replaces the summary, and Escape asks before it discards one you have not saved.

| Flag                         | Limit                                                    |
| ---------------------------- | -------------------------------------------------------- |
| Hottest CHT                  | **CHT limit (°F)**, 435 unless changed                   |
| Cruise oil pressure          | **Minimum cruise oil pressure (psi)**, 25 unless changed |
| CHT spread between cylinders | 50 °F, fixed                                             |

**Flagged imports** lists the imports outside a limit, and shows only when there is one. The two limits that can
change are under **Limits**, with their own **Save limits**.

Importing, removing an import and saving limits need maintenance permission.
A file can be imported once, and an aircraft keeps up to 1,000 imports.

## Time source and total time

Total time is the chosen meter (Hobbs, tach or flight time log) plus the
**Total time adjustment**. Switching the source keeps total time unchanged.

You can correct total time, cycles or landings to a value below the last
compliance recorded on an inspection, an AD or a service requirement, or below
a component's installation reading. The save is not refused and none of those
records changes. Before you save, **Edit aircraft** shows "These totals are
below recorded values on:" with the records, five at most and then "and N
more". Correct those records afterwards. An inspection that cannot be compared
with the totals (for example, it is linked to a component that is no longer
installed) is named on its own line, "Could not be checked against these
totals:"; correct it under **Inspections**.

Two things still stop the save, both when you untick **Helicopter**.

If an inspection with an hours limit is measured on the collective hourmeter,
you cannot untick it, because the Inspections screen could not show that
inspection without the reading. **Edit aircraft** says so before you save,
naming up to five inspections: change or remove them under **Inspections**
first, or keep Helicopter selected. An inspection that could not be read before
you started does not stop the save.

If an installed component tracks its time on the collective hourmeter, you
cannot untick it either. The save refuses with "Collective component tracking
requires a helicopter collective hourmeter reading."; the message names no
component, and **Edit aircraft** shows no line about it before you save, nor
the inspection line above while such a component is installed. Keep Helicopter
selected.

Installed components keep the time and cycles they read. If lowering the totals
would take a component's installation reading below zero, the reading stops at
zero and the rest is added to the component's own time since new (and since
overhaul and since repair, when recorded) or cycles since new. The form then
shows "Installation readings stop at zero for:" with the components. Each
component that changed gets its own row in Change history beside the
aircraft's. Raising the totals later does not move the reading back: it rises
from zero with the aircraft, and what was added to the component's own time
stays there, so the component still reads the same time and cycles.

A flight review that would move the totals below recorded compliance is still
refused. That includes the held flights of an aircraft whose totals you lowered
below a record: none of them can be reviewed until that record is corrected,
also a review that raises the totals but not past it. See
[Correct a flight](Flight-Log-Imports-and-Corrections.md#correct-a-flight).
