# Weekly summary

[User guide](Home.md)

The **Summary** tab of [Change history](Change-History.md) lets a Flight
Program administrator review a period of the change log without reading it
entry by entry. It needs a connection.

## Review a week

**What this is for.** In a few minutes you see who changed what, and which
changes deserve a second look.

**Example.** On Monday, Alex Morgan checks the past week. The week included
the oil filter order for N206DF: the request, the purchase order, the receipt
and the issue to the work order.

1. Choose **Manage → Change history**, then **Summary**.
2. Choose **Last 7 days** (the default), **Last 30 days** or **Custom**
   dates. Days are your own device's days. An app that has not taken the
   update counts the days of the records time zone in force when you open
   the summary, so after a zone change its days move with the new zone.
3. Read **Changes by kind of work** and **Changes by person**.
4. Under **Notable events**, choose **Open** on an entry to check it on its
   own screen.
5. To keep a copy, choose **Export CSV**. It saves
   `change-summary-<from>-to-<to>.csv`.

![The Summary tab after the oil filter order](images/office-weekly-summary.png)

**What you'll see.** In the picture, 13 entries in the period. Most are
**Parts and purchasing**, and all are by Alex Morgan. Under **Notable
events**, "Stock · issue" shows "Issued 4 for PR-00001" with a **Correction**
tag and an **Open** button.

**If something goes wrong**

- "No changes in this period": nothing was logged in those days. Choose a
  longer period.
- A person you expect is missing: password resets, ended sessions,
  permissions set by a system administrator and install-wide settings belong
  to no Flight Program.
  System administrators review them under **Unassigned records**.
- The summary says "The period has more entries than one summary reads.
  Older entries in it are not counted; choose a shorter period." Its counts
  then cover only the newest entries.

## What it shows

- **Changes by kind of work**: one bar dividing the period's entries into
  nine kinds: flights and discrepancies, inspections and components, ADs,
  work orders and job cards, parts and purchasing, users and access, FAA,
  organization and system settings, other. Organization and system settings
  (every install-wide setting, such as the flight types, the setup code and
  email sending) belong to no Flight Program, so they are counted only for a
  system administrator under **Unassigned records**.
- **Changes by person**: one row per person, with a count for each kind and a
  total. Most active first.
- **Notable events**, newest first: dispatch overrides, permission changes,
  account changes, archives and deletions, and corrections (any other entry
  with a reason, shown with it).

Older refused sign-ins, from the Google and Microsoft sign-in that was
removed, are not counted. The change log still lists each one as "User · sign
in refused".

In the demo, the summary covers only the changes made during the session.
