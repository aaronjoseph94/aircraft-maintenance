# Administration

[User guide](Home.md)

**What this is for:** **Administration** (under Manage) decides who can do
what: users, permission groups and aircraft access. It needs a connection:
"Administration requires a connection."

**Example:** Alex Morgan, the administrator, adds Jordan Lee as a pilot and
checks which aircraft Jordan can see. The short version is on the
[Administrator guide](Administrator.md).

![Administration: users and their groups](images/administration.png)

## Flight Programs and switching

A **Flight Program** owns aircraft, people, storage locations and stock.
Everything you see belongs to the **active** program, chosen in the account
panel (your initials at the right of the top bar), or under **All sections**
on a phone.

- With one program, you enter it automatically. The last one you chose is
  remembered on your account.
- Switching needs a connection.
- System administrators also see **Unassigned records**: records no program
  owns, and account-wide history.

## Users

### Add a user

| Who                           | Button                | Does                                                           |
| ----------------------------- | --------------------- | -------------------------------------------------------------- |
| System administrators         | **Add user**          | Creates an account with groups in any program                  |
| Flight Program administrators | **Add user**          | Creates an account in the active program only                  |
| Flight Program administrators | **Add existing user** | Adds an active account by email, without changing its password |

1. Enter **Full name**, **Email** and **Initial password** (at least 15
   characters; common passwords are refused). Share it privately.
2. Tick the permission groups. **Observers** is read-only. A system
   administrator ticks them under **Flight Program access**, program by
   program, and can also tick certifications if known.
3. Choose **Create account**.

There is no public sign-up and no self-service password reset.

### Change a user

| Task                        | How                                                                                                                                                         | Who                   |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------- |
| Change groups               | **Edit access** (a Flight Program administrator sees **Edit program access**), tick or untick groups                                                        | Administrators        |
| Remove from a program       | System administrators: untick every group in that program. Flight Program administrators: tick **Remove access to this Flight Program**. The account stays. | Administrators        |
| Reset a password            | **Reset password**, enter a **New password**. "Existing sessions will be revoked when the device reconnects." It also clears a sign-in lockout.             | System administrators |
| Disable an account          | **Edit access**, untick **Account active**. Every session ends.                                                                                             | System administrators |
| Make a global administrator | **Global administrator (all aircraft and settings)**                                                                                                        | System administrators |

The last active administrator cannot be disabled or lose the global
administrator tick: "Keep at least one active administrator." Without one,
nobody could fix access or approve certificates.

You cannot do either to your own account: "You cannot remove your own system
administrator access. Ask another administrator to make this change." The form
warns you before you save. If you think someone else is using your account, ask
another system administrator to disable it. If you are the only one, use
**Reset password** on your own account instead: it ends every session.

As a Flight Program administrator, you cannot remove your own access to the
program either: "You cannot remove your own Flight Program administrator
access. Ask another administrator to make this change." Another administrator
of the program, or a system administrator, does it.

### Approve a certificate

Certificates waiting for approval are listed at the top of **Administration →
Users**: every member's for a system administrator, the active program's
members' for a Flight Program administrator.

1. Check the holder, number, ratings and dates against their real certificate.
2. Choose **Approve**.

Nobody approves their own certificate. If the holder changed it meanwhile:
"This certificate changed since you opened it. Review it again."

## Permission groups

A **permission group** is a set of permissions over all or some aircraft in
one program.

### Default groups

Each new program gets:

| Group                   | Permissions                                                 |
| ----------------------- | ----------------------------------------------------------- |
| Observers               | Read                                                        |
| Pilots                  | Read, add flights, report discrepancies                     |
| Maintenance technicians | Read, report and resolve discrepancies, manage maintenance  |
| Program managers        | Flight Program administrator                                |
| Aircraft owners         | Owner portal (read-only); no aircraft until you assign them |

### Create or edit a group

1. **Permission groups → Add group**, or **Edit group**.
2. Enter the **Group name**.
3. Tick permissions: **Add flights**, **Report discrepancies**, **Resolve
   discrepancies online**, **Manage inspections and components online**, **See
   flight tracking** (positions and routes once tracking is on, and paid
   position lookups). All groups can read their aircraft.
4. Or tick one role: **Aircraft owner (read-only owner portal)** or **Flight
   Program administrator**. Owner groups cannot write.
5. Under **Aircraft access**, choose **All aircraft in this program** or **Only
   selected aircraft** and tick them. You must choose one.
6. Save.

A group's program cannot be changed after saving. **Delete group** lists the
users affected first. You cannot delete your own last administrator group in a
program, or take the administrator role off it: the form and the delete dialog
show "You cannot remove your own Flight Program administrator access. Ask
another administrator to make this change."

![Permission groups](images/admin-groups.png)

![The group form: aircraft access](images/admin-group-form.png)

A member with flight permission only gets the simplified
[pilot view](Pilot.md#what-you-see).

### Groups to review

System administrators may see groups listed above the group cards as
**Opened to all aircraft** or **Review**: older groups whose aircraft list
became empty. **Edit group** and choose aircraft or all aircraft to clear it.

## Retired board groups

Board groups, and the fleet summary they once gave, were retired in December 2026. A board group saved before then is still listed under **Permission
groups**, marked **Retired board group: no access**, with the line "Members get
nothing from this group. Delete it." and **Can: Nothing**. It gives its members
no screen, no record, no aircraft, no alert email, no flight tracking and no
Ask AI. A member whose only group it was belongs to no Flight Program and sees
an empty workspace; a member who also holds another group keeps exactly what
that group gives. Their account, password and Settings stay as they were.

A retired board group cannot be edited, and no new one can be made: the form
has no board role. An out-of-date app that tries to save one is refused with
"Board groups are no longer available.", and an edit of a stored one with
"Board groups no longer grant access. Delete this group instead of editing
it." Delete it: **Delete group** lists who is in it first, and the deletion is
recorded in **Change history** like any other. Nothing is converted for you.
Give each person who still needs to see the fleet an ordinary group (for
example **Observers**) or an aircraft owner group.

## Aircraft

**Add aircraft** on the **Aircraft** page (or the Administration **Aircraft**
tab) adds one to the active program with verified opening readings.

### Set up an aircraft

**Aircraft → Set up an aircraft** loads an aircraft's existing history in six
steps, with a dry run first. See
[Aircraft setup and transfers](Administration-Aircraft-and-Transfers.md#set-up-an-aircraft).

## Transfer records between programs

System administrators can move an aircraft, stored component or storage
location to another program. See
[Aircraft setup and transfers](Administration-Aircraft-and-Transfers.md#transfer-records-between-programs).
