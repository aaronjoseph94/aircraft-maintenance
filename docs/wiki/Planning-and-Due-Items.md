# Planning and due items

[User guide](Home.md)

Three places show what falls due: the Overview's **Maintenance outlook**,
**Planning** and the **Maintenance calendar** (both under **Maintain**). They
change no records. Dates for hours, cycles and landings limits are estimates,
not compliance records.

The rule for due soon and overdue is in
[Overview and aircraft](Overview-and-Aircraft.md#when-a-limit-is-overdue).

## See what is due

**What this is for:** finding work before it grounds an aircraft.

**Example:** N206DF has 2341.2 hours and its 100-hour inspection is due at 2350. You check how soon that will come.

1. Open **Planning** under **Maintain**.
2. Choose **Next 30 days**, and choose **N206DF** in **Aircraft**.
3. Find the row for the 100-hour inspection. It shows what remains.
4. To see it by day, open the **Maintenance calendar**.
5. To act on it, open the item and choose **Add to work order**.

You will see the item with its remaining hours and a projected date. If you
see **Insufficient data**, the aircraft has no accepted flights yet, so the
app cannot project a date.

## Planning

![Planning: counts and the projected workload](images/planning.png)

Planning lists inspections, component requirements and AD actions across the
fleet, week by week, by whichever limit comes first.

| Control                   | Does                                                                     |
| ------------------------- | ------------------------------------------------------------------------ |
| Next 30, 60 or 90 days    | The window                                                               |
| Aircraft                  | One aircraft or all                                                      |
| Items                     | All items, Inspections, Component requirements, Airworthiness directives |
| **Print**, **Export CSV** | The list on paper or in a spreadsheet                                    |

| Tile              | Counts                                       |
| ----------------- | -------------------------------------------- |
| Next 30 days      | Items due in the window                      |
| Overdue           | Items past a limit                           |
| Aircraft affected | Aircraft with an item in the window          |
| Insufficient data | Usage limits with no flights to project from |

How dates are projected: the average of accepted flights over the last 90 days
(or all history when that is too thin). An aircraft with no accepted flights
shows its usage limits under **Insufficient data**, with what remains.

**Projected workload** charts the items due in each of the next 12 months.

## Maintenance calendar

A month of inspections, component requirements and AD actions on the day each
falls due.

![The Maintenance calendar, with Due by hours, no date beside the month](images/maintenance-calendar.png)

| Item                        | Shown on                                                             |
| --------------------------- | -------------------------------------------------------------------- |
| Calendar limit              | Its due date                                                         |
| Usage limit                 | The date projected from recent flights                               |
| Item due soon               | Its date, marked **Due soon**                                        |
| Overdue item                | Today, marked **Overdue**                                            |
| Usage limit with no history | **Due by hours, no date**, beside the month (under it when narrower) |

Use the previous and next month buttons, **Today**, and the aircraft filter.
On a phone the month becomes a list by day, with every item shown. Each item
opens its own screen.

A day in the month shows its first item, and an overdue item always comes
first on its day. When a day has more, a **+N more**
button under it, such as **+3 more**, opens the rest in a panel over the
month, as wide as the day. Every item stays one press away, and the weeks do
not change height. Press the button again, press **Esc** or press elsewhere
to close the panel; scrolling the page, changing the month or changing the
aircraft closes it too.

## Maintenance outlook

On the Overview, the outlook lists the most urgent items: inspections,
component limits, ADs and open problems, with what remains. Mechanics see it
first. See [Overview and aircraft](Overview-and-Aircraft.md).

## If something goes wrong

- **A date looks wrong:** hours limits are estimates from recent flying. Only
  calendar limits have fixed dates.
- **An aircraft is missing:** check the **Aircraft** filter and **Items**.
- **Overdue on Planning but you fixed it:** compliance is recorded when you
  close the work order or complete the inspection
  ([Inspections](Inspections-and-ADs.md#record-a-completion)).

## Flight plan projections

[Flight plans](Flight-Plans-and-Checklists.md#read-the-queue) add queued
flights' estimated time and warn "Due before further Flight" when a plan would
reach a limit.
