# Architecture

> **In short:** a React progressive web app (PWA) keeps a copy of one Flight Program on the device and talks to the install's own Convex deployment, which checks every permission and writes every change in one transaction with an append-only change log. Pilots' flights and problem reports wait in an on-device outbox while offline. This page gives the picture; [CONTEXT.md](../CONTEXT.md) is the full system map and its rules.

## The parts of an install

Every customer has its own install: its own Cloudflare site, Convex deployment, Resend account and, for off-site backups, R2 bucket. Nothing is shared between installs.

```mermaid
flowchart LR
  subgraph Device["Phone, tablet or desktop"]
    App["PWA (src/)<br/>screens + workspace store"]
    IDB[("IndexedDB<br/>Flight Program copy,<br/>outbox, drafts")]
    SW["Service worker (src/sw.ts)<br/>app shell offline"]
    Demo["Demo backend<br/>(src/data/demoBackend.ts)"]
  end
  subgraph CF["Cloudflare"]
    Site["Static site + Worker (worker/)<br/>/config.json, manifest, icons"]
  end
  subgraph Convex["Convex deployment (convex/)"]
    Fns["Queries, mutations, actions<br/>permission checks, runCommand"]
    DB[("Records, change log,<br/>file storage")]
    Crons["Scheduled jobs<br/>AD check, alert digest"]
  end
  Ext["Outside services, called only by Convex:<br/>Resend email, Web Push, FAA DRS,<br/>Geoapify, Aircraft Spruce"]
  subgraph GH["GitHub Actions"]
    Deploy["Deploy an install"]
    Backup["Nightly backup<br/>run by hand today"]
  end
  R2[("Cloudflare R2<br/>off-site backups")]
  DBX[("Dropbox, optional<br/>readable Excel copy")]
  Mon["Uptime monitor,<br/>if one is set up"]

  App --- IDB
  App --- SW
  App -. demo mode .-> Demo
  App -->|HTTPS| Site
  App -->|WebSocket| Fns
  Site -->|public branding| Fns
  Fns --> DB
  Crons --> Fns
  Fns --> Ext
  Deploy -->|convex deploy| Convex
  Deploy -->|wrangler deploy| Site
  Backup -->|convex export| Convex
  Backup --> R2
  Backup -.-> DBX
  Backup -.->|heartbeat| Mon
```

- **The app** reads no per-install value at build time. It loads `/config.json` from the Worker when it starts, so every install runs the same release ([ADR-0016](adr/0016-one-release-for-every-install-and-a-staging-install.md)).
- **The Worker** answers only requests no built file matches: `/config.json`, the manifest and the icons, using the install's variables and the public branding it reads from Convex.
- **Outside services** (Resend, Web Push, the FAA DRS API, Geoapify, Aircraft Spruce) are called only from Convex actions. The browser's only outside call is the vendor's error reporting, which receives scrubbed reports ([error reports](error-reports.md)).
- **Backups** come from the Nightly backup workflow, which today runs only by hand, from one GitHub environment ([backup runbook](runbooks/backup-restore.md)).
- **The demo** runs entirely in the browser with fictional data, through the same domain rules as the server.

## Module boundaries

| Directory                      | Layer  | Owns                                                                                                                        |
| ------------------------------ | ------ | --------------------------------------------------------------------------------------------------------------------------- |
| `src/components`, `src/styles` | UI     | Screens and forms. Read the workspace snapshot; write through one `Backend` method or the outbox.                           |
| `src/domain`                   | Domain | Types and zod schemas, the rules (status, dispatch gate, due dates, close-out) and the permissions. Pure: no I/O, no React. |
| `src/data`                     | Data   | The workspace store and outbox, the `Backend` interface with its Convex and demo adapters, IndexedDB, PDFs and reports.     |
| `convex`                       | Server | Schema, sign-in, every public function, permission checks, the command transaction, the change log writer, scheduled jobs.  |
| `worker`                       | Config | The install's Cloudflare Worker.                                                                                            |
| `scripts`                      | Script | Setup (`setup:auth`, `setup:code`), the local preview server, the backup job and records workbook, screenshots.             |

Imports flow one way:

```text
src/components ──► src/data ──► src/domain ◄── convex
src/components ─────────────────► src/domain
```

Business rules live once, in `src/domain`: the browser, the demo and the server call the same functions. Screens shape forms into commands and show results. The full table, the allowed exceptions and the commands that check the directions are in [CONTEXT.md §3 and §5](../CONTEXT.md#5-module-boundary-rules).

## How a change is saved

A screen calls one `Backend` method; the server runs it as one Convex mutation, which is one transaction: a refusal writes nothing ([ADR-0003](adr/0003-server-writes-through-one-command-transaction.md)).

```mermaid
sequenceDiagram
  participant UI as Screen
  participant B as Backend (src/data)
  participant RC as runCommand (convex)
  participant D as Domain rule (src/domain)
  participant T as Records + change log
  UI->>B: one command
  B->>RC: payload + active Flight Program
  RC->>RC: check permission and record versions
  RC->>D: apply the command to a working copy
  RC->>T: save changed records
  RC->>T: append change log entries
  T-->>UI: the workspace query updates every screen
```

A save based on an old copy of a record is refused. The inspection, component, AD, work order and purchase order forms then show who changed what and offer **Keep mine**, **Use theirs** or **Cancel** ([offline entries](offline.md#when-two-people-change-the-same-record)).

## Working offline

The device keeps a copy of the active Flight Program for seven days from sign-in, and the service worker keeps the app itself. Only two kinds of entry can be made without a connection: **flights** and **problem reports**. Every other change needs a connection.

```mermaid
sequenceDiagram
  participant P as Pilot
  participant O as Outbox (IndexedDB)
  participant S as Convex
  participant A as Administrator
  P->>O: log a flight or report a problem
  Note over O: checked on the device first:<br/>permission, dispatch gate, readings
  O->>S: sync when online and signed in
  alt accepted
    S-->>O: saved, the totals update
  else aircraft changed meanwhile
    S-->>A: held flight, "Needs review"
    A->>S: accept (with corrections) or reject
  else refused
    S-->>O: stays in the Sync center with the reason
  end
```

- The server is idempotent on each entry's id, so a retried entry is never saved twice.
- A held flight changes no totals until an administrator decides; both decisions keep the original values in the change log.
- Sign-out deletes what the device keeps for that user, and asks first when entries have not synced.

Details, including several legs flown offline and what a refused entry shows, are in [offline entries](offline.md).

## Who can see and do what

```mermaid
flowchart TD
  Org["Organization<br/>(one per install)"] --> FP1["Flight Program"]
  Org --> FP2["Flight Program"]
  FP1 --> G["Permission groups<br/>read, flight, discrepancy,<br/>resolve, maintenance"]
  G -->|all or selected aircraft| M["Members"]
  SA["System administrator"] -.->|every program, user and group,<br/>unassigned records| Org
```

- **Flight Programs** are divisions of the one organization and the first access boundary: every aircraft, location and stock item belongs to exactly one, or is unassigned and seen only by system administrators.
- **Permission groups** grant permissions over all or selected aircraft of one program. A group can also make its members **Flight Program administrators**, give an **aircraft owner** a read-only portal for their aircraft, or, if saved before board groups were retired, do nothing at all: a stored board group grants no access ([ADR-0026](adr/0026-retire-board-view-and-board-groups.md)).
- A new program starts with five groups: Observers, Pilots, Maintenance technicians, Program managers and Aircraft owners (`src/domain/defaultPermissionGroups.ts`).

Every rule is in [Flight Program access](flight-program-access.md).

## Security and audit principles

These hold for every change, however small ([CONTEXT.md §5](../CONTEXT.md#5-module-boundary-rules)):

1. **The server enforces every permission.** Hiding a button is a convenience; every public query, mutation and action checks the caller on the server.
2. **The change log is append-only.** One function writes it and no code edits or deletes an entry. A correction is a new entry with a reason that keeps the original ([ADR-0005](adr/0005-audit-log-protection-by-access-and-backups.md)).
3. **Corrections are appended, not overwritten.** AD compliance records, revised work orders and held-flight decisions all keep what was first recorded.
4. **No secrets reach the browser.** Keys for email, the FAA, Geoapify and Aircraft Spruce stay on the deployment, saved credentials are encrypted, and stored files are reached only through links that expire after five minutes ([file links](file-links.md)).
5. **Accounts are created by administrators.** There is no public sign-up; the first administrator is created with a one-time setup code ([ADR-0002](adr/0002-administrator-provisioned-accounts.md), [ADR-0018](adr/0018-first-administrator-by-one-time-setup-code.md)).

## Decisions

Each standing decision has a record in [`adr/`](adr/):

| ADR                                                                     | Decision                                                                 |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| [0001](adr/0001-sso-in-app-not-cloudflare-access.md)                    | Access control stays in the app                                          |
| [0002](adr/0002-administrator-provisioned-accounts.md)                  | Administrators provision accounts; no public sign-up                     |
| [0003](adr/0003-server-writes-through-one-command-transaction.md)       | Server writes go through one command transaction                         |
| [0004](adr/0004-logbook-generator-and-status-record-system.md)          | The app generates logbook wording and holds the status records           |
| [0005](adr/0005-audit-log-protection-by-access-and-backups.md)          | The change log is protected by limited access and off-site backups       |
| [0006](adr/0006-architecture-cleanup-priorities-before-launch.md)       | Which architecture cleanups happen before launch                         |
| [0007](adr/0007-convex-pro-one-project.md)                              | Convex Pro, one project                                                  |
| [0008](adr/0008-daily-backups-off-site-90-days-monthly-forever.md)      | Daily off-site backups, 90 days plus one a month forever                 |
| [0009](adr/0009-password-for-everyone-plus-google-and-microsoft.md)     | Every user keeps a password (Google and Microsoft later removed by 0015) |
| [0011](adr/0011-readable-records-copy-in-dropbox.md)                    | A readable copy of the records in Dropbox                                |
| [0012](adr/0012-urgent-alerts-by-web-push-and-immediate-email.md)       | Urgent alerts by Web Push and immediate email                            |
| [0013](adr/0013-history-retention-window.md)                            | The workspace keeps a retention window and pages older history           |
| [0014](adr/0014-backups-encrypted-only-with-a-key.md)                   | Off-site backups are encrypted when a backup key is set                  |
| [0015](adr/0015-remove-google-and-microsoft-sign-in.md)                 | Everyone signs in with a password                                        |
| [0016](adr/0016-one-release-for-every-install-and-a-staging-install.md) | One release for every install, and a staging install                     |
| [0017](adr/0017-install-wide-settings-as-append-only-versions.md)       | Install-wide settings are append-only versions                           |
| [0018](adr/0018-first-administrator-by-one-time-setup-code.md)          | The first administrator is created with a one-time setup code            |
| [0019](adr/0019-records-time-zone.md)                                   | The records time zone is an audited setting                              |
| [0020](adr/0020-install-identity.md)                                    | Install identity: organization record, public branding and images        |
| [0021](adr/0021-flight-tracking-and-flightradar24-positions-only.md)    | Flight tracking on demand, under a budget, positions only                |
| [0022](adr/0022-maintenance-may-override-a-grounded-aircraft.md)        | Maintenance may override a grounded aircraft, and the program is told    |
| [0023](adr/0023-flight-tracking-cap-set-in-settings.md)                 | The flight tracking cap is set in Settings, up to $200                   |
| [0024](adr/0024-ask-ai-sends-questions-to-an-outside-provider.md)       | Ask AI sends questions to an outside provider, under a cap               |
| [0025](adr/0025-read-only-mcp-server-with-personal-access-tokens.md)    | A read-only AI tool endpoint, opened with personal access tokens         |

There is no ADR-0010.
