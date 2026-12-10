# Offline

[User guide](Home.md)

## What this is for

Pilots can log flights and report problems with no signal. Everything else
needs a connection. The device keeps a copy of your Flight Program for seven
days from sign-in.

![The Sync center with nothing waiting](images/sync-center.png)

## Example

Jordan Lee flew N206DF from KFDK and landed at a strip with no signal. At the
ramp, Jordan opened **Log flight**, entered the flight and saved it. The app
said the entry was waiting to send. A problem report for the left landing
light went the same way. Back at KFDK the phone reconnected. Both entries sent
by themselves, and the flight log showed them a minute later.

```mermaid
flowchart LR
  A[No signal: save a flight] --> B[Pending entry on the device]
  B --> C[Signal returns]
  C --> D[App sends the entry]
  D --> E{Server accepts it?}
  E -->|Yes| F[Synced: in the flight log]
  E -->|Held| G[Needs review by an administrator]
  E -->|Refused| H[Needs attention: fix and retry]
```

## What works offline

| Works offline                                         | Needs a connection                                                |
| ----------------------------------------------------- | ----------------------------------------------------------------- |
| Log flights, Start flight and End flight              | First open and first sign-in on a device                          |
| Resume a flight plan's preflight saved on the device  | Starting a flight from a flight plan                              |
| Report problems                                       | Resolving and deferring problems                                  |
| Photograph the logbook line for a flight              | Work orders, job cards, inspections, components, ADs              |
| Read every screen from the copy on the device         | Inventory, parts requests, purchasing                             |
| Checklists and their checkmarks; guided flight drafts | Corrections, flight reviews, access changes                       |
| Manuals kept on the device                            | Switching Flight Program                                          |
| Alerts under the bell                                 | **Load older**, Change history in full, Costs, the Weekly summary |

The pill in the top bar says **Connected** or **Offline**. On a phone the
**Connected** pill is not drawn, to leave room for the Ask AI button; a screen
reader still reads it. **Offline** keeps its chip on every screen.

## Pending entries and the Sync center

A flight or problem report saved offline is a **pending entry**. It waits on
the device and is sent by itself when connected.

1. Look for the line under the top bar, such as "3 entries waiting to send".
2. Choose **See entries** to open the **Sync center** (under Manage). It lists
   your entries, oldest first, and waiting photos as **Photo waiting**.
3. Choose **Sync now** to send without waiting.

| Control or status          | Means                                                                  |
| -------------------------- | ---------------------------------------------------------------------- |
| **Sync now**               | Send now                                                               |
| Awaiting sync              | Waiting for a connection                                               |
| **Needs attention**        | The server refused it, with the reason shown                           |
| **Edit and retry**         | Opens the form filled in from the entry, to fix and save again         |
| **Discard entry**          | Deletes it from the device after confirmation. It cannot be recovered. |
| **Export pending entries** | Saves your entries as a file, for a record or for support              |

The server checks every entry again when it arrives. It may refuse one for
good: an aircraft grounded before the flight began, a pilot no longer in the
program, oil not in stock. A dropped connection is simply retried.

A flight that reaches the server after the aircraft changed is not refused but
held for review ([Flight log](Flight-Log.md#flights-held-for-review)).

Entries made in another Flight Program sync once you switch back to it.

Entries saved under an earlier server address show under **From an earlier
server**. They can't sync here, but you can export them
([When the settings change](Install-Settings-Changes.md#entries-from-an-earlier-server)).

## What the device keeps

The device keeps your aircraft, inspections, ADs, components, members and
every open item, plus recent history: 6 months of flights and flight plans, 3
months of most other records. Older records stay on the server. Choose **Load
older** under a list to fetch them when connected. The full list is in
[What the device keeps](Offline-Device-Data.md).

## Seven days

Offline access lasts 7 days from sign-in. **Settings → This device** shows
when it ends. Then the app shows **Time to reconnect.**:

- "Your seven-day offline access has expired. Pending entries are preserved.
  Sign in again to continue."
- **Return to sign in** and **Export my pending entries** are offered.

Sign in with the same account to send the waiting entries.

A device clock running behind gets "This device's clock is behind the time you
signed in. Set the date and time to update automatically, then reopen the
app."

## Signing out

Sign out with the arrow beside your name (or **Sign out** in **More** on a
phone). It deletes from the device everything the app keeps for you: the copy
of the Flight Program, pending entries and photos, favorites, unsent drafts,
and manuals kept on the device. Theme, larger text, collapsed menu groups and
label printer settings stay.

If anything has not synced, the app asks first, for example "2 entries and 1
photo haven't synced":

```mermaid
flowchart TD
  A[Sign out] --> B{Entries or photos not synced?}
  B -->|No| C[Device cleared and signed out]
  B -->|Yes| D[The app asks first]
  D -->|Stay signed in| E[Nothing deleted. They send when connected.]
  D -->|Delete and sign out| F[Unsynced entries and photos deleted for good]
```

On a shared device, entries someone else left stay until they sign in.

A session that ends without signing out (after seven days, or when an
administrator resets your password or disables your account) removes the copy
and kept manuals when next connected. Pending entries and photos stay and sync
when you sign in again.

## If something goes wrong

- **An entry says Needs attention.** Read the reason, then **Edit and retry**.
- **An entry never sends.** Check you are in the Flight Program it was made in.
- **The app shows Time to reconnect.** Connect and sign in with the same
  account. Nothing is lost.

More in [Troubleshooting](Troubleshooting.md#pending-entries).

## A new version

"A new version is ready. Save any open form first." **Reload now** switches to
it. An unsaved form is lost, so save first.

## New settings

"This install's settings changed." means the app has new settings for your
organization. Save open forms, then tap **Reload now**. A new server address
waits until you are online and your entries have synced. See
[When the settings change](Install-Settings-Changes.md).

## Install for offline use

Install the app ([Home](Home.md#install-it-on-a-phone)) and open it online once
so it can save itself for offline use. The notice "App installed for offline
use." confirms it, and the cloud icon in the top bar then reads "Connected ·
Ready offline" (point at it, or a screen reader reads it). On a phone the icon
is not drawn while connected, to leave room for the Ask AI button, but a screen
reader still reads it. Offline, it becomes an **Offline** chip on every screen.

The first time the app opens on a device, it needs a connection to get your
organization's settings. Without one it shows **Time to connect.**: connect,
then press **Try again**
([Troubleshooting](Troubleshooting.md#the-app-will-not-open)). After that, it
opens offline.

On an iPhone or iPad, the app on the Home Screen keeps its data apart from
Safari, sign-in included. Open it from the Home Screen once while connected
and sign in there, even if you have already used it in Safari.
