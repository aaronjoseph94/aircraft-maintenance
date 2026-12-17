# Features by who uses them

> **In short.** Every feature, grouped by the people who use it: pilots, mechanics and inspectors, program administrators, and aircraft owners, with a link to the page that holds its rules. The [handbook's feature table](handbook/2-how-it-works/features.md) lists the same features one line each.

<p align="center">
  <img src="previews/mobile.png" alt="The Overview on a phone, with the fleet counts and the bottom tab bar around the Log flight button" width="260">
  &nbsp;&nbsp;&nbsp;
  <img src="previews/flight-entry.png" alt="The Log a flight form on a phone" width="260">
</p>

## Everyone

- **Change your own password** in Settings → My account: the current password, then a new one. Other devices sign out and alerts turn off on every device. A system administrator resets a forgotten one, and owners, who have no Settings page, ask one ([sign-in](handbook/2-how-it-works/how-it-works.md#sign-in), [ADR-0009](adr/0009-password-for-everyone-plus-google-and-microsoft.md#amendment-2026-12-06-people-change-their-own-password)).
- **Ask AI**, the speech-bubble button in the top bar: search the records on your device as you type and, when a system administrator has switched it on, ask a question that the customer's provider answers from the user guide and your own records. It only reads, answers can be wrong, and nothing is saved; each person may ask 20 questions an hour and 100 a day, under a monthly cap set in Settings → AI. Owners can search but not ask ([Ask AI](wiki/Ask-AI.md), [ADR-0024](adr/0024-ask-ai-sends-questions-to-an-outside-provider.md)).
- **Connect an AI tool (MCP)** in Settings → AI: make a token so an AI tool on your computer can read your records, read only, as you and in the Flight Program you have selected. It is shown once, lasts 90 days, can be revoked, and stops when you change your password. Off until a system administrator allows it; owners have no Settings page, so they make none ([Connecting an AI tool](wiki/Connecting-an-AI-Tool.md), [ADR-0025](adr/0025-read-only-mcp-server-with-personal-access-tokens.md)).

## Pilots

- **Log a flight** on a phone, online or offline. The form shows the starting Hobbs and tach for the pilot to verify, and pending entries sync by themselves ([offline entries](offline.md)).
- **Report a discrepancy** from the same place, also offline. The **Discrepancies** screen has its own place under Fly: counts of open, grounding, deferred and resolved-this-month reports, search with Open and All filters, and one **Record resolution** button per report, with a link to the work order that covers it.
- **See whether the aircraft may fly**: aircraft status, a dispatch gate and MEL deferrals (terms in the [glossary](../GLOSSARY.md)). A pilot with flight access only cannot override a grounded aircraft; one who also holds maintenance on it can, with a reason ([ADR-0022](adr/0022-maintenance-may-override-a-grounded-aircraft.md)).
- **Checklists and flight plans**: imported ForeFlight checklists and ICAO flight plan PDFs read in the browser ([checklists](checklists.md), [flight plans](flight-plans.md), [flight log options](flight-log-options.md)).
- **Photograph the paper logbook line** for a flight ([logbook page photos](logbook-photos.md)).
- **Open manuals offline** with **Keep on this device** ([reference library](reference-library.md)).
- **Flight tracking**, for members whose group holds **See flight tracking**: where each aircraft was last reported, **Refresh positions** (a paid lookup), **All aircraft**, **Track flight** from the Aircraft screen and Flight plans, and **Show route** on an accepted flight. Off until a system administrator adds a provider's key under Settings → System, with a monthly budget in US dollars that the administrator sets, up to $200 ($50 until then) ([flight tracking](flight-tracking.md)).

## Mechanics and inspectors

- **Inspections** by hours, calendar, cycles or landings, built from templates ([inspection templates](inspection-templates.md), [landing schedules](landing-schedules.md), [maintenance workflows](maintenance-workflows.md)).
- **Work orders, task templates and job cards** with signoffs, and generated logbook entry wording ([work orders](work-orders.md), [task cards](task-cards.md), [logbook entries](logbook-entries.md)).
- **Component life tracking** with templates and printed tags ([component templates](component-templates.md), [tracked components in inventory](component-inventory.md)).
- **Airworthiness directives** with FAA DRS monitoring, and **corrections** of recorded AD compliance in any order: the entry with the latest date sets the next due and is marked **Sets next due** ([airworthiness directives](airworthiness.md), [ADR-0027](adr/0027-latest-dated-ad-compliance-sets-the-next-due.md)).
- **Inventory** with QR labels, shelf life and core returns, worked by any member with maintenance permission: stock, locations, vendors and their files ([tags and labels](inventory-printing.md), [attachments](inventory-attachments.md), [ADR-0029](adr/0029-maintenance-members-manage-inventory.md)). Purchase orders, costs, issues against a request and low-stock alerts stay with administrators.
- **Parts and purchasing**: parts and repair requests, purchase orders, vendors and Aircraft Spruce ordering ([requests](parts-and-repair-requests.md), [parts availability](maintenance-parts.md), [purchase orders](purchase-orders.md), [vendors](vendors.md), [Aircraft Spruce](aircraft-spruce.md)).
- **Certificates**: pilot and mechanic certificates with license copies ([user certifications](user-certifications.md)).
- **Override a grounded aircraft** they maintain, with a reason, to log a flight; the items stay open, the flight log shows **Grounding overridden**, and the program's administrators and the aircraft's other maintenance get a For review alert ([alerts](alerts.md)).
- **CSV imports** for maintenance records and task files ([maintenance CSV import](maintenance-csv-import.md), [task file import](task-csv-import.md)).
- **Engine trends and cost tracking.**

## Program administrators

- **Set up an aircraft**: a wizard that loads an aircraft's history from CSV templates after a dry run ([aircraft setup](aircraft-setup.md)).
- **Flight Programs, permission groups and users** ([Flight Program access](flight-program-access.md), [aircraft and programs](aircraft-programs.md)).
- **Alerts** under the bell, a daily email digest, urgent alerts by email and on devices, and expiring dates such as insurance or a service key; administrators also get one alert per stock item at or below its minimum, and a For review alert for each grounding override ([alerts](alerts.md)).
- **Forecasting and planning** of what falls due across the fleet.
- **Conflict review** for flights that collide or run longer than 24 hours, and a review step when two people change the same record: **Keep mine** applies only the fields you changed on top of the other person's save ([offline entries and colliding changes](offline.md)).
- **Change history**: an append-only change log with a weekly summary ([change history](change-history.md)).
- **Paper check**: a monthly list to tick against the paper logbooks ([paper check](reconciliation.md)).
- **Records package**: the complete record set for one aircraft as one ZIP file ([records package](records-export.md)).
- **Organization**: the organization the install serves, its name, address, website and certificate number, shown on About these records ([organization](organization.md)).
- **Records time zone**: the calendar the server's alerts, work order numbers and renewal dates are judged on, changed by system administrators with a reason and kept as an audited history ([records time zone](records-time-zone.md)).
- **Addresses**: saved shipping addresses and address lookup ([saved addresses](saved-addresses.md), [addresses](address-verification.md)).
- **AI tool connections switch**: the **Allow MCP connections** switch under Settings → AI, for system administrators. It is off until turned on, turning it off refuses every request at once without revoking a token, and each change is in the change log ([ADR-0025](adr/0025-read-only-mcp-server-with-personal-access-tokens.md)).

## Owners

- **Owner portal**: a reduced, read-only view of the aircraft an owner group names ([Flight Program access](flight-program-access.md)). There is no board view; a board group saved before it was retired grants nothing ([Administration](wiki/Administration.md#retired-board-groups)).

## The look

- **One design across the app**: white pages and cards, the Outfit font, one accent colour (Cobalt, the Sky blue #1F5FCF, unless a system administrator picks another of the six presets under [Settings → Organization → Look](organization.md#look)), and status colours kept for status only (green for airworthy, gold for due soon, red for grounded or overdue), always with a word and an icon.
- **Navigation**: on tablets and desktops a top bar on the blue header band with **Overview**, **Fly**, **Maintain** and **Manage**, where each group opens a panel of named columns; the Flight Program switcher, My certifications, Settings and **Sign out** are in the account panel behind your initials, and a cloud icon beside the bell shows the connection ("Connected · Ready offline", or an **Offline** chip; on a phone the connected icon is not drawn, to leave room for the Ask AI button, and a screen reader still reads it). Phones get a bottom tab bar with **Log flight** and a **More** button that opens **All sections**. The keyboard shortcuts are gone. Lists restack on phones instead of scrolling sideways.
- **Charts** for fleet readiness and hours flown, inspections, the flight log, work orders, stock levels, costs and more, each with a text alternative.
- **A stock Cessna picture** on every aircraft card until an aircraft photo is uploaded, and icons from Phosphor. Motion is subtle and stops when the device asks for reduced motion.

## Details worth knowing before you enter data

- There is no legacy operational data to import. Create aircraft with verified opening Hobbs and tach readings, total-time adjustments, cycles and landings, then create users and permission groups.
- The flight form shows read-only **Starting Hobbs** and **Starting tach** for pilot verification, with separate ending-reading inputs. Starting readings stay paired with the aircraft version when the form opens. Historical flights display their recorded starting readings, not today's counters. The flight log includes all four start and end values. Offline starting readings use the cached record; conflicts still require review.
- Aircraft total time uses the selected Hobbs or tach meter plus **Total time adjustment**.
- Number and money fields refuse a decimal comma ("2342,5" or "45,50") with a message beside the field, so a slip cannot be saved as a value ten or a hundred times too large.
- Flight Programs have an editable directory with name, address, email, contact name and website.
- While paper logbooks run beside the app, the monthly [paper check](reconciliation.md) lists each aircraft's flights and completed work orders to tick against the paper.

The vocabulary is in [GLOSSARY.md](../GLOSSARY.md).
