# Vendors

> **In short:** the vendor directory of the active Flight Program, kept by its members with maintenance permission and its Flight Program administrators, and used on purchase orders.

Open **Vendors** from the menu (**Manage** → **Purchasing**, below **Costs**), or use **View vendors** on the PO page. Members with maintenance permission in the active Flight Program, and its administrators, can add and edit its vendors ([ADR-0029](adr/0029-maintenance-members-manage-inventory.md)); anyone else sees "Maintenance access required". A member who only has maintenance permission does not see the **Orders** history, the link back to purchase orders or the Aircraft Spruce notice: purchasing stays with administrators.

The PO editor displays only the vendor name. Typing offers existing names; an unknown name offers **Quick add** (name only) or **Add vendor** (the full details form). Returning from the details form preserves the unfinished PO. Per-line vendor overrides use the same selector.

Vendor details include structured address and contact fields, address lookup, website, account number, payment terms, and notes. Existing names from purchase orders, parts requests, and stock remain available; editing one creates a directory record. Vendor changes do not rewrite historical purchase orders. New PO drafts copy the selected vendor's details for printed ordering documents and retain the directory reference.

Vendor records use the existing management command persistence, optimistic version checks, audit history, and Flight Program permissions. Duplicate names are rejected case-insensitively within a program. No vendor-ordering integration is enabled by this feature.
