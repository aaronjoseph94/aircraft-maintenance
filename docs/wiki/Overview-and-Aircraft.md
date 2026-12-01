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

1. Tap or click **Overview** under **Fly**.
2. Read the counts at the top: aircraft in your fleet, inspections approaching,
   open discrepancies and flights awaiting review.
3. Scroll to the aircraft cards. Each shows a status and **OK to fly** or
   **Not OK to fly**.
4. Choose **View aircraft** on a card for the full detail.

**What you'll see afterwards:** N206DF reads **Due soon** with the line "100-hour
inspection due soon", and still **OK to fly**. N208DF reads **Airworthy**. N182DF
reads **Setup incomplete** because its records are not finished. One
discrepancy is open: the left landing light on N208DF. It does not ground the
aircraft.

| Part                     | Shows                                                                                                 |
| ------------------------ | ----------------------------------------------------------------------------------------------------- |
| Counts                   | Aircraft, inspections due within 10 hours or cycles or 30 days, open discrepancies, flights to review |
| Aircraft cards           | Status, **OK to fly** line, totals, Hobbs, tach, landings, hours this week, next inspection           |
| Hours flown              | Accepted flights over the last 8 weeks                                                                |
| Fleet readiness          | How many aircraft are Airworthy, Due soon, Setup incomplete or Grounded                               |
| Airworthiness directives | AD alerts                                                                                             |
| Maintenance outlook      | Inspections, component limits, ADs and open problems by urgency (not in the pilot view)               |

The order changes by role: pilots see their aircraft first, mechanics the
maintenance outlook first, administrators the fleet summary first. Use the star
on a card to make an aircraft a favorite. Favorites are kept on this device.

**If something goes wrong:** an aircraft you expect is missing. You see only the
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

Each card and the aircraft detail open with one line:

- **Not OK to fly** exactly when the aircraft is grounded. You cannot log a
  flight on it ([the dispatch gate](Flight-Log.md#the-dispatch-gate)).
- **OK to fly** otherwise, with an amber note when something is due soon.

It names one reason, chosen in this order: a missing setup step, grounded in the
aircraft profile, an open grounding problem, a deferral, then inspections, ADs
and component limits. "+N more" counts the rest.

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

| Section                        | What you can do                                                                                                                           |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Status notes                   | Read every reason behind the status                                                                                                       |
| Hours flown                    | Accepted flights, last 6 months                                                                                                           |
| Inspection schedules           | Sort by name or what remains; **Manage** opens Inspections (not in the pilot view)                                                        |
| Airworthiness directives       | AD alerts; **Manage ADs and compliance reports**                                                                                          |
| Form 337 copies                | **Upload Form 337 copy** (PDF, JPEG, PNG or WebP, up to 7 MiB)                                                                            |
| Maintenance parts availability | Shortages for open maintenance (not in the pilot view)                                                                                    |
| Buttons                        | **Export status sheet**, **Export records package** (maintenance permission), **Paper check (month)**, **Flight history**, **Log flight** |

**What you'll see afterwards:** the reasons that explain the status. The
exports are in [Records package and exports](Records-Package-and-Exports.md).

## The Aircraft page

Adding and editing aircraft, components, manuals, engine trends and total time
are on the [Aircraft page](Aircraft-Page.md).
