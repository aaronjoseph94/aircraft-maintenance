# Reference library

[User guide](Home.md)

The **Reference library** (under **Manage**) keeps your PDF manuals in one
place, linked to aircraft. Inspections, component requirements and job cards
can point to a page in a manual. Kept manuals open offline.

You see the manuals of the aircraft you can read. Uploading needs maintenance
access to the manual's aircraft and a connection. The **Manual / revision**
and **Aircraft / PDF** headers sort the list, which shows 10 manuals a page.

Each row has **Open manual**, a cloud button that keeps the manual on this
device, and **More** (⋯). **More** holds **Edit reference**, **Find
maintenance items** and **Import maintenance CSV**; editing needs maintenance
access, and finding and importing also need a connection.

## Upload a manual

**What this is for.** The current manual is one tap away from the job that
needs it.

**Example.** Alex Morgan uploads the maintenance manual for N206DF, so the
100-hour inspection can point to it.

1. Choose **Manage → Reference library**, then **Upload manual**. (**Manuals**
   on the **Aircraft** page does the same for that aircraft.)
2. Choose the **Aircraft**: N206DF.
3. Enter **Manual title**, **Document number**, **Revision / temporary
   revisions** and **Revision date**.
4. Under **PDF manual**, choose the file. It can be up to 200 MiB.
5. Choose **Save manual**.

![The upload form with a title, document number and revision filled in](images/office-upload-manual.png)

**What you'll see.** The manual appears in the library, listed under its
aircraft.

**If something goes wrong**

- **Save manual** does nothing: the title, revision and PDF are required.
- The file is refused: it must be a PDF of 200 MiB or less.
- You cannot upload: you need maintenance access to that aircraft, and a
  connection.

Each upload is a separate record that never changes. Upload a new revision as
a new manual. References to the old revision keep working. Manuals cannot be
deleted or replaced.

## Open a manual

Choose the manual in the library, or a manual reference on an inspection,
requirement or job card. The viewer opens at the referenced page. If your
browser ignores the page number, the number is shown above the viewer.
**Open PDF in browser** and **Download PDF** are there too.

Large manuals download in parts, so even a 200 MiB manual opens; on a slow
connection the app renews its link and carries on. If the download fails, the
viewer says why, for example that the connection was lost. Closing the viewer
stops the download.

## Keep on this device

**What this is for.** A kept manual opens in the hangar with no signal.

1. Choose the cloud button (**Keep on this device**) on the manual's row, or
   **Keep on this device** beside **Download PDF** in the viewer. The viewer's
   button shows the file's size.
2. Wait for the download. The row shows progress, with **Cancel download**,
   then **On this device**. Only a complete copy is kept; if the download
   fails, the row says why and nothing is kept.

**What you'll see.** The manual opens offline from the library, the viewer
and every reference. At the end of the search bar, a small chip shows how many
manuals are kept and how much space is left. When the browser may clear them if
storage runs low, the chip says **May be cleared if storage runs low** beside
its warning icon, at every screen width. When the browser protects them, a
shield icon says so; hover over the chip, or use a screen reader, for that and
for the space the manuals use. **Remove from this device** deletes the copy.

A kept copy is removed when you sign out, when your access to it ends, or when
another Flight Program is chosen. The browser may also remove it when storage
runs low, unless the library shows storage as protected. On an iPhone, add the
app to the Home Screen so Safari keeps it.

## Find maintenance items

On a saved manual, **More → Find maintenance items** searches its text for
inspections and life limits to add.

1. Confirm the model association (aircraft model, or a component's maker,
   model and part number).
2. Choose the first and last PDF pages, then **Search manual**. Start with the
   time-limits chapter.
3. Filter the results by a phrase such as "Phase 2".
4. Choose **Create inspection**, **Create component service requirement** or
   **Create component** on a result. Check every value against the manual and
   enter verified compliance history, then save.

Searching creates nothing. The search reads the PDF's text in your browser. It
cannot prove it found every item, so always read the source.

**More → Import maintenance CSV** on a manual is the alternative: download the
templates, fill them in, and load them into a review table.
