# Stock, labels and scanning

[User guide](Home.md)

This page is for administrators who keep the shelves. It covers setting up
stock, finding a part, moving stock, and printing and scanning labels. The
screen is **Maintain → Inventory**. Requests and issues are in
[Inventory and parts requests](Inventory-and-Parts-Requests.md).

## Set up stock

**What this is for.** Stock needs a place to live before anything can be
ordered into it.

**Example.** Alex Morgan sets up the hangar's parts shelf.

1. Choose **New location**. Enter a **Location name**, such as "Main hangar",
   and its address and contact. Choose **Save**.
2. To add a part you already have, choose **New stock item**. Enter the part
   number and alternate, description, condition, location, quantity and
   **Reorder at or below**. Vendor, invoice, PO and **Unit cost** are optional.
   **Unit cost** is the cost of one unit. If the invoice gives only a total,
   type it in **Invoice total** and the app works out the unit cost from it
   and the quantity; the total itself is not saved. Clearing the total puts
   the unit cost back to what it was before you typed the total, and the line
   under the fields says so ("Unit cost put back to 12.00." or "Unit cost
   cleared."). A total the field refuses (a comma, for example) does the same
   as soon as you type the next character or change the quantity, and so does
   a total too large to work out. Typing in **Unit cost** clears the total,
   and the app does not change your number until you type a new total.
3. For a part with a serial number, choose **Category → Trackable Aircraft
   Component**. It then also appears under [Components](Components.md).
4. On oil, tick **Engine oil**, so pilots can draw it down when they log oil.

**What you'll see.** The item appears under **Inventory** with its location
and quantity. Parts you order and receive create their own stock items, so
you rarely need step 2. See [Receive parts](Receive-Parts.md).

**If something goes wrong**

- **New stock item** is grayed out: add a location first, and check you are
  online.
- An item counts under **At or below reorder** once its quantity is at or
  below **Reorder at or below**. Set that number high enough to leave time to
  order.

## Find a part

**Example.** Alex wants to know if there are oil filters on the shelf.

1. Open **Inventory**.
2. Click **Search inventory** and type part number, serial number,
   description, location, vendor, invoice or PO. "DEMO-1001" works.
3. To see only stock near its end of life, choose a **Shelf life** filter:
   expired, or expired and expiring within 30 days.

![Inventory searched for DEMO-1001](images/office-inventory.png)

**What you'll see.** One card per match with **Qty**, location, condition,
vendor, invoice, PO and cost. "Reserved 4 · Available 0" means the filters
are already held for a request.

## Move stock

**Move stock** on an item records a receipt, an issue or a counted balance.
Choose a **Movement type**: **Receive stock**, **Issue stock** or **Set
counted balance**, then a **Quantity**.

Each movement keeps who, when, and the balance before and after. Stock can
never go negative. Installing a component or finishing an inspection does not
use stock by itself: record what you used with an issue.

## Print a label or tag

**What this is for.** A sticker with a QR code lets anyone with access open
the exact record by scanning the part.

| Button          | Prints                                                                                       |
| --------------- | -------------------------------------------------------------------------------------------- |
| **Print Label** | A 2-inch sticker with part number, QR code and, for components, serial                       |
| **Print Tag**   | A 2-inch-wide parts-removal sticker for a hang tag (tracked components), 4 inches by default |

**Set up once**

1. Choose **Print Label** on any item.
2. Enter the **QR website address**: the app's shared address that phones
   will open.
3. Choose **Save print settings**. Printing stays off until you do.
4. Choose **Test inventory link** to check it opens.

**Print**

1. Choose **Print Label** on the item.
2. Check the preview, then choose **Print**.
3. In your computer's print window, pick the label printer and 2-inch paper.
   Use scale **100%**, no margins, and turn headers and footers off.

![The label preview with its QR code](images/office-label-print.png)

**What you'll see.** A small sticker with "PART NO. DEMO-1001" and the QR
code.

**If something goes wrong**

- **Print** is dim: the address is missing or not a web address. Enter it and
  save.
- The sticker is cut off or scaled: check scale 100% and the paper size.
- A scan lands on a sign-in page: that is normal. The record opens after
  sign-in.

## Scan a label

**Example.** Alex walks to the shelf and wants the oil filter record on a
phone.

1. Choose **Maintain → Scan label**. (**Scan** on **Inventory** or
   **Components** does the same.)
2. Allow the camera when the browser asks, then hold the label in view.
3. No camera, or it will not read? Type the code in **Enter code manually**:
   the label link, serial number or part number. Choose **Open item**.

![Scan label with a code typed in](images/office-scan-label.png)

This picture comes from a computer with no camera, so it shows the typed
route. On a phone you see the camera view instead.

**What you'll see.** The stock item or component opens. The camera stops
after the first code it reads. Choose **Scan again** to read another.

**If something goes wrong**

- **Camera unavailable**: allow the camera in the browser's site settings, or
  type the code.
- **Label not opened**: the message says why. A label from another Flight
  Program says "This label belongs to …". A code that matches nothing is not
  opened.
- Stock items open for members with maintenance permission in the Flight
  Program, and for administrators; someone who can only read sees "This
  label’s item is not available to you in the active Flight Program." Components
  open for anyone who can read the aircraft.
