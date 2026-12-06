# Troubleshooting

[User guide](Home.md)

Find the message you see, then follow the fix. Messages are quoted as the app
shows them.

**Example.** Jordan Lee saved a flight in N206DF and the Sync center showed
**Needs attention** because the aircraft readings had changed. Jordan chose
**Edit and retry**, checked the new starting readings, and saved again.

Where to start:

```mermaid
flowchart TD
  A[Something is not working] --> B{Does the top bar say Offline?}
  B -->|Yes| C[Connect. Flights and problem reports still save and send later.]
  B -->|No| D{Is there a message?}
  D -->|Yes| E[Find it on this page and follow the fix]
  D -->|No| F[Reload the page]
  E --> G{Fixed?}
  F --> G
  G -->|No| H[Export pending entries in Sync center, then tell your Flight Program administrator]
```

## Signing in

| Message                                                                                                                               | Fix                                                                                                                                                              |
| ------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "Email or password is incorrect. After too many wrong tries, sign-in pauses for a while; your administrator can reset your password." | Check both. After 10 wrong tries in an hour, sign-in pauses: one more try is allowed every 6 minutes. A system administrator's password reset clears it at once. |
| "Connect to sign in for the first time on this device."                                                                               | Connect, then sign in                                                                                                                                            |
| **Time to reconnect.** "Your seven-day offline access has expired. Pending entries are preserved. Sign in again to continue."         | Connect and **Return to sign in**. Use the same account so your entries sync.                                                                                    |
| "This device's clock is behind the time you signed in. Set the date and time to update automatically, then reopen the app."           | Turn on automatic date and time                                                                                                                                  |

## The app will not open

| Message                                                                                                                                                | Fix                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Time to connect.** "Connect to the internet to finish setting up this device."                                                                       | Connect, then press **Try again**. Entries waiting on the device are kept. If you are connected and it keeps showing, tell your administrator. The app needs a connection to open the first time on a device, the first time from an iPhone or iPad Home Screen ([why](Offline.md#install-for-offline-use)), and after its stored data is removed. Do not clear the browser's data: that deletes entries waiting on the device. |
| **This install needs attention.** "This install is not set up correctly. Contact your administrator."                                                  | Tell your administrator; nothing on your device is lost. When it is fixed, press **Try again**. Do not clear the browser's data.                                                                                                                                                                                                                                                                                                |
| **Your workspace could not be opened.**                                                                                                                | **Try again**. Or **View the copy on this device** to work as if offline. Your records and pending entries are safe. If it keeps happening, tell your Flight Program administrator.                                                                                                                                                                                                                                             |
| **Something went wrong.**                                                                                                                              | Reload the page                                                                                                                                                                                                                                                                                                                                                                                                                 |
| "This part of the app could not be loaded on this device. Connect to the internet and try again; once it has been used online, it also works offline." | Connect once, open that screen, then it works offline too                                                                                                                                                                                                                                                                                                                                                                       |
| "A new version is ready. Save any open form first."                                                                                                    | Save your form, then **Reload now**                                                                                                                                                                                                                                                                                                                                                                                             |
| "This install's settings changed."                                                                                                                     | Save your form, then follow the notice. See [When the settings change](Install-Settings-Changes.md#what-each-notice-means)                                                                                                                                                                                                                                                                                                      |
| **Settings changed in another window.**                                                                                                                | Tap **Reload now**. Until you do, this window doesn't sync; entries waiting on the device are kept                                                                                                                                                                                                                                                                                                                              |

## Logging a flight

| Message                                                                                                                 | Fix                                                                                                                                                              |
| ----------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "N206DF is grounded: … Resolve or defer these items, or ask maintenance or a Flight Program administrator to override." | The aircraft may not fly. Resolve or defer the items, or maintenance or an administrator records an override ([dispatch gate](Flight-Log.md#the-dispatch-gate)). |
| "Only maintenance for this aircraft or a Flight Program administrator can override a grounded aircraft."                | Ask someone with maintenance access to the aircraft, or an administrator                                                                                         |

| "Explain the dispatch override in 10–1000 characters." | Write a longer reason |
| "Use a point for decimals, as in 2342.5, and leave out thousands commas." | Type `2342.5`, not `2342,5` or `2,342.5` |

| "Aircraft readings changed. Go back and verify the latest readings." | Someone logged a flight on the aircraft. Go back and check the new starting readings. |

| The flight shows **Needs review** | Nothing is lost. An administrator reviews it ([why](Flight-Log.md#flights-held-for-review)). |

## Pending entries

| Message or status                                                                                                                                     | Fix                                                                                                                        |
| ----------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| **Needs attention** in Sync center                                                                                                                    | Read the reason. **Edit and retry**, or **Discard entry**.                                                                 |
| "This entry was already received with different details, which were not saved. Check the flight log, then discard this copy or log the flight again." | The flight is already on the server. Check the Flight log, then discard the copy.                                          |
| "This report was already received with different details, which were not saved. Check Discrepancies, then discard this copy or report it again."      | The same, for a problem report                                                                                             |
| "You have too many open problem reports. Ask an administrator to resolve or defer some of your open reports, then send this one again."               | An administrator resolves or defers some reports; then **Sync now**                                                        |
| An entry never sends                                                                                                                                  | Check it was made in the Flight Program now active; switch back if not                                                     |
| Entries under **From an earlier server** in Sync center                                                                                               | They can't sync here. Export them ([When the settings change](Install-Settings-Changes.md#entries-from-an-earlier-server)) |

## This record was changed by someone else

"This record was changed by someone else. Review the differences."

Someone saved the record after you opened it. Nothing was overwritten. On
inspections, components, ADs, work orders and purchase orders, a review opens
and lists every field either of you changed:

| Choice         | Does                                                       |
| -------------- | ---------------------------------------------------------- |
| **Keep mine**  | Saves only the fields you changed, on top of their save    |
| **Use theirs** | Reloads the form from their save; your changes are dropped |
| **Cancel**     | Returns to your form, so you can copy a value first        |

**Keep mine** is not offered when the two saves describe one fact differently
(for example, both recorded a completion). Then **Use theirs** and make your
change again. Other forms show the message only: close and reopen the record.

## A photo is refused

Photos and files are refused when they are the wrong type, too big or too
many. For example, "HEIC photos are not accepted." on an iPhone means you
should set Camera > Formats to Most Compatible and take the photo again. The
messages, fixes and size limits are in [Files and photos](Troubleshooting-Files.md).

Job card signoff messages are in [Job cards](Job-Cards.md#who-can-sign).

## Access and administration

| Message                                                                                                                                                                                        | Fix                                                       |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| "You do not have permission for this aircraft."                                                                                                                                                | Ask your Flight Program administrator for the right group |
| "Aircraft owner access is read-only." / "Board access is read-only."                                                                                                                           | These views cannot change records                         |
| "Records packages are for users with maintenance permission on the aircraft."                                                                                                                  | Ask a mechanic or administrator for the package           |
| "Administration requires a connection." and similar ("Older records need a connection", "The cost report needs a connection.", "Cached work orders are available. Reconnect to make changes.") | Connect, then try again                                   |
| A screen is missing from your menu                                                                                                                                                             | Your groups decide what you see ([roles](Home.md#roles))  |
| "This certificate changed since you opened it. Review it again."                                                                                                                               | Reopen and check the certificate before approving         |

Still stuck? Choose **Export pending entries** in Sync center before trying
anything that might lose data, and contact your Flight Program administrator.
