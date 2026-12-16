# Signoff messages and rules

[User guide](Home.md) · [Job cards](Job-Cards.md)

Use this page when a job card will not let you sign, or a signoff disappeared.
Who may sign is on [Job cards](Job-Cards.md#who-can-sign).

The **Technician signoff** and **Inspection signoff** buttons are never greyed
out. A click that cannot sign shows the reason beside the buttons, and nothing
is signed: the app and the server check the same rules, and the server checks
them again whatever the screen allowed.

| Message                                                                                                                                                            | Fix                                                              |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------- |
| "Make the task ready before signing."                                                                                                                              | Set the status past draft and save                               |
| "Enter a completion date (today or earlier) before signing or completing this job card."                                                                           | Enter the day the work was finished                              |
| "Someone else changed this job card, so it was not signed. Reload it and sign again."                                                                              | Reload, check their changes and sign again                       |
| "Technician signoff is required before inspection signoff."                                                                                                        | The technician signs first                                       |
| "Inspection signoff must be by a different person than the technician."                                                                                            | Ask another qualified person                                     |
| "Add your certificate type and number under My certifications to sign as inspector."                                                                               | File your certificate ([Mechanic](Mechanic.md#your-certificate)) |
| "Add a mechanic, repairman or inspection authorization certificate under My certifications to sign as inspector."                                                  | Only a maintenance certificate counts                            |
| "Your mechanic certificate is waiting for a Flight Program administrator or system administrator to approve it; you can sign as inspector once it is approved."    | Ask an administrator to approve it                               |
| "Sign the work-order job card, not the reusable template."                                                                                                         | Open the copy in the work order                                  |
| "You are offline. Reconnect to sign this job card."                                                                                                                | Reconnect                                                        |
| "You need maintenance access to this aircraft to change or sign its job cards."                                                                                    | Ask an administrator for maintenance access                      |
| "Set this completed job card back to Ready before signing it." (or "canceled")                                                                                     | Set the status to Ready and save, then sign                      |
| "Your unsaved changes would set the job card to completed, and a completed job card cannot be signed. Sign it before changing the status, or set the status back." | Sign first, then complete                                        |

## What clears a signoff

| Change                                                  | Signoffs                      |
| ------------------------------------------------------- | ----------------------------- |
| Editing the content, or new evidence                    | Cleared; sign again           |
| The same, on a completed card                           | Cleared; the card is Ready    |
| A status change                                         | Kept                          |
| Back to draft                                           | Cleared                       |
| The completion date filled in, kept or moved at signoff | Kept                          |
| A new technician signoff                                | Clears the inspection signoff |
| A repeat technician signoff                             | Keeps the completion date     |

For a signed completed or canceled card, the form says before you save, and
beside **Upload evidence**, when the change will clear the signoffs ("Saving
these changes sets this job card back to Ready and clears its signoffs.").
An open card shows the fixed line "Edits clear signoffs."

In the card form a signoff button saves your unsaved changes first; nothing is
saved if the app can tell the signoff could not follow. If the server refuses
the signoff after the save, the message starts "Your changes were saved but
not signed." A cleared signoff stays in the card's history.
