# Aircraft setup and transfers

[User guide](Home.md) · [Administration](Administration.md)

**What this is for:** adding aircraft with their history, and moving records between Flight Programs.

**Example:** Alex Morgan adds N182DF and loads its logbook history, so it stops reading **Setup incomplete**.

## Add an aircraft

**Add aircraft** on the **Aircraft** page (or the Administration **Aircraft**
tab) adds one to the active program with verified opening readings.

## Set up an aircraft

**Aircraft → Set up an aircraft** (Flight Program administrators) loads an
aircraft's existing history in order, with a dry run first.

| Step                    | You do                                                                                          |
| ----------------------- | ----------------------------------------------------------------------------------------------- |
| 1. Aircraft             | Registration, make, model, serial, options, time source and baseline readings from the logbooks |
| 2. Components installed | **Add installed component**, or apply a component template                                      |
| 3. Inspections          | Download the CSV template, fill it in, paste or upload it                                       |
| 4. AD compliance        | The same for ADs                                                                                |
| 5. Review (dry run)     | Check what will be saved and fix rows it lists                                                  |
| 6. Save                 | Saves each row. On a failure, **Retry from the failed row** or **Fix the file**.                |

Until every step holds data, the aircraft reads **Setup incomplete**. The
chips on its card ("Baseline readings missing", "Components missing",
"Inspections missing", "ADs not reviewed") reopen the right step. A draft is
kept in this browser until you sign out.

## Transfer records between programs

System administrators, on **Flight Programs**:

1. Choose the **Record type**: **Aircraft**, **Stored component** or **Storage
   location**.
2. Choose the **Record to transfer** and the **Destination Flight Program**.
3. Enter the **Transfer reason** and choose **Transfer record**.

An aircraft takes its flights, problems, inspections, components and history.
Its costs stay with the program that paid. A transfer waits while the aircraft
has open parts requests or undelivered purchase-order lines; the message lists
them. A component must be removed from its aircraft first. Transfers do not
change anyone's access.

**Add Flight Program** and **Edit Flight Program details** are on the same
page.
