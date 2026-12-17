---
status: accepted
date: 2026-12-17
---

# Members with maintenance permission manage the inventory

The inventory (stock lots, storage locations and vendors) used to belong to Flight Program administrators alone: in the snapshot, in every write, in the menu and in the files kept with a lot. The people who fit a part, count the shelf and know what was used are the mechanics, and an operator with one administrator had that person re-keying what a mechanic told them. The owner asked for the same behaviour as the product this one follows: a member whose group grants maintenance works the inventory. This product keeps FAA maintenance records, and the inventory holds prices, invoice numbers and vendor account numbers, so the change is made at one named rule, widened only where listed, with every site that stays administrator-only pinned beside it.

## Decision

- **One rule.** `managesInventory(snapshot)` in `src/domain/programs.ts` is `programPermission(s, "maintenance")`: true for an active system administrator, a Flight Program administrator, or a member whose group grants maintenance in the **active** Flight Program. It is program-wide: a group's aircraft list does not narrow it, because stock belongs to no aircraft. Another program's inventory is not visible and not writable, exactly as before (`ownsActive`). No site writes the permission test itself for the inventory.
- **What the rule opens.** Every site calls the helper, in its own layer:
  - the snapshot: stock, locations, vendors and the change-log rows of those records (`scopedSnapshot`, `canSeeManagedRecord`, the audit filter);
  - writes: creating and editing stock, locations and vendors, and receiving, issuing and adjusting stock (`management/checks.ts` `mayWrite`); the change-log row is the one an administrator's save writes, with the mechanic as actor;
  - the scan of a stock label (`inventoryScan.ts`);
  - files on a lot or a component held in stock, to list, open, upload and remove (`inventoryAttachmentAccess`, the snapshot's file list in `convex/operations.ts`, the links in `convex/fileLinks.ts`);
  - the menu: Inventory and Vendors (`navigation.ts`), and the controls on those screens.
- **A lot's unit cost is changed by administrators.** A member who only manages the inventory may set the cost of a lot they create, but changing the cost of a saved lot is refused ("A Flight Program administrator changes a lot's unit cost."; the form shows the field read-only). The cost prices work: issues recorded before issue prices existed are costed at the lot's current cost, and every later issue copies it into the administrator-only cost record, so an editable cost would let a mechanic re-price past work orders on aircraft they cannot read. The cost stays visible; only the change is withheld.
- **A purchase order's receipt documents stay with the order.** `poFiles.finish` copies a receipt's document onto each lot it brought in, sharing the order file's blob. Those copies are the order's files: a member who only manages the inventory does not see them in the file list, cannot open them and cannot remove them (they get "Attachment not found."), and the change-log rows that name them ("Receipt attachment from PO-…") are hidden from them. A copy is recognised by sharing the blob with a purchase-order file (`isReceiptCopy`), so copies made before this decision are covered; in the demo the copy carries `receiptCopy`.
- **A component installed on an aircraft is that aircraft's record.** Its files follow maintenance permission on that aircraft (`managesInventoryItem`), so a mechanic limited to one aircraft cannot file on a component installed on another aircraft of the same program. A component held in stock follows the inventory rule. The refusals: "Maintenance access to this Flight Program's inventory is required." (a lot or a stored component, and also a missing item, another program's, or a component on an aircraft the member cannot read, so the answer says nothing about records they may not see) and "Maintenance access to this component's aircraft is required." (an installed component on an aircraft the member can read but not maintain).
- **What stays with administrators.** Each is pinned by the role matrices (`src/domain/inventoryAccess.test.ts` and `convex/inventoryAccess.test.ts`, one test per kind of person) unless it says otherwise:
  - purchase orders, their pages, files (list, upload, remove, link) and history;
  - reserving, issuing and cancelling against a parts request, and restock (stock) requests, in the snapshot and in the history pages (`convex/history.test.ts`), because an issue writes its price into the work order's cost record (a mechanic still sees the request's progress);
  - the stock rows a parts request writes (`stock.reserve`, `stock.release`, `stock.issue`) in the change log: their reasons name the request, its order and an administrator's free-text cancellation reason;
  - cost records and reports (a mechanic still gets labor hours only, with `issuedParts` left out);
  - low-stock alerts, expiring dates and their change-log rows, and **saving** a saved address;
  - user, group, program and settings administration (unchanged files, not tabled here).

## What a mechanic newly sees

In the active Flight Program only: stock lots with unit cost, invoice number and purchase-order reference text; locations; vendors with account number and payment terms; the files kept with stock and with stored components; and the change-log rows of those records. A lot's purchase-order reference is plain text: the purchase order is not in the mechanic's snapshot and the screens link to none. Saved addresses are not part of this change: every member already reads the active program's saved addresses (parts requesters pick ship-to entries), and a mechanic now also reads each location's address and contact in the inventory records. Not visible: a purchase order or a receipt's document, a cost record or rate, a restock request, an expiring date, the stock rows a parts request wrote, another program's anything. The Vendors screen drops what the server would refuse a mechanic: the order history, the link back to purchase orders and the Aircraft Spruce notice.

Search, alerts, Ask AI's tools and the MCP tools read the viewer's scoped snapshot and keep no rule of their own, so stock becomes findable for these members and stays absent for everyone else. `convex/assistantTools.test.ts` and `convex/mcpTools.test.ts` pin that each follows the snapshot.

## Tenant and audit

The program boundary is untouched. Every site keeps `ownsActive` or the program check next to the role check, and the isolation suite gains a member of another program who holds maintenance permission: every read of this program's stock, locations, vendors and files is empty, every write is refused with the answer for a record that never existed, and nothing changes. No change-log row is added or reworded: a mechanic's inventory change writes the same row an administrator's does, with the mechanic as actor, before and after, and the reason the form asked for. Rows about expiring dates and the stock rows a parts request writes stay hidden from them (`ADMIN_AUDIT_ACTION`); `INVENTORY_AUDIT_ACTION` names the inventory's, and a file row is shown only to someone who may see that file (`managesInventoryItem`).

## Consequences

- **Prices are readable by more people, not writable.** A stock lot's unit cost, invoice and reference are visible to every member with maintenance permission in the program, and the lot's own cost is the number an issue copies into the administrator-only cost records, so a mechanic can work out an issue's price from the lot. They cannot change a saved lot's cost, and the cost they set on a lot they create is what an administrator's later issue records.
- **The role matrix is the specification.** `src/domain/inventoryAccess.test.ts` is one table of every action against every kind of person (system administrator, program administrator, maintenance on every aircraft, on one aircraft, read-only, pilot, maintenance in another program, inactive). `convex/inventoryAccess.test.ts` runs the same columns through the real mutations and the snapshot, and `src/data/demoInventoryAccess.test.ts` pins three rows in the demo, whose inventory runs the same domain functions.
- **Documented gaps.** `convex/savedAddresses.ts` keeps the contact fields of a location behind administration in its address list; the snapshot now gives them to a mechanic, so the two differ and the comment says so. The Planning forecast already showed components held in stock to any reader and is unchanged. The parts-request form still offers saving a new vendor to administrators only (`REFACTOR_ROADMAP.md`).

## Considered options

- **A new inventory permission on groups:** rejected. It adds a field to every group and a screen to explain it, for a rule the owner asked to follow the existing maintenance permission.
- **Letting mechanics issue and reserve against requests:** rejected. An issue writes the lot's price into a work order's cost record, which only administrators read; widening it would widen the costs.
- **Narrowing the rule by a group's aircraft list:** rejected. Stock belongs to no aircraft, so an aircraft list has nothing to narrow; installed components are the exception, and follow their aircraft.
