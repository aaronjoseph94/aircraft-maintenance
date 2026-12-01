# AD statuses and FAA monitoring

[User guide](Home.md) · [Inspections and ADs](Inspections-and-ADs.md#airworthiness-directives)

What the status labels on an AD mean, and how the app watches the FAA for new
ADs.

## Statuses you may see

| Status                                                                                                                  | Means                                                                               |
| ----------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Needs review                                                                                                            | Imported or changed and not yet reviewed; compliance cannot be recorded until it is |
| Due now                                                                                                                 | An hours, cycles or landings limit at 0 remaining: overdue                          |
| Counter unavailable                                                                                                     | A limit the app cannot read, for example hours on a part that does not track time   |
| Due not set                                                                                                             | Recurs without a fixed interval; enter the next limit                               |
| "This one-time limit (…) was not cleared when compliance was recorded on (date). If compliance satisfied it, clear it." | Older data; use **Clear initial limit** if it was satisfied                         |

Repeating limits move forward from each compliance. A first-time limit without
a repeat interval is cleared. A terminating action ends the recurrence.

## FAA monitoring

Under **FAA monitoring and updates**: **Enable daily checks**, **Save
monitoring settings**, and **Check FAA now**. New matches arrive as candidates
to review. A program can monitor up to 25 aircraft. The FAA key is set by a
system administrator ([Settings](Settings.md#system)).
