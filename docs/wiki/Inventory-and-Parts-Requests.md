# Inventory and parts requests

[User guide](Home.md)

**Parts & repair requests** is where you ask for a part and follow it until
it is used. **Inventory** is the stock on your shelves. Both are under
**Maintain**.

| Who                           | Can                                                                                                                      |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Mechanics                     | Create requests for aircraft they maintain; see order progress on their requests; work the Inventory and Vendors screens |
| Flight Program administrators | Everything: Inventory, reservations, issues to requests, cancellations and purchasing                                    |

Changes need a connection. Offline, quantities are marked as cached.

## A part's journey

```mermaid
flowchart LR
  A[Requested] --> B[On purchase order]
  B --> C[Received / awaiting issue]
  C --> D[Fulfilled: issued to a work order]
```

One story runs through these pages:

1. **Request** the part (this page).
2. **Order** it: [Purchase orders and vendors](Purchase-Orders-and-Vendors.md).
3. **Receive** it: [Receive parts](Receive-Parts.md).
4. **Issue** it to the work order (this page), then see what it cost:
   [Work order costs](Work-Order-Costs.md).

## Parts requests

### Request a part

**What this is for.** You tell the office what a job needs, so it can order
the part and keep it for you.

**Example.** Alex Morgan opened work order WO-2026-0001 for the 100-hour
inspection on N206DF. The job needs 4 oil filters, part DEMO-1001. Alex files
a request.

1. Choose **Maintain → Parts & repair requests**, then **New request**. (On a
   work-order task, choose **Request parts for task** instead. The source
   fills in for you.)
2. In **Request for**, choose the work order. Here that is "WO-2026-0001:
   100-hour inspection: Airframe and engine inspection".
3. Leave **Request type** on **Parts**.
4. Pick the **Priority** and the **Inventory location** where the parts will
   be kept. Add **Required by**, **Preferred vendor** or **Deliver / return
   to** if you know them.
5. Under **Item 1**, enter **Part number**, **Part name** and **Quantity**.
   Choose **Add part / component** for more items.
6. Choose **Save request**.

![The new request form for four oil filters](images/office-request-form.png)

**What you'll see.** The request appears in the list as **PR-00001**, status
**Requested**.

**If something goes wrong**

- No location to pick: add one with **Inventory → New location**. Members with
  maintenance permission can; so can administrators.
- The part is an alternate: tick "I confirm use of the listed alternate part
  number."
- Nothing saves: you are offline. Reconnect and try again.

The list filters by **Aircraft**, **Priority** (P1 AOG, P2 Routine, P3 Stock)
and **Status**. AOG means the aircraft cannot fly until the part arrives.

For scheduled work, tick **Recurring — required each time this
inspection/service/AD task is performed**. The list then makes a separate
request each time that work is added to a work order. A recurring list itself
cannot reserve or order parts.

### Reserve, order and issue

Administrators move a request on. Each status, and the button that changes
it:

```mermaid
flowchart LR
  Q[Requested] -->|Reserve| R[Reserved]
  Q -->|Add selected to purchase order| O[On purchase order]
  O -->|Receive parts| W[Received / awaiting issue]
  R -->|Issue reserved parts| F[Fulfilled]
  W -->|Issue reserved parts| F
  O -->|Record shipment, repairs only| X[Out for repair]
  X -->|Receive repair return| F
```

| Step                       | How                                                                                                         |
| -------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Hold stock for the request | **Reserve**; **Release reservation** gives it back                                                          |
| Order what is short        | Select requests with the same vendor, currency and ship-to address, then **Add selected to purchase order** |
| Receive                    | On the purchase order. Parts received for a request are reserved for it.                                    |
| Use the parts              | **Issue reserved parts**                                                                                    |
| Cancel                     | **Cancel request**, a reason, then **Cancel request and release reservations**                              |

A request issued in part reads **Partially issued**. A request that restocks
inventory is **Fulfilled** once its parts arrive.

### Issue parts to a work order

**Example.** The 4 filters arrived. Alex gives them to the job.

1. Choose the request, **PR-00001**.
2. In **Inventory action**, choose **Issue reserved parts**.
3. In **Stock lot / location**, choose the DEMO-1001 stock in **Main
   hangar**.
4. Enter **Quantity** 4, then choose **Issue reserved parts**.

![Issuing four reserved oil filters](images/office-request-issue.png)

**What you'll see.** The request reads **Fulfilled** and the stock on hand
drops to 0. The work order's **Parts issued** table shows 4 × DEMO-1001 at
the unit cost recorded at that moment.

**If something goes wrong**

- Stock past its shelf life is never available. It cannot be reserved or
  issued.
- Lines are fixed once reserved, issued or on a purchase order. To change
  one, release or cancel first.
- "Remove draft allocations or cancel outstanding PO quantities first." You
  cannot cancel a request while ordered parts have not arrived.

### Send a component for repair

1. **New request**, **Request type**: **Component repair / service**.
2. Choose an uninstalled component. Enter the defect, work requested, quoted
   cost, addresses and shipping instructions.
3. Select the request, choose **Add selected to purchase order**, then
   **Issue PO** on the order.
4. **Download repair order / tag** and **Download packing slip** from the
   request.
5. Choose **Record shipment** on the order. The component reads **Out for
   repair** and cannot be installed or edited.
6. Choose **Receive repair return** on the order, with the same serial number
   and verified hours and cycles. The same component record is updated.

### Load older

The device keeps open requests and those changed in the last 3 months. **Load
older** under the table fetches the rest. It needs a connection.

## Inventory

For members with maintenance permission in the Flight Program, and its
administrators. Open **Maintain → Inventory** to see every stock item with its
location, vendor, invoice and cost, and to add, edit, receive, issue and adjust
stock. The tiles count **Stock items**, **At or below reorder**, **Expired or
expiring** and **Recorded stock value**. Each item at or below its reorder
threshold also raises an [alert](Alerts.md) for administrators only.
A member with maintenance permission sets the **Unit cost** of a lot they add
but cannot change it afterwards: only an administrator does, because the cost
prices work orders. Reserving and issuing stock against a request, cancelling a
request and purchasing stay with administrators, because an issue writes its price into the
work order's costs.

![The Inventory screen, searched for DEMO-1001](images/office-inventory.png)

Setting up stock, finding a part, labels and scanning are on their own page:
[Stock, labels and scanning](Stock-Labels-and-Scanning.md).

### Labels and tags

**Print Label** and **Print Tag** make small stickers with a QR code. See
[Print a label or tag](Stock-Labels-and-Scanning.md#print-a-label-or-tag).
