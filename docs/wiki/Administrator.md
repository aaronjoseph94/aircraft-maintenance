# Administrator guide

[User guide](Home.md)

This page is your start page. It covers the jobs administrators do most.
Each job links to the full steps.

In the demo, Alex Morgan is the administrator. Jordan Lee is a pilot.

## Two kinds of administrator

| Kind                         | Covers                               | Only they can                                                                                       |
| ---------------------------- | ------------------------------------ | --------------------------------------------------------------------------------------------------- |
| Flight Program administrator | One Flight Program, all its aircraft | Review held flights, override the dispatch gate, run purchasing, see costs, read the Weekly summary |
| System administrator         | Every Flight Program                 | Create Flight Programs, transfer records, reset passwords, disable accounts, change System settings |

A **Flight Program** is one operator's aircraft, people and parts. The demo
has one: Demo Flight Operations.

## Your top tasks

| I want to                                  | Go to                                                                   |
| ------------------------------------------ | ----------------------------------------------------------------------- |
| Add a person and give them access          | [Add a person](#add-a-person-and-give-them-access)                      |
| Limit someone to certain aircraft          | [Limit someone to certain aircraft](#limit-someone-to-certain-aircraft) |
| Approve certificates                       | [Approve certificates](#approve-certificates)                           |
| Set up a second Flight Program             | [Set up a second Flight Program](#set-up-a-second-flight-program)       |
| See who changed what                       | [Read the change history](#read-the-change-history)                     |
| Export data                                | [Export data](#export-data)                                             |
| Set the FAA, address or parts supplier key | [Set integration keys](#set-integration-keys)                           |

## How permission groups work

You never give a person permissions one by one. You put them in
**permission groups**. Each group says what its members may do, and on which
aircraft. A person in two groups gets both.

```mermaid
flowchart LR
  P[Person] --> G1[Group: Pilots]
  P --> G2[Group: Inspectors]
  G1 --> A1[What they can do]
  G2 --> A1
  G1 --> A2[Which aircraft]
  G2 --> A2
  A1 --> R[What they see and do]
  A2 --> R
```

Example groups you might make for Demo Flight Operations:

| Group      | Can do                                                        | Aircraft |
| ---------- | ------------------------------------------------------------- | -------- |
| Pilots     | Read, add flights, report discrepancies                       | All      |
| Mechanics  | Read, report and resolve discrepancies, manage maintenance    | All      |
| Inspectors | Read, report discrepancies, manage inspections and components | All      |
| Office     | Flight Program administrator (purchasing and costs need it)   | All      |

The app starts each program with six groups. The demo ships one, **Pilots**.
Make the others under **Administration → Permission groups → Add group**.

## Add a person and give them access

**Example:** a new pilot, Jordan Lee, joins Demo Flight Operations.

1. Open **Administration**. The **Users** tab is open.
2. Choose **Add user**.
3. Enter **Full name**, **Email** and **Initial password**. Use at least 15
   characters. Share it with Jordan in private.
4. Tick the group, here **Pilots**.
5. Choose **Create account**.

Jordan now shows in the list, for example as "jordan@example.test · Pilots".
There is no public sign-up. If the person already has an account, use **Add
existing user**.

![Administration: users and their groups](images/administration.png)

If it goes wrong:

- "Keep at least one active administrator." is not about the new user. See
  [your own access](#you-cannot-remove-your-own-last-administrator-access).
- A refused password is too short or too common. Pick a longer one.

More: [Administration](Administration.md#add-a-user).

## Limit someone to certain aircraft

**Example:** a contract pilot may fly only N206DF.

1. Open **Administration → Permission groups**.
2. Choose **Add group** and name it, for example "N206DF pilots".
3. Tick **Add flights** and **Report discrepancies**.
4. Under **Aircraft access**, choose **Only selected aircraft** and tick
   N206DF.
5. Choose **Save**, then put the person in that group.

![The group form with Only selected aircraft chosen](images/admin-group-form.png)

Afterwards the person sees only N206DF. You must choose either **All aircraft
in this program** or **Only selected aircraft**. The form will not save
without one.

## Approve certificates

**Example:** a mechanic files an A&P certificate (airframe and powerplant).

1. Open **Administration → Users**. Waiting certificates are at the top.
2. Check the holder, number, ratings and dates against the real certificate.
3. Choose **Approve**.

Nobody approves their own certificate. Until you approve it, it is not
printed on logbook entries. More: [Administration](Administration.md#approve-a-certificate).

## Set up a second Flight Program

Only a system administrator can do this.

1. Choose **Flight Programs**, then **Add Flight Program**.
2. Make it the active program.
3. Add its users, then its aircraft with **Set up an aircraft**.

Afterwards it has its own groups, people and aircraft. Nothing carries over
from the first program. More: [Administration](Administration.md#flight-programs-and-switching).

## Read the change history

**Example:** you want to know who deferred a problem report on N208DF.

1. Open **Change history**.
2. Choose **N208DF** in the aircraft list.
3. Read the entries, newest first. Choose **View recorded values** to see
   before and after.

Nothing in the log can be edited or deleted. More:
[Change history](Change-History.md).

## Export data

Most exports are on the page they describe: the records package per aircraft,
the board summary, costs and the planning list. The full list is in
[Records package and exports](Records-Package-and-Exports.md).

The **CSV extract** under **Settings** covers only some tables. It is not a
backup. Backups are nightly and off-site (see
[Settings → System](Settings.md#system)).

## Set integration keys

A system administrator sets these in **Settings → System**:

- **FAA API key**, for aircraft look-ups.
- **Address verification**, for address look-up.

A Flight Program administrator links the parts supplier in **Settings →
Flight Program → Aircraft Spruce account**. Steps are in
[Settings](Settings.md#system). The demo accepts no keys.

## You cannot remove your own last administrator access

If you are the only administrator, the app refuses to remove, disable or
demote you. It says "Keep at least one active administrator."

This is on purpose. Without an administrator, nobody could approve
certificates, fix access or reset passwords. Make a second administrator first. Then change your
own access.

## Your regular checks

Daily: held flights and waiting certificates. Weekly: **Change history →
Summary**. Monthly: the paper check, expiring dates and **Costs**.

For daily flight and maintenance work, see the [Pilot](Pilot.md) and
[Mechanic](Mechanic.md) guides.
