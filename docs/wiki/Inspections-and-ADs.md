# Inspections and ADs

[User guide](Home.md)

**Inspections** and **Airworthiness directives** are under **Maintain**. Both
track limits by hours, cycles, landings or calendar, and both ground the
aircraft once a limit is overdue
([when a limit is overdue](Overview-and-Aircraft.md#when-a-limit-is-overdue)).

Changes need maintenance permission on the aircraft and a connection.

## Inspections

![The Inspections list with due-soon and scheduled items](images/inspections.png)

### The list

| Control           | Does                                                                     |
| ----------------- | ------------------------------------------------------------------------ |
| Aircraft          | One aircraft or all                                                      |
| Sort              | Phase, next due date, hours, cycles or landings; ascending or descending |
| **Show archived** | Includes completed one-time and archived schedules                       |
| Chart             | Schedules by status: Overdue, Due soon, Scheduled (not on a phone)       |

Each row shows what is due, what remains and its status. The meter is green
while scheduled, amber when due soon, and red and marked **Overdue** once
reached.

### Add an inspection

**What this is for:** tracking a check that repeats, so it never lapses.

**Example:** N182DF needs a 50-hour oil check tracked. You add it with **New
inspection**, then choose **Save inspection**.

![The New inspection form](images/mech-new-inspection.png)

You will see the new row with a meter of what remains. If a field is refused,
the message names it.

| Way                 | How                                                                                                             |
| ------------------- | --------------------------------------------------------------------------------------------------------------- |
| **New inspection**  | Enter the reference, description, intervals (hours, cycles, months, landings) and the last-done values for each |
| **Templates**       | Open **Inspection templates**, then **Create inspection** on a template                                         |
| **Import Jobs CSV** | Load inspections from a CSV file                                                                                |
| Aircraft setup      | Administrators load an aircraft's history ([Administration](Administration.md#set-up-an-aircraft))              |
| From a manual       | **Find maintenance items** in the [Reference library](Reference-Library.md#find-maintenance-items)              |

Monthly intervals fall due on the last day of the target month. A component's
inspections stay with its serial number, even in storage, where they still
alert but no longer ground the aircraft.

### Calendar exemption

For an inspection whose calendar limit does not apply for now, open
**Details**, tick **Calendar exempt** and give the **Calendar exemption
reason / reference** (required). The calendar deadline then stops counting
toward status and alerts and the row reads **Calendar exempt**; hours and
cycles limits still apply. Unticking restores the deadline from the recorded
compliance. The form shows who last changed it and when.

### Record a completion

Completion is usually recorded by closing a work order
([Work orders](Work-Orders.md#close-out)). To record one directly:

1. Choose **Complete** on the inspection.
2. Enter the **Completion date**, **Tracked total at completion (hours)**,
   **Tracked cycles at completion** and, for a landings limit, **Aircraft
   total landings at completion**.
3. Enter **Work performed / reason** (required).
4. Choose **Record completion**.

Recurring limits move forward from the completion. A one-time inspection is
archived. **Record history** under the form is closed until you open it.
Beside its title it says whether the record has changes, for example
**3 changes** or **No recorded changes**. A plus sign (**50+ changes**) means
the count may be low: older changes are not loaded yet, the device is offline,
or a refresh is under way or failed. **Could not load changes** means the
first read failed. Open it to list every change.

## Airworthiness directives

![The Airworthiness directives screen](images/airworthiness.png)

Choose an aircraft. The search narrows by AD number, subject, section, make,
model, amendment, superseding AD or required action.

| Tile               | Counts                                           |
| ------------------ | ------------------------------------------------ |
| Tracked ADs        | ADs on the aircraft and its components           |
| ADs needing review | Imported or changed ADs not yet reviewed         |
| ADs due soon       | 30 or fewer days, hours, cycles or landings left |
| Overdue ADs        | Past a limit; these ground the aircraft          |

### Add ADs

| Way                         | How                                                                                                    |
| --------------------------- | ------------------------------------------------------------------------------------------------------ |
| **Search FAA ADs & Import** | Searches the FAA by the aircraft's and components' models. Pick matches, then import. Not in the demo. |
| **Add AD**                  | Type the AD by hand                                                                                    |
| **Other import options**    | **Import Word report** imports a `.docx` compliance report                                             |

Imported ADs start as **Needs review**. Importing never fills in compliance or
deadlines.

### Review an AD

1. Choose **Edit** on the AD (or **Details**, then **Review / edit AD**).
2. Set **Applicability**: Needs review, Applicable, Not applicable,
   Superseded, or Previously Complied With (PCW). Give the reason for "Not
   applicable".
3. For an applicable AD, **Add required action** for each action, with its
   recurrence and first due limits.
4. Tick **Applicability and source changes reviewed**. Until it is ticked, an
   applicable AD still reads **Needs review** and compliance cannot be
   recorded on it.
5. Choose **Save AD**.

Changing an AD after its applicability is decided, or after compliance is
recorded, is a correction: **Save AD** then asks for a **Reason for change**.

### Record AD compliance

**What this is for:** showing that a directive's action was done.

**Example:** AD 2019-99-02 (cargo pod drain fitting) on N208DF. The demo marks it Not applicable and gives it no actions, so **Record compliance** does not appear there. On an applicable AD (closing a work order does not record compliance):

1. Choose **Details** on the AD, then **Record compliance** on the action. It
   is disabled until the AD is reviewed as Applicable or PCW.
2. Enter the method, date and counters, mechanic and certificate, service
   bulletin, evidence or logbook reference, and work order.
3. Choose **Save compliance**.

You will see the next limit move forward, and the entry in the history.
If **Record compliance** is off, the AD is not yet reviewed as Applicable.
Repeat limits, one-time limits and **Due not set** are explained on
[AD statuses](AD-Statuses-and-FAA-Monitoring.md#statuses-you-may-see).

### Correct a compliance entry

Compliance history is never edited: you add a correction with a reason.
Anyone with maintenance permission on the aircraft can:

1. Choose **Details** on the AD, open **Compliance history**, and choose
   **Correct entry**.
2. Enter the corrected values and a **Reason for correction**.
3. Choose **Save correction**.

The correction is appended; the original stays in the history, the reports and
Change history.

A correction may be dated earlier than the entries around it, or carry counters
that do not follow them or exceed the aircraft's totals: it records what the
logbook says. The entry with the latest date sets the next due (on equal
dates, the one recorded last), and the history marks it **Sets next due**.

The due limits are recalculated only when the entry that sets the next due
after a correction would give other limits than the one that set it before:
the date or a counter that one of the action's repeat intervals counts from
differs (the date for an interval in days, the hours for one in hours, and
likewise cycles and landings), or the entry stops ending the action. That
holds whether the corrected entry stays the one that sets the next due or a
different entry takes over. Any other correction leaves all the due limits as
they are, including limits you entered by hand: one to that entry's evidence
text, mechanic or method, to a counter or date the action does not repeat by,
to another entry, or one that makes a different entry set the next due with
the same date and counters the action repeats by.

Two corrections are refused. One would leave the entry that sets the next due
without a counter the repeat interval needs; the message says which entry to
correct first. The other has hours, cycles or landings above 1,000,000, which
is a typing slip, not a reading ("Enter compliance hours, cycles and landings
of at most 1,000,000."). Above the aircraft's totals is allowed.

After an upgrade, an administrator should review each AD whose compliance
history was entered out of date order. The status of an action is read from
the entry that sets its next due, so one can change without anyone editing the
AD: an action whose latest-dated entry ends it, but a later-recorded entry does
not, now reads **Complied**; the other way round, it now reads open. Open the
compliance history, find the entry marked **Sets next due**, and check that it
is the latest one in the logbook, that the status is right, and that the limits
shown match it. Correct a wrong entry in the history.

### Reports

**Save compliance PDF** downloads a dated report. **Print compliance report**
opens it for printing (allow the new tab). Reports record what was entered;
they are not signatures.

### Statuses and FAA monitoring

Statuses such as **Needs review**, **Due now** and **Due not set**, and the
daily FAA checks, are on [AD statuses and FAA monitoring](AD-Statuses-and-FAA-Monitoring.md).
