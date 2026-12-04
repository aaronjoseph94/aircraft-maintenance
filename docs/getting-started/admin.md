# Getting started: administrators

> **In short:** the first system administrator works through the **Getting started** list on the overview: organization details, records time zone, email sending, privacy and terms, the first Flight Program, people and permission groups, the first aircraft, and off-site backups. Each step links to where it is done and shows as done only once the server sees the work saved.

## Your first day

<img src="../images/getting-started.png" alt="The overview of the demo with the Getting started list: Organization details to do, Records time zone done, Email sending and Privacy notice not part of the demo, First Flight Program done" width="720">

A real install lists eight steps, in this order ([install setup](../install-setup.md#getting-started)). The demo lists all eight too, but marks email sending, privacy and terms, and off-site backups as not part of the demo, so its count is out of five:

| Step                            | Where                                                             | Done when                                                |
| ------------------------------- | ----------------------------------------------------------------- | -------------------------------------------------------- |
| Organization details            | Settings → Organization → Details                                 | The name and a contact (email or phone) are saved        |
| Records time zone               | Settings → Organization → Records time zone                       | Kept or changed                                          |
| Email sending                   | Settings → System → Email sending                                 | A Resend key is saved and its test email accepted        |
| Privacy notice and terms of use | Settings → Organization → Privacy and terms                       | Both are published                                       |
| First Flight Program            | Flight Programs                                                   | One exists, with its default permission groups           |
| People and permission groups    | Administration                                                    | An active account holds a group in a Flight Program      |
| First aircraft                  | Aircraft → **Set up an aircraft**                                 | An aircraft in the open Flight Program has no setup gaps |
| Off-site backups                | Nothing to do: the vendor runs the backup workflow, by hand today | The first off-site copy has arrived                      |

**Hide** takes the list off the overview for every administrator; Settings → Organization → Getting started shows it again. Offline there is no list.

## The records time zone

<img src="../images/records-time-zone.png" alt="Settings, Records time zone: Eastern Time (America/New_York) set by Alex Morgan, a time zone select, a Reason for the change field and a Change time zone button, with Privacy and terms below" width="720">

The server keeps the install's dates on this calendar: what counts as overdue in emails, the year in new work order numbers, the board view's quarters. A change applies from then on and needs a reason; nothing already recorded is re-dated ([records time zone](../records-time-zone.md)).

## People and access

- **Accounts are created by administrators.** There is no public sign-up. Create each person's account under Administration and give them the permission groups they need.
- **A new Flight Program starts with six groups**: Observers, Pilots, Maintenance technicians, Program managers, Aircraft owners and Board (read-only). An aircraft owners group covers no aircraft until you assign them.
- **Certificates need approval.** A mechanic's certificate allows an inspection signoff only after a Flight Program administrator or system administrator approves it ([user certifications](../user-certifications.md)).

The rules are in [Flight Program access](../flight-program-access.md); how the parts fit is in [architecture](../architecture.md#who-can-see-and-do-what).

## Then

- Make the app your own: name, accent colour, logo and icons ([organization](../organization.md)).
- Load each aircraft's history in one pass ([aircraft setup](../aircraft-setup.md)).
- Decide who gets which alerts ([alerts](../alerts.md)).
- Every screen step by step: the [administrator's user guide](../wiki/Administrator.md).
