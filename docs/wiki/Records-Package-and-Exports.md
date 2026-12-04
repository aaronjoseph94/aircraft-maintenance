# Records package and exports

[User guide](Home.md)

The app can hand your records to someone else: an inspector, a buyer, an
insurer or a board. This page lists every export, then walks through the
records package.

| Export            | What it is                                                                     | Where                                                         | Who                                       |
| ----------------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------- | ----------------------------------------- |
| Status sheet      | One aircraft's status records as a PDF                                         | **View aircraft**, owner portal                               | Anyone who reads the aircraft             |
| Records package   | Everything the app holds for one aircraft, as a ZIP                            | **View aircraft**; **Change history** with an aircraft chosen | Maintenance and administrators            |
| Paper check       | A month's flights and completed work orders, to tick against the paper logbook | **View aircraft**; **Flight log**                             | Anyone who reads the aircraft             |
| AD compliance PDF | Every AD with its compliance history                                           | **Airworthiness directives**, owner portal                    | Anyone who reads the aircraft             |
| Planning list     | What falls due                                                                 | **Planning → Print** or **Export CSV**                        | See [Planning](Planning-and-Due-Items.md) |
| Costs             | Labor, parts and other costs against flight hours and budget                   | **Costs**                                                     | Flight Program administrators             |
| Board summary     | Fleet summary PDF                                                              | **Board view**                                                | Board, administrators                     |
| Change summary    | Change-log counts by person                                                    | **Change history → Summary → Export CSV**                     | Flight Program administrators             |

None of these is the signed maintenance record. The signed paper logbook is.

## Status sheet

**Export status sheet** on **View aircraft** saves a PDF: the aircraft's
status and reasons, totals, installed components and their limits,
inspections, ADs with their next due, Form 337 copies and open problems. The
band at the top of each page names the organization, with its certificate
number when one is saved, and the date and records time zone its statuses
were judged on. A last table lists the zone and its newest 10 changes. Use
it for a quick, readable summary.

## Records package

**What this is for.** One ZIP with everything the app holds for one aircraft.
Hand it to an FAA inspector (14 CFR 91.417(c)), a buyer (91.419) or an
insurer.

**Example.** A buyer wants to see the records for N206DF before a sale. Alex
Morgan makes the package.

1. Choose **Overview**, then **View aircraft** on N206DF. (Or choose the
   aircraft in **Change history**.)
2. Choose **Export records package**.
3. Wait while the app gathers the records.

![View aircraft for N206DF, with Export records package at the bottom](images/view-aircraft.png)

**What you'll see.** Your browser saves `<registration>-records-<date>.zip`,
for example `N206DF-records-<date>.zip`. Open `README.txt` first. It names
your organization (with its certificate number, if saved), the aircraft, who
made the package and when, the date and records time zone its due dates
were counted from, every change of that zone, any warnings, and any files
left out. The name comes from **Settings → Organization → Details**; until it
is saved, the install's name stands in.

| File              | Contents                                                                                                                                                                                              |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `README.txt`      | Your organization, the aircraft, who made it and when, the records time zone, warnings, and files left out                                                                                            |
| `records.pdf`     | Every table, printable, with your organization at the top of each page                                                                                                                                |
| CSV files         | One per table: status sheet, flights, discrepancies, work orders with frozen logbook text, AD compliance history, components and requirements, Form 337 copies, change log, records time zone changes |
| `form-337/`       | Every Form 337 copy                                                                                                                                                                                   |
| `files/`          | Work-order attachments                                                                                                                                                                                |
| `logbook-photos/` | Current logbook page photos                                                                                                                                                                           |

All times in the package are UTC. Due dates, and the date in the file's
name, count from today in the [records time zone](../records-time-zone.md);
a device that has not yet received it counts from its own date and says so.
The folders appear only when the aircraft has such files; the demo has none.

**If something goes wrong**

- "Records packages are for users with maintenance permission on the
  aircraft." Ask an administrator for that access.
- The README lists files left out. The package copies at most 150 MiB of
  files. Files past that, or that cannot be downloaded, are listed there. The
  tables are never cut.
- You made it offline. It holds only what the device keeps, and the README's
  **WARNINGS** say which tables are partial. Make it online for a complete
  package.

## Paper check

While paper logbooks run beside the app, compare them once a month.

1. Choose **Paper check (month)** on **View aircraft** or the **Flight log**.
2. Choose the aircraft and month.
3. Choose **Save PDF** or **Save CSV**.
4. Tick each row in the **Checked** column against the paper logbook.

| Section              | Lists                                                                                                        |
| -------------------- | ------------------------------------------------------------------------------------------------------------ |
| Flights              | Each flight that started in the month: date, pilot, meter start and end, hours, landings, oil, status, photo |
| Month totals         | Accepted flights only: flights, hours, landings                                                              |
| Maintenance signoffs | Work orders completed in the month, who signed, photo                                                        |

Offline, a month older than the device holds is refused: "Older records need
a connection. Reconnect to check this month."

## Costs

Flight Program administrators only. Costs are tracked on each work order and
added up on the **Costs** screen. See [Work order costs](Work-Order-Costs.md).

## CSV extract

**Settings → Flight Program → CSV extract (partial)** saves some tables from
the device's copy. It is not a backup: it leaves out work orders, job cards,
AD compliance, costs, purchasing and files. Use the records package for one
aircraft's complete record.
