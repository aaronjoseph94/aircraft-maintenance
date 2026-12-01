# Receive parts

[User guide](Home.md)

Receiving is how a delivery becomes stock. You do it on the purchase order,
under **Manage → Purchase orders**. It is for Flight Program administrators
and needs a connection. The order itself is in
[Purchase orders and vendors](Purchase-Orders-and-Vendors.md).

## Receive parts into stock

**What this is for.** You tell the app what actually arrived. The parts then
count as stock, and a request waiting for them is ready to issue.

**Example.** The 4 oil filters for PO-00001 arrived with invoice INV-1001.
Alex Morgan receives them.

1. Open **Manage → Purchase orders** and choose **PO-00001**.
2. Choose **Receive parts**.
3. Check the **Receipt date**. Enter the **Invoice number**.
4. For **DEMO-1001 quantity received**, enter 4. Set the **received
   condition**, and an **expiration date** if the part has a shelf life.
5. Choose **Confirm receipt into inventory**.

![The receive parts form](images/office-po-receive.png)

**What you'll see.** The order reads **PO-00001 · Received**, and a receipt
line shows "DEMO-1001: 4 · new" with a **View inventory** link. In
**Inventory**, DEMO-1001 now has 4 in **Main hangar**. Request PR-00001 reads
**Received / awaiting issue**, with the 4 filters already reserved for it.
Next step: [Issue parts to a work order](Inventory-and-Parts-Requests.md#issue-parts-to-a-work-order).

**If something goes wrong**

- Only some parts came: enter what arrived. The order reads **Partially
  received**. Receive the rest later.
- A refusal about a date: a receipt can be backdated, but not before the
  order was issued or into the future.
- A tracked component needs a unique part and serial number and verified
  hours and cycles. It arrives uninstalled. Install it with a work order.

When every quantity is received or cancelled, choose **Close PO**.

## Core returns

Some parts are sold as an exchange: you send the old unit (the core) back for
credit. Tick **Part … is an exchange (core return due)** on an order line.
The core is due 30 days after receipt unless you change it.

Receiving the unit creates a core return in the **Core returns** list under
the orders:

1. It reads **Pending** until you choose **Mark … core shipped** and enter the
   tracking number.
2. It reads **Shipped** until you choose **Mark … core credited**, which
   records the vendor's credit.
3. **Show credited cores** lists the finished ones.

## Component repairs

A component sent out for repair comes back with **Receive repair return** on
its order. Enter the same serial number and verified hours and cycles. The
same component record is updated. See
[Send a component for repair](Inventory-and-Parts-Requests.md#send-a-component-for-repair).

## Older orders

The device holds open orders, orders changed in the last 3 months, and orders
for requests it keeps. **Load older** fetches older orders. It needs a
connection.

An order line for a request older than the device keeps shows "Request not
loaded" until the request loads. **Print PO** and **Save PO PDF** are off
until then. Offline you will see: "This order names requests older than this
device keeps. Reconnect to show them and print the order."
