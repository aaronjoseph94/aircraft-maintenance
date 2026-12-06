# Overview and aircraft

[User guide](Home.md)

The **Overview** is the first screen. It shows each aircraft's status and what
comes due. Everyone reads it. Pilots use it to see if an aircraft may fly.
Mechanics and administrators use it to see what needs work.

![The Overview: fleet counts and aircraft cards](images/overview.png)

## Read the Overview

**What this is for:** to see the state of your fleet at a glance.

**Example:** Alex Morgan opens the app at the start of the day. The demo fleet
has three aircraft: N206DF, N208DF and N182DF. Alex wants to know which can fly
and what is coming due.

1. Tap or click **Overview**, first in the top bar (on a phone, in the tab
   bar at the bottom).
2. Read the header: the Flight Program, the number of aircraft and how many
   are **OK to fly**, such as "3 of 3 OK to fly". Then read the counts and
   the aircraft cards. Each card shows a status and **OK to fly** or **Not OK
   to fly**.
3. Choose **View aircraft** on a card for the full detail.

**What you'll see afterwards:** N206DF reads **Due soon** ("100-hour
inspection due soon") and still **OK to fly**. N208DF reads **Airworthy**.
N182DF reads **Setup incomplete** because its records are not finished. One
discrepancy is open, the left landing light on N208DF, and it does not ground
the aircraft.

| Part                | Shows                                                                                       |
| ------------------- | ------------------------------------------------------------------------------------------- |
| Counts              | Aircraft, inspections due soon, open discrepancies, flights to review                       |
| Aircraft cards      | Status, **OK to fly** line, totals, Hobbs, tach, landings, hours this week, next inspection |
| Maintenance outlook | Inspections, component limits, ADs and open problems by urgency (not in the pilot view)     |
| Hours flown         | Accepted flights over the last 8 weeks                                                      |

An aircraft without its own photo shows the organization's default aircraft
photo, when a system administrator has set one in **Settings →
Organization → Look**. Otherwise, or if that photo cannot load (for example
offline on a device that has not fetched it yet), it shows a picture of its
type where the app has one (Cessna 182, 185, 206 and 441, and Robinson
helicopters), else the app's bundled aircraft picture.

The order changes by role. The aircraft cards and the outlook show 10 at a
time; use the page buttons under them for the rest. With more than 10
aircraft, any aircraft that is **Not OK to fly** comes first, so it is on the
first page. Overdue items and open problems come first in the outlook for the
same reason. To count aircraft by status (Airworthy, Due soon, Setup
incomplete, Grounded), open the [Aircraft page](Aircraft-Page.md); its strip
at the top shows them. If an aircraft you expect is missing, you see only the
aircraft your groups can access. Ask an administrator.

## Aircraft status

The app checks in this order and shows the first status that applies:

```mermaid
flowchart TD
  G{"Anything overdue, a grounding problem open,<br/>a deferral expired, or the profile marked grounded?"}
  S{"A setup step with no data yet?"}
  D{"Anything due soon?"}
  G -->|yes| GR["Grounded: Not OK to fly"]
  G -->|no| S
  S -->|yes| SI["Setup incomplete: OK to fly"]
  S -->|no| D
  D -->|yes| DS["Due soon: OK to fly"]
  D -->|no| AW["Airworthy: OK to fly"]
```

| Status           | Means                                                                                                        |
| ---------------- | ------------------------------------------------------------------------------------------------------------ |
| Airworthy        | Nothing due soon or overdue, and setup is complete                                                           |
| Due soon         | An inspection, component limit or AD comes due soon, or a deferral expires within 3 days                     |
| Setup incomplete | A setup step has no data yet; it shows the missing steps. It does not ground the aircraft                    |
| Grounded         | Something is overdue, a grounding problem is open, a deferral has expired, or the profile is marked grounded |

"Missing information never implies aircraft readiness." Only a fully set-up
aircraft can read Airworthy.

### OK to fly

**Not OK to fly** appears exactly when the aircraft is grounded, and you
cannot log a flight on it ([the dispatch gate](Flight-Log.md#the-dispatch-gate)).
Otherwise it reads **OK to fly**, with an amber note when something is due
soon. One reason is named, in this order: a missing setup step, grounded in
the profile, an open grounding problem, a deferral, then inspections, ADs and
component limits. "+N more" counts the rest.

### When a limit is overdue

| Limit                     | Due soon                  | Overdue (grounds the aircraft)                  |
| ------------------------- | ------------------------- | ----------------------------------------------- |
| Hours, cycles or landings | Inside the warning window | At 0 remaining: the next flight would exceed it |
| Calendar date             | Up to and on the due date | From the day after the due date                 |

Component screens label a usage limit at exactly 0 **Due now** and beyond it
**Past due**. Both are overdue.

| Item                  | Warning window (due soon)                          |
| --------------------- | -------------------------------------------------- |
| Inspection            | 10 hours, cycles or landings, or 30 days           |
| AD action             | 30 hours, cycles, landings or days                 |
| Component requirement | The **Due soon** values entered on the requirement |
| MEL deferral          | 3 days before it expires                           |

## View aircraft

**What this is for:** to read every reason behind an aircraft's status and
reach its exports.

**Example:** Jordan Lee wants to know why N206DF shows an amber note: "100-hour
inspection due soon".

1. On the N206DF card, choose **View aircraft**.
2. Read **Status notes**. Each reason is listed.
3. Scroll to **Inspection schedules** and **Airworthiness directives** to see
   what is due and when.

![The aircraft detail dialog](images/view-aircraft.png)

You can also sort **Inspection schedules**, open **Manage ADs and compliance
reports**, **Upload Form 337 copy** (PDF, JPEG, PNG or WebP, up to 7 MiB), and
check parts shortages for open maintenance. The buttons are **Export status
sheet**, **Export records package** (maintenance permission), **Paper check
(month)**, **Flight history** and **Log flight**.

**What you'll see afterwards:** the reasons that explain the status. The
exports are in [Records package and exports](Records-Package-and-Exports.md).

## The Aircraft page

Adding and editing aircraft, components, manuals, engine trends and total time
are on the [Aircraft page](Aircraft-Page.md).
