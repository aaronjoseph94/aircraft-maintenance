# Administrator guide

[User guide](Home.md)

This page is your start page. It covers the jobs administrators do most.
Each job links to the full steps.

In the demo, Alex Morgan is the administrator. Jordan Lee is a pilot.

## Two kinds of administrator

| Kind                         | Covers                               | Only they can                                                                                                                            |
| ---------------------------- | ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Flight Program administrator | One Flight Program, all its aircraft | Review held flights, override the dispatch gate (maintenance on an aircraft can too), run purchasing, see costs, read the Weekly summary |
| System administrator         | Every Flight Program                 | Create Flight Programs, transfer records, reset passwords, disable accounts, change System settings                                      |

A **Flight Program** is one operator's aircraft, people and parts. The demo
has one: Demo Flight Operations.

## Your top tasks

| I want to                                         | Go to                                                                   |
| ------------------------------------------------- | ----------------------------------------------------------------------- |
| Add a person and give them access                 | [Add a person](#add-a-person-and-give-them-access)                      |
| Limit someone to certain aircraft                 | [Limit someone to certain aircraft](#limit-someone-to-certain-aircraft) |
| Approve certificates                              | [Approve certificates](#approve-certificates)                           |
| Set up a second Flight Program                    | [Set up a second Flight Program](#set-up-a-second-flight-program)       |
| See who changed what                              | [Read the change history](#read-the-change-history)                     |
| Export data                                       | [Export data](#export-data)                                             |
| Set the FAA, address, email or parts supplier key | [Set integration keys](#set-integration-keys)                           |
| Record the organization's details                 | [Record the organization](#record-the-organization)                     |
| See what a new install still needs                | [Getting started](#getting-started)                                     |

## How permission groups work

You never give a person permissions one by one. You put them in
**permission groups**. Each group says what its members may do, and on which
aircraft. A person in two groups gets both.

```mermaid
flowchart LR
  P[Person] --> G1[Group: Pilots]
  P --> G2[Group: Maintenance technicians]
  G1 --> A1[What they can do]
  G2 --> A1
  G1 --> A2[Which aircraft]
  G2 --> A2
  A1 --> R[What they see and do]
  A2 --> R
```

Every new program starts with six groups: **Observers**, **Pilots**,
**Maintenance technicians**, **Program managers**, **Aircraft owners** and
**Board (read-only)**. They are listed in
[Administration](Administration.md#default-groups). The demo starts with one,
**Pilots**. Make others under **Administration → Permission groups → Add
group**.

There is no separate inspector permission. A mechanic signs as inspector once
an administrator approves their certificate
([Approve certificates](#approve-certificates)).

## Add a person and give them access

**Example:** a new pilot, Casey Nguyen, joins Demo Flight Operations.

1. Open **Administration**. The **Users** tab is open.
2. Choose **Add user**.
3. Enter **Full name** (Casey Nguyen), **Email** (casey@example.test) and **Initial password**. Use at least 15
   characters. Share it with Casey in private.
4. Tick the group, here **Pilots**.
5. Choose **Create account**.

Casey now shows in the list, for example as "casey@example.test · Pilots".
There is no public sign-up. If the person already has an account, use **Add
existing user**.

![Administration: users and their groups](images/administration.png)

If it goes wrong: a refused password is too short or too common. "Keep at
least one active administrator." and "You cannot remove your own …" are about
[your own access](#you-cannot-remove-your-own-administrator-access).

More: [Administration](Administration.md#add-a-user).

## Limit someone to certain aircraft

**Example:** a contract pilot may fly only N206DF.

1. Open **Administration → Permission groups**.
2. Choose **Add group** and name it, for example "N206DF pilots".
3. Tick **Add flights** and **Report discrepancies** (scroll down in the form for the permissions).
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

Most exports are on the page they describe. The full list is in
[Records package and exports](Records-Package-and-Exports.md). The **CSV
extract** under **Settings** covers only some tables and is not a backup.
Backups are copies kept off-site. Each backup run makes one; for now, whoever
runs the deployment starts each run by hand (see
[Settings → System](Settings.md#system)).

## Set integration keys

A system administrator sets these in **Settings → System**:

- **FAA API key**, for aircraft look-ups.
- **Address verification**, for address look-up.
- **Email sending**, the Resend key and sender address that alert email goes out with. A test email comes to you before anything is saved.

The Ask AI provider's key and the **Allow MCP connections** switch are in
**Settings → AI** ([Settings](Settings.md#ai)).

A Flight Program administrator links the parts supplier in **Settings →
Flight Program → Aircraft Spruce account**. Steps are in
[Settings](Settings.md#system). The demo accepts no keys.

## Record the organization

A system administrator records who the install serves in **Settings →
Organization → Details**: the name, short name, address with a contact,
website and certificate number. Owners and board members see the name,
certificate number and postal address on **About these records**, never the
contact. The fields are in [Organization](../organization.md).

## Getting started

A system administrator sees **Getting started** at the top of the overview:
the steps a new install still needs, from organization details to off-site
backups, each marked **Done**, **To do**, **Waiting** or **Not available**,
with a link to where it is done. Each step is checked when the list opens;
a change you save elsewhere shows the next time it opens. **Hide** takes the list off the overview for every
administrator; **Settings → Organization → Getting started** shows it again.
In the demo, email, privacy and terms, and backups are not available. The
steps are in [Install setup](../install-setup.md#getting-started).

## You cannot remove your own administrator access

The app will not let you take away your own administrator access. Another
administrator has to make that change. The form warns you before you save.

- **System administrator.** You cannot untick your own **Global
  administrator** or **Account active**: "You cannot remove your own system
  administrator access. Ask another administrator to make this change."
- **Flight Program administrator.** You cannot remove your own access to the
  program. You also cannot untick your last administrator group, take the
  administrator role off it, or delete it: "You cannot remove your own Flight
  Program administrator access. Ask another administrator to make this
  change."
- **The last system administrator.** Nobody can disable or demote the only
  active system administrator: "Keep at least one active administrator."
  Without one, nobody could approve certificates, fix access or reset
  passwords. Make a second administrator first.

If you think someone else is using your account, ask another system
administrator to disable it. If you are the only one, use **Reset password** on
your own account: it ends every session.

## Your regular checks

Daily: held flights and waiting certificates. Weekly: **Change history →
Summary**. Monthly: the paper check, expiring dates and **Costs**.

For daily flight and maintenance work, see the [Pilot](Pilot.md) and
[Mechanic](Mechanic.md) guides.
