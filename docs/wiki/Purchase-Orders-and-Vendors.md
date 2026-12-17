# Purchase orders and vendors

[User guide](Home.md)

**Purchase orders**, **Vendors** and **Saved addresses** are under **Manage**.
Purchase orders and saved addresses are for Flight Program administrators;
mechanics see the progress of orders on their own requests. **Vendors** is open
to members with maintenance permission too, who keep the vendor list but do not
see orders (the **Orders** button on a vendor's row is for administrators).
Everything here needs a connection.

## Purchase orders

**What this is for.** A purchase order (PO) is your written order to one
vendor. It lists the parts, quantities and prices, and where to ship them.

**Example.** Alex Morgan has request PR-00001 for 4 oil filters (DEMO-1001).
Alex orders them from Example Aviation Supply, a made-up vendor used in the
demo, at 18.50 each.

### Create a purchase order

1. Choose **Maintain → Parts & repair requests**.
2. Tick the box on **PR-00001**, then choose **Add selected to purchase
   order (1)**. The part lines fill in from the request.
3. In **Vendor**, type the vendor's name. A new name offers **Quick add**
   (name only) or **Add vendor** (full details). Choose **Quick add**.
4. In **Shipping address — Saved address**, choose where the parts go, for
   example "Demo hangar — Receiving desk". No address yet? Choose **Add new
   address**.
5. In **Part 1 unit cost**, enter 18.50.
6. Choose **Save draft PO**.

You can also start from **Manage → Purchase orders → New PO**, or from
**Create PO for parts** on an inspection.

![A draft purchase order for four oil filters](images/office-po-draft.png)

**What you'll see.** **PO-00001** appears under **Purchase orders** as a
**Draft**. The request now reads **On purchase order**.

**If something goes wrong**

- Pick requests that share one vendor, currency and ship-to address before
  you choose **Add selected to purchase order**.
- A refusal starts with the order and line, for example `PO-00012, line
FILTER: …`. Fix that line.
- A tracked component line needs a unique part and serial number.

### Issue and send the order

1. Open **Manage → Purchase orders** and choose **PO-00001**.
2. Choose **Issue PO**, then **Finalize PO**. The app checks each line, and
   the shipping address must be confirmed first.
3. Choose **Save PO PDF**, or **Print PO**, and send the PDF to the vendor
   yourself.

![PO-00001 after it is issued](images/office-po-issued.png)

**What you'll see.** The title reads **PO-00001 · Issued**. **Issue PO** does
not contact the vendor: the app never sends orders. Order by phone, email or
the vendor's site and quote the PO number.

Next, when the box arrives: [Receive parts](Receive-Parts.md).

### Statuses

```mermaid
stateDiagram-v2
  [*] --> Draft: Save draft PO
  Draft --> Issued: Issue PO
  Issued --> Draft: Revise PO
  Issued --> Shipped: Record shipment
  Issued --> Received: Receive parts
  Shipped --> Received: Receive parts
  Received --> Closed: Close PO
  Draft --> Cancelled: Cancel PO
  Issued --> Cancelled: Cancel PO
```

A part shipment or receipt reads **Partially shipped** or **Partially
received**. The list filters by all these statuses. Its tiles count drafts,
open orders and orders whose delivery is overdue.

| Button                        | Does                                                                                                                                   |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| **Edit draft**                | Changes a draft                                                                                                                        |
| **Record shipment**           | Records date, carrier, tracking and quantities. Partial shipments are allowed.                                                         |
| **Revise PO**                 | Returns an issued order to draft, with a reason, before any shipment or receipt. Old revisions stay in history.                        |
| **Cancel PO**                 | Cancels a draft or issued order, with a reason. After a receipt it reads **Cancel remaining and close**: received items stay in stock. |
| **Close PO**                  | Closes an order once every quantity is received or cancelled                                                                           |
| **Print PO**, **Save PO PDF** | The order as a PDF                                                                                                                     |

Attach PDFs or photos (PDF, JPEG, PNG or WebP, up to 7 MiB) to the order or
to a receipt. After delivery activity, quantities cannot be silently edited.
A component out for repair must be received back before its order can be
cancelled.

## Vendors

**What this is for.** The vendor list keeps names and contacts in one place,
so orders use them the same way each time.

**Example.** Alex adds Example Aviation Supply, then checks what has been
ordered from it.

1. Open **Vendors** in the menu, or **View vendors** on Purchase orders.
2. Choose **Add vendor**. Enter name, address, contact, website, account
   number, payment terms and notes.
3. Choose **Orders** on the vendor's row to see its orders, newest first.

![A vendor's Orders dialog](images/vendor-orders.png)

**What you'll see.** The orders list, with "Ordered on the orders listed"
totalling issued and closed orders by currency. Drafts and cancelled orders
do not count. Use **Load older** to include older orders.

Names must be unique in the program, ignoring case. Changing a vendor does
not rewrite earlier orders.

### Aircraft Spruce

Link the program's Aircraft Spruce account in
[Settings → Flight Program](Settings.md#flight-program). Then:

- **Refresh Aircraft Spruce catalog** downloads their catalog.
- **Find at Aircraft Spruce** on a request or draft order line records their
  part number and order unit, and copies their price when the currencies
  match. Check their unit, such as each or case, matches yours.
- **Aircraft Spruce order progress** → **Sync Aircraft Spruce order** on a
  saved order shows their status, quantities and tracking.

The app never places an order: order from Aircraft Spruce yourself, quoting
the PO number. The details are in
[Aircraft Spruce connection](../aircraft-spruce.md).

## Saved addresses

Ship-to, return and billing addresses for requests and orders, shared with
your Flight Program only. Choose **Add new address** here, or from a request
or order. Only Flight Program administrators can save one.
