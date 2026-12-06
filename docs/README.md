# Documentation map

Every page in `docs/`, grouped by who reads it. A page can appear under more than one reader. Words in **bold** are defined in [GLOSSARY.md](../GLOSSARY.md). For the screens step by step, use the [user guide](wiki/Home.md); for the app explained without code, the [handbook](handbook/README.md).

## Start here

- [Getting started: administrators](getting-started/admin.md): the first day on a new install, from Getting started to the first aircraft.
- [Getting started: mechanics and inspectors](getting-started/mechanic.md): the daily round of status, discrepancies, work orders and sign-off.
- [Getting started: install setup](getting-started/install-setup.md): how a customer install is set up, from accounts to the first administrator.
- [Features by role](features-by-role.md): every feature, grouped by who uses it.
- [Architecture](architecture.md): the parts of the system, the offline model and the security and audit principles, with diagrams.

## Organization administrators

For system administrators and Flight Program administrators.

- [Organization](organization.md): the organization's details, accent colour, logo and icons under Settings → Organization.
- [Records time zone](records-time-zone.md): the calendar the server keeps the install's dates on, and how a change is recorded.
- [Privacy notice and terms of use](privacy-and-terms.md): publishing the install's own texts as numbered versions.
- [Flight Program access](flight-program-access.md): Flight Programs, permission groups, roles, transfers and offline isolation.
- [Aircraft and Flight Programs](aircraft-programs.md): adding and editing aircraft, and the Flight Programs directory.
- [Aircraft setup](aircraft-setup.md): loading an aircraft's history in one guided pass, from CSV templates.
- [Aircraft photos](aircraft-photos.md): the photo on each aircraft card.
- [User certifications](user-certifications.md): pilot and mechanic certificates and their approval.
- [Alerts](alerts.md): who is told what, by bell, email and push, and expiring dates.
- [Change history](change-history.md): the append-only change log and the weekly summary.
- [Board view](board-view.md): the read-only fleet summary for board members.
- [Records package](records-export.md): one aircraft's complete records as a ZIP for an inspector, buyer or insurer.
- [Paper check](reconciliation.md): the monthly list to tick against the paper logbooks.
- [Error reports](error-reports.md): what a device's error report holds, and the privacy wording.
- [Sample program](sample-program.md): the isolated fictional program for exploring a live install.

## Mechanics and inspectors

- [Maintenance workflows](maintenance-workflows.md): inspections, components, due soon and overdue, inventory and how saves stay consistent.
- [Work orders](work-orders.md): opening, working and closing a work order, with component work at close-out.
- [Job cards](task-cards.md): job card templates, copies on a work order, and signoffs.
- [Logbook entries](logbook-entries.md): generated 43.9 and 43.11 wording and PDFs.
- [Airworthiness directives](airworthiness.md): the AD register, compliance records, corrections and FAA DRS monitoring.
- [Inspection templates](inspection-templates.md): reusable inspection definitions activated onto an aircraft.
- [Landing schedules](landing-schedules.md): limits counted in landings.
- [Component templates](component-templates.md): component types and their requirements, from a template or CSV.
- [Tracked components in inventory](component-inventory.md): serialized components in storage, and installing or removing them through a work order.
- [Maintenance CSV import](maintenance-csv-import.md): importing inspections and tasks drafted from a manual.
- [Task file import](task-csv-import.md): importing a task file to one destination.
- [Reference library](reference-library.md): manuals in the browser, kept on the device for offline use.
- [Logbook page photos](logbook-photos.md): a photo of the paper logbook tied to its app record.

## Pilots

- [Offline entries](offline.md): pending entries, the Sync center, held flights, colliding changes and installing the app.
- [Flight log options](flight-log-options.md): the extra fields an aircraft adds to the flight form.
- [Checklists](checklists.md): ForeFlight checklists and the guided flight trial.
- [Flight plans](flight-plans.md): reading an ICAO flight plan PDF and flying it.
- [Flight tracking](flight-tracking.md): where an aircraft was last reported and where a flight went, from the customer's own tracking provider, under a monthly budget.
- [Reading aids](reading-aids.md): larger text, term tips and the Glossary page (the keyboard shortcuts are gone).

## Parts and purchasing

- [Parts and repair requests](parts-and-repair-requests.md): requesting parts or a repair and following it to fulfilment.
- [Maintenance parts availability](maintenance-parts.md): requesting parts from maintenance records.
- [Purchase orders](purchase-orders.md): orders to vendors, from draft through shipment and receipt to close.
- [Vendors](vendors.md): the vendor directory.
- [Aircraft Spruce](aircraft-spruce.md): ordering from Aircraft Spruce with the program's own account.
- [Inventory labels and tags](inventory-printing.md): QR labels and component tags.
- [Inventory attachments](inventory-attachments.md): images and PDFs on stock items.
- [Saved addresses](saved-addresses.md): shipping addresses kept per Flight Program.
- [Address verification](address-verification.md): the shared address fields and lookup.

## Setting up an install

For the customer's administrator and for the vendor who deploys.

- [Install guide](guide/install-guide.md): the customer's steps, from opening accounts to Getting started.
- [Install setup: the first administrator](install-setup.md): the one-time setup code, its page and what a claim records.
- [Deployment](deployment.md): releases, Deploy an install, one-off data steps, known limits and the runbook list.
- [Installs runbook](runbooks/installs.md): setting up or changing an install, staging included.
- [Backup and restore](runbooks/backup-restore.md), [Dropbox records copy](runbooks/dropbox-records-copy.md), [Monitoring](runbooks/monitoring.md), [Incident response](runbooks/incident-response.md), [Break-glass administrator access](runbooks/break-glass-admin.md), [Production database access](runbooks/database-access.md), [Credential encryption key](runbooks/credentials-key.md), [Unreferenced file sweep](runbooks/file-sweep.md): the operating runbooks.

## Developers

- [Developing the app](development.md): running locally, connecting Convex, every check and the dev container.
- [Architecture](architecture.md): diagrams, module boundaries, the offline model and the audit principles.
- [CONTEXT.md](../CONTEXT.md): the full system map and the rules between the layers.
- [CONSTRAINTS.md](../CONSTRAINTS.md): the engineering standards every change follows.
- [History paging](history-paging.md): the retention window, history pages and their measured limits.
- [File links](file-links.md): short-lived signed links to stored files.
- [Decisions](adr/): one record per standing decision (ADRs).
- [Research](research/): reviews behind some decisions.
- [Screenshots](images/README.md): how the pictures in these docs are retaken.
- [Agent instructions](agents/): the issue tracker, triage labels and domain docs for coding agents.
