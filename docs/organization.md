# Organization

Each install serves one organization. Its Flight Programs are divisions of
it. System administrators record who that organization is under
**Settings → Organization**.

## Details

The **Details** block (`/settings#organization-details`) holds:

| Field              | Rules                                                                                           |
| ------------------ | ----------------------------------------------------------------------------------------------- |
| Name               | Required. 1 to 60 characters on one line.                                                       |
| Short name         | Optional. Up to 20 characters, for places with little room.                                     |
| Address            | Optional. The same address fields as elsewhere, with a contact name, email and phone.           |
| Website            | Optional. `https://` is added when left out; a user name or password in the address is refused. |
| Certificate number | Optional. The operator certificate number, if the organization holds one. Up to 40 characters.  |

**Who may edit.** Only system administrators. The server refuses everyone
else, and the form loads the full record from an administrators-only read.

**Who sees what.** Every view, owners and board members included, reads the
name, short name, website, certificate number and the address's postal lines.
The contact name, email and phone are seen only by system administrators.

**Where it shows today.** On **About these records** (`/about`): the name
with its certificate number (for example "Skyline Aviation, certificate
number SKY123"), then the postal address. The section appears once the
organization is saved. Records packages and status sheets will print the
certificate number in a later release.

**The address's company line.** The address has its own **Company /
organization** field. About these records leaves that line out when it
repeats the organization's name, so the name never prints twice. Fill it
only when the postal address needs a different company line, for example a
hangar or a parent company.

**Saving.** Changes need a connection; offline, and until the full record
has loaded, the block reads "Reconnect to change." or stays read-only. Each
save keeps a new version and writes one row in the
[change history](change-history.md) listing only the fields that changed. A
save that changes nothing says "No changes to save." and writes nothing. If
another administrator saved first, the stale-save review shows their values
beside yours, with **Keep mine**, **Use theirs** and **Cancel**.

If the stored details cannot be read, the block says so; saving the form
again replaces them.
