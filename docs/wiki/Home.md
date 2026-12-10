# User guide

The app keeps the maintenance records for an operator's aircraft. Pilots log
flights and report problems, mechanics do the work and sign it off, and
administrators keep it all organized. Owners and board members can see
status without changing anything.

> The signed paper logbook is the maintenance record. The app writes the
> logbook entry wording for signature and keeps the status lists the FAA
> requires (14 CFR 91.417(a)(2)).

**New here?** Read [What everyone needs to know](../handbook/1-start-here/must-know.md).
Unsure of a word? See the [Glossary](../handbook/1-start-here/glossary.md).

## Roles

**Find your role.** What you see depends on your permission groups in the
active Flight Program. Your role shows under your name in the account panel
(your initials at the right of the top bar; on a phone, at the bottom of
**All sections**).

| If you are a...              | Start with                            |
| ---------------------------- | ------------------------------------- |
| Pilot                        | [Pilot](Pilot.md)                     |
| Mechanic or inspector        | [Mechanic](Mechanic.md)               |
| Flight Program administrator | [Administrator](Administrator.md)     |
| System administrator         | [Administrator](Administrator.md)     |
| Aircraft owner, board member | [Owner and board](Owner-and-Board.md) |

## Find a task

Every page is listed in [All pages](_Sidebar.md).

| I want to...                           | Go to                                                                                                                                                                                   |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Log a flight, or fix or import flights | [Flight log](Flight-Log.md), [imports and corrections](Flight-Log-Imports-and-Corrections.md)                                                                                           |
| Use a flight plan or checklist         | [Flight plans and checklists](Flight-Plans-and-Checklists.md), [guided trial](Guided-Flight-Trial.md)                                                                                   |
| Report a problem                       | [Discrepancies](Discrepancies.md), [limits and extras](Discrepancy-Limits-and-Extras.md)                                                                                                |
| See an aircraft's status and records   | [Overview and aircraft](Overview-and-Aircraft.md), [Aircraft page](Aircraft-Page.md)                                                                                                    |
| Track inspections, ADs and parts life  | [Inspections and ADs](Inspections-and-ADs.md), [AD statuses](AD-Statuses-and-FAA-Monitoring.md), [Components](Components.md), [Planning](Planning-and-Due-Items.md)                     |
| Do the work and sign it                | [Work orders](Work-Orders.md), [costs](Work-Order-Costs.md), [Job cards](Job-Cards.md), [signoff rules](Job-Card-Signoff-Rules.md), [logbook entries](Logbook-Entries.md)               |
| Manage stock and buy parts             | [Inventory](Inventory-and-Parts-Requests.md), [labels and scanning](Stock-Labels-and-Scanning.md), [Receive parts](Receive-Parts.md), [Purchase orders](Purchase-Orders-and-Vendors.md) |
| Export records, see history            | [Records package](Records-Package-and-Exports.md), [Change history](Change-History.md), [Weekly summary](Weekly-Summary.md), [Reference library](Reference-Library.md)                  |
| Search the records, or ask a question  | [Ask AI](Ask-AI.md)                                                                                                                                                                     |
| Add people and aircraft                | [Administration](Administration.md), [Aircraft setup and transfers](Administration-Aircraft-and-Transfers.md), [Settings](Settings.md)                                                  |
| Work with no signal                    | [Offline](Offline.md), [What the device keeps](Offline-Device-Data.md), [When the settings change](Install-Settings-Changes.md), [Alerts](Alerts.md)                                    |
| Fix a problem                          | [Troubleshooting](Troubleshooting.md), [Files and photos](Troubleshooting-Files.md), [FAQ](FAQ.md)                                                                                      |

Who hands what to whom:

```mermaid
flowchart LR
  P["Pilot: logs flights, reports problems"]
  M["Mechanic: inspections, work orders, job cards"]
  A["Administrator: reviews, people, purchasing"]
  O["Owner, board member: read-only status"]
  P -->|"problem reports"| M
  P -->|"held flights to review"| A
  M -->|"parts requests, certificates to approve"| A
  M -->|"completed work, what is due"| O
  A -->|"spend against budget (board)"| O
```

## Getting around

### Sign in

1. Open the app's address in a browser on a phone, tablet or computer.
2. Enter your **Email** and **Password**, then choose **Sign in**.
3. The first sign-in on a device needs a connection.

| Situation                           | What to do                                                                             |
| ----------------------------------- | -------------------------------------------------------------------------------------- |
| No account                          | Ask your administrator. Accounts are not public.                                       |
| Forgot your password                | Choose **Forgot?**. Only a system administrator can reset it.                          |
| "Email or password is incorrect..." | Check both. After 10 wrong tries in an hour, sign-in pauses. Wait, or ask for a reset. |

You stay signed in for seven days, online or offline. Then the app shows
**Time to reconnect.** and asks you to sign in again. See
[Offline](Offline.md).

The demo opens with no sign-in, so there is no sign-in screenshot here.

### Install it on a phone

| Device             | Steps                                   |
| ------------------ | --------------------------------------- |
| iPhone, iPad       | Safari → Share → **Add to Home Screen** |
| Android, computers | Use the browser's install action        |

Phones and tablets used for the app must have a screen lock.

### The menu

On a computer or tablet, the top bar has **Overview**, **Fly**, **Maintain**
and **Manage**. Each group opens a panel of screens in named columns; the
arrow keys move between them and Escape closes the panel. **Log flight** and
your initials, which open the account panel, sit at the right. On a phone,
the bottom bar has **Overview**, **Flight log**, **Log flight**,
**Inspections** (not in the pilot view) and **More**. Tap **More** to open
**All sections**.

![The All sections menu on a phone](images/home-all-sections.png)

### The Overview

The Overview is the first screen. It shows fleet counts and one card per
aircraft. Each card says whether the aircraft is OK to fly. Use **Log a
flight** here to start a flight.
[Overview and aircraft](Overview-and-Aircraft.md) explains the cards.

![The Overview: fleet counts and aircraft cards](images/overview.png)

### Switch Flight Programs

A **Flight Program** is the group that owns aircraft, people and stock. If you
belong to more than one, pick one in the account panel (your initials at the
right of the top bar). On a phone it is at the top of **All sections**, as in
the picture above.

You need a connection to switch. Entries saved offline sync when you switch
back to the program they were made in.

### Search

Most lists have a search box above them, such as **Search flights** or
**Search alerts**. Type part of a registration or title, and the list
narrows as you type. The Overview and the Aircraft page have no search box;
they show 10 aircraft a page. To search every kind of record at once, choose
**Ask AI**, the speech bubble in the top bar ([Ask AI](Ask-AI.md)).

![Searching alerts for N206DF](images/home-search.png)

### Light, dark and larger text

The sun or moon button in the top bar switches between light and dark.

![The Overview in the dark theme](images/home-dark-theme.png)

For bigger words, open **Settings → This device** and turn on **Larger
text**. Both choices stay on this device.

![The Overview with larger text on a phone](images/home-large-text.png)

The keyboard shortcuts (**/**, **N** and **?**) are gone. Use **Log flight**
in the top bar to open the flight form.

## Words you will see

The app's **Glossary** (under Manage) explains the terms a reader outside
aviation meets in the app. It lists the Owner and Flight Program administrator
roles but not Pilot, Board member or System administrator, and an old link to a
removed term, such as `#term-pilot`, simply opens the Glossary.
Dotted-underlined words, such as **Hobbs** or **MEL**, open a short tip when
tapped.

| Word             | Meaning                                                                                                   |
| ---------------- | --------------------------------------------------------------------------------------------------------- |
| Flight Program   | The group that owns aircraft, people and stock.                                                           |
| Airworthy        | Nothing is due soon or overdue, and setup is complete.                                                    |
| Due soon         | Something comes due within the warning window.                                                            |
| Grounded         | Something is overdue, a grounding problem is open, a deferral expired, or the profile is marked grounded. |
| Setup incomplete | The aircraft's records are still being loaded. It never reads Airworthy, but it can fly.                  |
| Overdue          | An hours, cycles or landings limit at 0 remaining, or a calendar limit the day after its due date.        |
| Correction       | A change to a finished record. It keeps the original and needs a reason.                                  |

## Why records are corrected, never edited

Finished records are safety records. The app appends a correction with your
name, the time and a reason, and keeps the original. Every change is in
[Change history](Change-History.md), and nothing in it can be edited or
deleted.

## Need help?

[FAQ](FAQ.md) answers common questions.
[Troubleshooting](Troubleshooting.md) explains each message.
For the technical side, see [How the app works](../handbook/README.md).
