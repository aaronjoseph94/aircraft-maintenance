# Board view

> **In short:** a read-only fleet summary for a Flight Program's board members: aircraft status, what falls due in the next 30 days, open discrepancies, spend against budget and the last off-site backup, with a PDF for the meeting. It shows recorded status only and is not a maintenance release.

<img src="wiki/images/board-view.png" alt="The demo board view's Fleet summary: tiles for airworthy, due soon, setup incomplete, grounded and overdue items, then each aircraft with its status and spend this quarter and year" width="720">

The board view is the read-only fleet summary for board members of a Flight Program: aircraft status, what falls due, open discrepancies, spend against budget and the last off-site backup, with a PDF to take to the meeting. It shows recorded status only and is not a maintenance release.

## Who sees it

A board member is a user whose only read access in the active Flight Program comes from **board groups** (groups with the **Board member (read-only board view)** flag). A board group reads only: the server and the form refuse administrator rights and every write permission on it, and a group cannot be both a board group and an aircraft owner group. Board groups cover all aircraft in the program unless specific aircraft are chosen, like ordinary groups. A user who also holds an ordinary group in the program (one without either reduced-view flag) keeps the full workspace, as mixed owner memberships do. Reduced-view groups never add up to the workspace: a user whose only groups are board groups and aircraft owner groups gets the board view for the aircraft their board groups reach and the owner portal for the aircraft their owner groups name, and nothing else. They open the board view at `/board` (its link is in their navigation) and the owner portal on every other route. Of the install's and the program's records, they read only these views, the files the owner portal lists and the install profile (`installProfile.get`), which takes no program and gives every role the same install-wide answer; every other call on program records is refused.

Every new Flight Program gets a **Board (read-only)** default group with its other default groups. A program created before the group existed gets it when a system administrator runs the default-group backfill (`defaultGroups:initialize`), which adds only the groups a program lacks.

Board members land on the board view at `/board` and see nothing else: every route shows it, the menu holds only **Board view** and **Glossary** (both under **Manage** on a tablet or computer), and there are no alerts, settings or flight tools. Their account panel (their initials on the top bar) and **All sections** sheet (the More button on phones) say where the little they can change lives, beside **Sign out**: "Theme: the sun and moon button. Other changes: ask an administrator." Owners get the same line. Flight Program administrators and system administrators also open **Board view** from the menu (**Manage** → **Fleet and people**); they keep their own workspace around it.

## What the board sees

The server sends board members a whitelist built in `boardSnapshot` (`src/domain/boardView.ts`), applied by the scoped snapshot, so a field added anywhere else stays hidden until someone decides the board may see it:

- aircraft identity and counters, and what decides their status: unarchived inspections, installed components with their requirements, ADs with their due limits and compliance dates and counters, open discrepancies with their grounding flag and deferral type, category and expiry;
- completed work orders as number, dates and scope line;
- cost **totals** per aircraft (this quarter, this year, the year's budget), never cost records: no rates, labor lines, part prices, vendors or invoices. "This quarter" and "this year" are taken from the date in the [records time zone](records-time-zone.md) (US Eastern by default), so they turn over at that zone's midnight, not the server's UTC one, and a zone change moves them at once;
- the time of the newest off-site backup;
- the member's own record and groups.

Nothing else passes: no flights, no change log, no files or attachments, no inventory, purchasing or parts requests, no other people, and no free text. Discrepancy descriptions, notes, reasons, placards and MEL item numbers, AD source notes, required-action descriptions, compliance methods, service bulletins, mechanic names, certificates and evidence references, and manual references are cleared. The board does read the names the due list shows: inspection references and descriptions, component requirement descriptions, AD numbers and subjects, and each completed work order's scope line. Whether a compliance entry recorded a terminating action decides whether the AD recurs, so the board reads "Terminating action recorded" in its place, never the text typed.

Each record is rebuilt from fields named one by one in `BOARD_FIELDS`; a test fails when a record's schema gains a field that is neither named there nor listed as withheld.

Of the records, a board member reads only the board view and the install profile, the same install-wide settings every member reads. Every other call on program records is refused, with "Board access is read-only." or, for a file link, "Files are not available in the board view." The tenant-isolation suite runs every program-scoped public function as a board member, `convex/installProfile.test.ts` checks that every role gets the same profile fields, and the board view suites check the whitelist field by field.

## The screen

- **Fleet status** tiles: how many aircraft are airworthy, due soon and grounded, and how many items are overdue, from the same status rules as the overview. A **Setup incomplete** tile appears while any aircraft's setup has gaps ([aircraft setup](aircraft-setup.md)); those aircraft are not counted as airworthy.
- **Aircraft**: each aircraft's status, overdue and due-soon counts, open discrepancies (with how many are grounding), and spend: this quarter's total, this year's total against the year's budget, and "over budget" when it is.
- **Due in the next 30 days**: every inspection, component limit and AD that is overdue, due soon, or has a calendar limit within 30 days, worst first and then soonest first.
- **Off-site backup**: the freshness sentence from the off-site backup (ADR-0008). The demo has no backups and says so; a program administrator who opens the view is pointed to Settings → System, where the status is reported to system administrators.
- **Download board summary (PDF)**: the same summary as paragraphs, in DejaVu Sans, named `board-summary-<date>.pdf`. It opens with the organization's name (never its certificate number), or the install's name until an organization is saved. The summary, on screen and in the PDF, judges statuses on the date in the records time zone; the PDF's Prepared line names that date and zone ("Prepared 1 Dec 2026, Central Time (America/Chicago)"), and every page ends with the zone and its newest 3 changes. Without the install's settings on the device it says the zone is not yet known and uses the device's date.

## Demo

**Preview board view** in the top bar switches the demo to a sample board member, Taylor Brooks; **Exit board preview** switches back. With larger text the preview buttons show only on screens 1300 px wide or more, where the top bar has room for them. The demo has no backups, work orders or costs unless they are added during the session.
