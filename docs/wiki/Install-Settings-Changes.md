# When the settings change

[User guide](Home.md) · [Offline](Offline.md) · [Troubleshooting](Troubleshooting.md)

## What this is for

Your organization's copy of the app is its **install**. Sometimes the install
gets new settings, such as a new server address. The app tells you in a notice
at the top of the screen. You choose when to apply them, so nothing you are
typing is lost. Some settings also apply whenever the app opens or reloads in
any tab; the app's other open windows then ask you to reload them.

When the app picks up a new name or icon, it shows it in every open window at
once, with no notice, and you keep working.

The name comes from the organization's details in Settings, once a system
administrator saves them. The sign-in screen shows it too. While the server
is unreachable, the sign-in screen may show the install's default name and
color, with no logo, until it is back.

## Example

Jordan Lee logged a flight in N206DF at a strip with no signal. Back at KFDK,
the app showed:

> This install's settings changed. They take effect once the entries and
> photos waiting on this device have synced; until then this device keeps
> syncing to the current server.
>
> Yours: 1. Other people's: 0.

A minute later the flight synced. The notice changed to "This install's
settings changed. Reload to apply. After the reload, everyone signs in again on
this device." Jordan saved the open form and tapped **Reload now**. The app
reloaded with the new settings, and Jordan signed in again.

```mermaid
flowchart TD
  A[Settings change] --> B{New server address?}
  B -->|No| D[Reload now]
  B -->|Yes| C{Online and nothing waiting?}
  C -->|No| E[App keeps the current server and keeps syncing]
  E --> C
  C -->|Yes| D
  D --> F[App reloads with the new settings]
```

## Apply new settings

1. Save any form you have open, in every window of the app.
2. Tap **Reload now** in the notice. It reads **Reloading…** while the app gets
   ready. This can take a few seconds.
3. The app reloads. Your other open windows reload too, or show "Settings
   changed in another window." Tap **Reload now** in those windows. Until you
   do, they don't sync. Entries waiting on the device are kept.

Afterwards the notice is gone. For a new server address the notice also says
"After the reload, everyone signs in again on this device." Have your password
at hand, and sign in again before you go where there is no signal: the app
works offline only once you have signed in.

Reloading the page from the browser does not apply a new server address. Use
**Reload now** in the notice.

## What each notice means

| Notice                                                                                 | What to do                                                                                    |
| -------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| "This install's settings changed. Reload to apply."                                    | Save open forms, then **Reload now**                                                          |
| "… Connect to the internet, then reload to apply."                                     | Connect. **Reload now** appears when you are online, once nothing holds it                    |
| "… They take effect once the entries and photos waiting on this device have synced …"  | Stay connected and let them sync. **Export my pending entries** saves a copy of yours         |
| "… They take effect once every flight started on this device has ended."               | Finish the flight with **End flight**. If you can't find it, ask an administrator             |
| "… A system administrator must apply them on this device."                             | Ask a system administrator to export the entries and move the device on                       |
| "… can't be matched to a server, so they can't sync."                                  | Ask a system administrator. They can export these from the Sync center and move the device on |
| "… this device couldn't check what's waiting to sync. Close the app's other windows …" | Close the app in other tabs and windows, then **Reload now**                                  |
| "… this device couldn't save them. Check that the browser lets this app save data …"   | Allow this site to save data in the browser's settings, then **Reload now**                   |
| "The newest version of the app was still installing, or couldn't be checked. …"        | Tap **Reload now** again. A new version of the app sometimes needs one more press             |

"Yours" counts the entries and photos you saved on this device. "Other
people's" counts everyone else's. Other people's entries send when they sign
in on this device again.

## If entries can't sync

Some entries never send from here, for example those of someone who left. Only
a system administrator can move the device on while entries wait:

1. Tap **Export all pending entries on this device** and keep the file.
2. Tap **Move to the new settings anyway**.

Anything still waiting stays on this device. It shows in the Sync center under
**From an earlier server**. If someone saves a new entry after your export,
export again before you move.

## Entries from an earlier server

After a move, the app may say "2 entries or photos from an earlier server are
still on this device and can't sync here." The app keeps them on this
device and never deletes them.

1. Tap **See them in the Sync center**. They are listed under **From an earlier
   server**, with open flights.
2. Tap **Export my entries from the earlier server** to save yours. A system
   administrator can tap **Export all entries from the earlier server**.
3. Keep the file as a record, or give it to an administrator.

The notice comes back each time you open the app. Close it with the **X** for
now.

## If something goes wrong

- **Reload now keeps coming back.** Read the notice: it says what is waiting.
- **Your entries don't send.** Open the Sync center. Fix any entry marked
  **Needs attention**, and switch to the Flight Program an entry was made in.
- **Other people's entries hold the change.** They send when that person signs
  in on this device. If they can't, ask a system administrator.
- **There is no Reload now button.** Connect to the internet first.
- **A window says "Settings changed in another window."** Another window of
  the app started with new settings, such as a new server address. Tap
  **Reload now** in this window.
