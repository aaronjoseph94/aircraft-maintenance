# System context

Read this first. It maps the system, names the layers and the rules between them, and points to where things live. It links to the detailed sources rather than repeating them: vocabulary in [GLOSSARY.md](GLOSSARY.md), decisions in [docs/adr/](docs/adr/), engineering rules in [CONSTRAINTS.md](CONSTRAINTS.md), feature behaviour in `docs/*.md`.

## 1. What the system is

The app is a progressive web app that keeps the maintenance and status records an FAA-regulated operator must hold for its aircraft under 14 CFR Part 91, and runs the daily work that produces them: flight logging, discrepancies and deferrals, the dispatch gate, inspections, component life, airworthiness directives, work orders and job cards, inventory and purchasing. The browser app (React 19, Vite, TanStack Router, Zustand) is served as static files from Cloudflare and talks over a WebSocket to Convex, which holds authentication, all server functions, the database, file storage and scheduled jobs. Data is partitioned by **Flight Program** and filtered by permission group on the server. Pilots can log flights and problem reports offline; everything else needs a connection. The app is the system of record for the six 14 CFR 91.417(a)(2) status records, but it is not the signed maintenance record: it generates unsigned logbook entries for signature ([ADR-0004](docs/adr/0004-logbook-generator-and-status-record-system.md)). A labelled demo mode runs the same app against fictional data in the browser.

**Install model.** Each customer has one isolated install: its own Convex deployment, Cloudflare site, Resend and R2 accounts, owned by the customer. The vendor deploys releases to each install, and only one provider set is supported. An install holds one organisation, whose Flight Programs are internal divisions. The vendor's own installs (staging and the demo) run on the vendor's accounts, with fictional data only.

## 2. System map

```mermaid
flowchart LR
  subgraph Devices["Phones, tablets, desktops"]
    PWA["Installed PWA (src/)<br/>service worker<br/>IndexedDB: snapshot + outbox<br/>Cache Storage: kept manuals"]
  end
  subgraph CF["Cloudflare Workers Static Assets"]
    Static["the install's copy of dist/<br/>pinned _headers: CSP, HSTS"]
  end
  subgraph Convex["Convex deployment (convex/)"]
    Auth["Convex Auth<br/>password"]
    Fns["queries, mutations, actions"]
    DB[("database<br/>schema.ts")]
    Files[("file storage<br/>manuals, attachments, Form 337s")]
    Crons["crons.ts<br/>records-day tick hourly :02, once a records date<br/>in the records time zone: FAA AD check 05:00,<br/>alert digest 08:00, urgent alert check 10 min later<br/>cost ledger reconcile 09:37 UTC<br/>upload cleanup hourly :15<br/>unreferenced file sweep hourly :45<br/>sign-in records cleanup Sundays 07:20 UTC"]
  end
  subgraph Ext["Outside services (Convex actions only)"]
    FAA["FAA DRS API"]
    Geo["Geoapify"]
    Spruce["Aircraft Spruce"]
    Resend["Resend email"]
    Push["Web Push services"]
  end
  subgraph GH["GitHub Actions (.github/workflows)"]
    CI["ci.yml: standards, check,<br/>backup tests, e2e"]
    Staging["staging.yml: staging install,<br/>after green CI on main"]
    Deploy["deploy-install.yml: one install,<br/>CI's build of the newest main;<br/>by hand for every other install"]
    Nightly["backup.yml: by hand"]
  end
  R2[("Cloudflare R2<br/>off-site exports")]
  Dropbox[("Dropbox<br/>readable Excel workbook")]

  PWA -->|HTTPS app shell| Static
  PWA -->|WebSocket| Fns
  PWA -->|sign-in| Auth
  Fns --> DB
  Fns --> Files
  Crons --> Fns
  Fns --> FAA
  Fns --> Geo
  Fns --> Spruce
  Fns --> Resend
  Fns --> Push
  CI -->|green push on main| Staging
  Staging --> Deploy
  Deploy -->|convex deploy| Convex
  Deploy -->|wrangler deploy| Static
  Nightly -->|convex export| Convex
  Nightly --> R2
  Nightly --> Dropbox
```

The browser calls no outside service except the vendor's Sentry, which receives scrubbed error reports ([error reports](docs/error-reports.md)). An install's CSP `connect-src` allows only the site, `blob:`, the install's own Convex hosts (with any `additionalConvexDeployments`) and, when the deploy names a DSN, the Sentry ingest host. `public/_headers` holds `*.convex.cloud`/`*.convex.site` placeholders; each deploy pins them in the install's copy (`scripts/install-overlay.mjs`) and refuses to publish a wildcard. Backups: [ADR-0008](docs/adr/0008-daily-backups-off-site-90-days-monthly-forever.md), [ADR-0011](docs/adr/0011-readable-records-copy-in-dropbox.md), [backup runbook](docs/runbooks/backup-restore.md).

## 3. Code layers and directory ownership

Layer names match the file-header labels in [CONSTRAINTS.md §2](CONSTRAINTS.md). Most files predate the header rule; bring each one up to it when you touch it.

| Directory                     | Layer      | Owns                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Must not                                                                                                                                                                                                                                    |
| ----------------------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/main.tsx`, `src/App.tsx` | UI (entry) | Start from the install config, with its set-up screens ("Time to connect.", "This install needs attention."), and following the config while open; demo or live root, Convex client and auth provider, sign-in screen, the screens before sign-in (`/setup`, and `/privacy` and `/terms` from the public `legalTexts.published`), 7-day access gate, service-worker registration (`main.tsx`); shell and lazy route table, where `/privacy` and `/terms` open for every view (`App.tsx`)                                                                                                                                                                                                      | Hold business rules                                                                                                                                                                                                                         |
| `src/components`              | UI         | Screens and forms. Read `useWorkspace().snapshot`; write through `backend.<method>()` or `enqueue()`; derive visibility from domain (`can`, `programPermission`, `isPilotView`)                                                                                                                                                                                                                                                                                                                                                 | Import `convex/` (except `ConvexError` in `ui.tsx`, §5) or `src/data/local.ts`; re-implement a rule that exists in `src/domain`; write the snapshot                                                                                         |
| `src/styles`                  | UI         | Tokens, shared design, per-screen CSS (`screens/`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Encode behaviour                                                                                                                                                                                                                            |
| `src/domain`                  | Domain     | Types and zod schemas for stored payloads (`model.ts` plus one module per feature); appliers `(snapshot, command) => …` that mutate a working snapshot (some also push their own audit entries; for the rest the Convex mutation's `audit` hook composes the rows); rules (status, dispatch gate, due dates, close-out, flight submission); permissions (`can`, `scopedSnapshot`)                                                                                                                                               | Import React, Zustand, Convex, `src/data` or `src/components`; touch browser storage; do network I/O (see §5 for current exceptions)                                                                                                        |
| `src/data`                    | Data       | Workspace store and outbox (`store.ts`); `Backend` interface and Convex adapter (`backend.ts`); demo adapter (`demoBackend.ts`) and seed (`demo.ts`); IndexedDB (`local.ts`); kept manuals (`deviceManuals.ts`); PDFs and reports (`*Pdf.ts`, `adReport.ts`, `aircraftStatusReport.ts`); file importers (`adImport.ts`, `fmd.ts`); install config start, refresh and adoption (`installConfig.ts`); work left by an earlier server (`strandedWork.ts`); error reporting and its scrubber (`errorReporting.ts`, `errorScrub.ts`) | Render UI or import `src/components`; decide a permission the server does not also decide                                                                                                                                                   |
| `convex`                      | Server     | Schema, auth, every public function, permission checks (`access.ts`, `programContext.ts`), the command transaction (`runCommand.ts`), the audit writer, crons, HTTP routes (Convex Auth's, file links and the public branding in `http.ts`), integrations, credential encryption (`secrets.ts`)                                                                                                                                                                                                                                 | Import `src/data` or `src/components` outside tests; return a secret; insert into `audit` except through `writeAudit`                                                                                                                       |
| `worker`                      | Config     | The install's Cloudflare Worker, for requests no built file matches: `/config.json` and the manifest from the install's variables and the public branding it reads from the install's Convex (`worker/brandingSource.ts`: a 1.5 s limit, a 60 s fresh copy and a last good copy of at most 7 days at the edge, best effort, then the variables), the icons from the bundled defaults, a 404 for a missing bundle, else the app shell. The config is shaped in `worker/installConfig.ts` and `src/domain/installConfig.ts`; `worker/paths.ts` names the Worker's paths                                                                                                                                                                         | Hold app logic or secrets; shape the config in a route                                                                                                                                                                                      |
| `convex/_generated`           | Generated  | Convex codegen (`api`, `dataModel`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Be edited by hand                                                                                                                                                                                                                           |
| `scripts`                     | Script     | Setup (`configure-auth.mjs`, `setup-code.mjs`), local smoke test, `serve-dist.mjs`, the install overlay (`install-overlay.mjs`: each install's pinned CSP, security files and wrangler config), icons; backup job and records workbook (`scripts/backup/`)                                                                                                                                                                                                                                                                      | Print secrets; import `src/data` except test fixtures                                                                                                                                                                                       |
| `tests`, `*.test.ts`          | Test       | Playwright specs (`tests/e2e`) and fixtures; vitest and convex-test suites beside the code they test                                                                                                                                                                                                                                                                                                                                                                                                                            | Ship in the build                                                                                                                                                                                                                           |
| `.github`                     | Tooling    | CI, which keeps each push's release build; Deploy an install, by hand or from a caller, which deploys that build to one install; Deploy staging, which calls it for the staging install after each green push to `main` once `STAGING_ENABLED` is `true`; First-time setup, by hand, on an install's environment; Nightly backup, by hand; Dependabot                                                                                                                                                                           | Deploy from `ci.yml` (it holds no secrets; `deploy-install.yml` deploys); deploy a commit that is not the newest on `main`; hold a secret outside an install's environment or `backups`, except the repository's `VENDOR_SENTRY_AUTH_TOKEN` |
| `.claude`                     | Tooling    | Standards hooks and settings (only the repository owner edits them); vendored skills (`npx skills update` only)                                                                                                                                                                                                                                                                                                                                                                                                                 | Be edited by agents                                                                                                                                                                                                                         |
| `docs`                        | Docs       | Feature behaviour, ADRs, runbooks, research                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Contradict an accepted ADR without a new one                                                                                                                                                                                                |

Also at the root: `public/` (headers, icons, fonts), `wrangler.jsonc` (the template of each install's Cloudflare site).

## 4. Data flow

**Read path.** Two reactive queries feed the whole UI: the snapshot, and the install profile beside it.

```mermaid
sequenceDiagram
  participant Q as operations.snapshot (convex)
  participant P as installProfile.get (convex)
  participant WS as useWorkspace (src/data/store.ts)
  participant IDB as IndexedDB (src/data/local.ts)
  participant UI as screens
  Q->>Q: activeIdentity, context() and program-scoped loaders (programContext.ts), history and purchasing by the window's indexes (historyWindow.ts, windowedPurchasing.ts)
  Q->>Q: workspaceWindow() (src/domain/retention.ts): scopedSnapshot() strips what the caller may not see, history narrowed to the window
  Q-->>WS: Snapshot via useQueries (src/main.tsx, where a failure shows WorkspaceUnavailable) → receive()
  P-->>WS: InstallProfile via useQueries (src/main.tsx, where a failure changes nothing) → receiveProfile()
  WS->>IDB: saveSnapshot(namespace), the profile inside the snapshot
  WS-->>UI: snapshot
```

- `Snapshot` (`src/domain/model.ts`) holds the active Flight Program only, and of its history only the retention window (ADR-0013): open items, closed maintenance changed in the last three months, six months of flights, the five latest completed work orders per aircraft, and since H5's revision open parts requests and purchase orders, plans still to fly or departed in the six months, purchasing changed in the three months, the requests kept work counts and the orders allocating kept requests, and recurring request lists (`src/domain/purchasingWindow.ts`); inspections, ADs, management records, checklists and templates stay complete. Cached copies, that window, open offline for seven days from sign-in (`OFFLINE_WINDOW`, `offlineValid`).
- The install profile (`installProfile.get`, [ADR-0017](docs/adr/0017-install-wide-settings-as-append-only-versions.md)) is not in the snapshot the server sends. The store keeps the newest one the server sent as `Snapshot.installProfile`, in the snapshot's IndexedDB record, so it opens offline with the snapshot for the same seven days and is removed with it at sign-out or the session's end. Each later snapshot takes it along; the device's own copy serves only until the server answers, and never replaces a profile the server sent. Screens read a setting through its reader (`flightTypesOf`), which falls back to the default when the copy lacks the field, as one cached by an older release does.
- Paged or large data loads on demand through `Backend` queries: History (`auditPage`), older flights, problem reports, work orders, parts requests (with their purchases), purchase orders and flight plans (`historyPage`), one older work order (`workOrderHistory`) and records named by uuid, requests and orders among them (`historyRecords`), from `convex/history.ts`, read through `src/data/historyPages.ts` and `historyLoads.ts` ([history paging](docs/history-paging.md)); engine trends, attachment lists, certification files.
- No stored file reaches the device by address: the snapshot and listings name files, and screens ask `Backend.fileLinks` (`convex/fileLinks.ts`) for links that expire after five minutes, while the file is on screen (`src/components/FileLink.tsx`; [file links](docs/file-links.md)).
- Demo: `demoBackend` keeps the full fictional snapshot under `<namespace>:all` in IndexedDB and hands the workspace `workspaceWindow()` of it (`demoWorkspaceView`), as the server would; its history reads run the same domain functions over the full copy.

**Write path.** Screens call one `Backend` method; the server runs one transaction.

```mermaid
sequenceDiagram
  participant UI as screen
  participant B as convexBackend (src/data/backend.ts)
  participant M as convex/<feature>.ts mutation
  participant RC as runCommand (convex/runCommand.ts)
  participant D as domain applier (src/domain)
  participant T as tables + audit
  UI->>B: backend.workOrder(command)
  B->>M: { payload: JSON, programUuid }
  M->>RC: parse, load, apply, persist, audit
  RC->>RC: checkContext (program, read, not owner view), parse, request-id replay check (commandRequests)
  RC->>T: load or hydrate(needs), record-level authorized()
  RC->>D: apply(working, command)
  RC->>T: persist changed documents
  RC->>T: writeAudit() for each change-log row
  RC->>T: record the request id (commands that carry one)
  T-->>UI: snapshot query re-runs
```

- A Convex mutation is one transaction: any throw writes nothing. Expected domain rejections become `ConvexError` (the `expose` option) so users see the message in production.
- 24 mutations use `runCommand`. Administration, upload and a few others check access themselves and write the change log through `audit()`, or `writeAudit()` directly. The list, and what ADR-0003 still asks for (request ids on every command, uniform stale-version rejection), is in the architecture report's "Done since this report".
- Demo: `demoBackend.modify()` clones the full snapshot, runs the same applier, saves it, and calls `receive(demoWorkspaceView(s))`. Demo writes need `online`.

**Offline outbox** (`src/data/store.ts`, `src/domain/flightSubmission.ts`, `convex/operations.ts` `submit`):

- Only two `Operation` kinds exist: `flight` and `discrepancy` (`operationSchema`). All other writes need a connection.
- `enqueue()` checks the access lease, author, `can()`, `validateFlight`, the checklist link, the dispatch gate and the flight plan, stamps `programUuid`, and stores the entry in the IndexedDB outbox.
- `flush()` sends entries when online, connected and within the lease, only for the signed-in author and the active program. Each goes through `backend.submit` → `operations.submit` → `runCommand` → `submitOperation`, the one sequence shared with the demo.
- A later flight on an aircraft that has the user's own earlier flights in the outbox is queued with the version those flights will leave (`aircraftAfterPendingFlights`), so the legs are accepted in order; if an earlier one is held or refused, the later ones are held.
- The server is idempotent on the entry's uuid. A flight that conflicts with the aircraft (changed version, backdated, before a counter change, lower readings) is stored as a **held flight** (`status: "review"`, `flight.held`), and totals stay unchanged until an administrator reviews it.
- A `ConvexError` (or `[CONVEX …]` message) is permanent: the entry stays in the Sync center with its error. Any other failure is retried on the next flush.
- Sign-out deletes what the device keeps for the user signing out (`signOutLocal`, `clearUserData`): the snapshot, the outbox entries and queued photos they wrote, favorites, read-alert lists, every form draft and kept manual. When their entries or photos have not synced, `useConfirmedSignOut` (`src/components/SignOutConfirm.tsx`) says how many and deletes them only on **Delete and sign out**. Other authors' entries, the theme and other device settings stay. A session that ends without sign-out (`receive(null)`) clears the snapshot and kept manuals but keeps the outbox, since nobody confirmed deleting it ([signing out](docs/offline.md#signing-out-and-shared-devices)).
- Logbook page photos (`src/data/logbookPhotos.ts`, `attachLogbookPhoto` in `store.ts`) are the one other write that waits on the device: a photo of a flight still in the outbox is kept as a blob in its own IndexedDB database and uploaded by `flush()` once the flight is in the snapshot ([logbook page photos](docs/logbook-photos.md)).

## 5. Module boundary rules

Allowed import directions (anything else is a violation):

```text
src/main.tsx, src/App.tsx, src/components ──► src/data ──► src/domain
src/components ───────────────────────────────────────────► src/domain
convex ──► src/domain            scripts/backup ──► src/domain, convex/collections.ts (the codec)
src/main.tsx, src/data/backend.ts ──► convex/_generated (api; dataModel types), convex/react
src/main.tsx ──► @convex-dev/auth/react (sign-in, before the workspace exists)
src/data ──► convex/values (ConvexError only; src/data/errors.ts holds the one message helper, which ui.tsx re-exports)
tests, *.test.ts and test fixtures (scripts/backup/exportFixture.ts) may also import src/data/demo.ts (demoSnapshot)
```

No linter enforces these yet (`.oxlintrc.json` has no import rules). Check with:

```sh
rg -n "from ['\"](\.\./(data|components)|\.\./\.\./convex|react|zustand|convex/|@convex-dev)" src/domain -g '!*.test.ts'  # expect nothing
rg -n "from ['\"]\.\./components" src/data                                              # expect nothing
rg -n "from ['\"]\.\./src/(data|components)" convex -g '!*.test.ts'                     # expect nothing
rg -n "convex/|@convex-dev" src/components                                               # see exceptions below
```

Invariants:

1. **Business rules live once, in `src/domain`.** Both adapters and the server call the same functions; components shape forms into commands and display results.
2. **The server enforces every permission.** Every public query, mutation and action reaches `checkContext`, `authorized`, `admin`, `currentUser` or `activeIdentity` (directly, through `runCommand`, or through a file-local helper such as `access()` or `authorize()`); actions first call an internal function that checks. Apart from the Convex Auth library's sign-in endpoints and the setup code's two functions and `legalTexts.published` below, the only public function without a check is `pushSubscriptions.publicKey`, which returns the deployment's VAPID public key (public by design: every browser that subscribes receives it; it also tells a caller whether push is configured, nothing more). The HTTP route `/files/v1/<token>` (`convex/fileTokens.ts` `serve`, registered in `convex/http.ts`) takes no session either: its signed, five-minute token is the credential, issued only by `fileLinks.links` after the snapshot's own listing rule ([file links](docs/file-links.md)). The HTTP route `GET /public/v1/branding` (`convex/publicHttp.ts`, registered in `convex/http.ts`) is public by design and takes no session: it answers every caller the same allow-list, the organization's name and short name, the accent id and image versions, and never the address, contact person, website, certificate number or anything about a saver or the caller ([ADR-0020](docs/adr/0020-install-identity.md)) The install's Worker reads it server to server, checks it again against the same strict schema, and passes only the name, the accent id, the icons version and the logo version on to `/config.json` (invariant 5). `GET /public/v1/branding/logo/<version>` and `GET /public/v1/branding/icons/<version>/<file>` (the same module) are public by design too: they serve a logo or icon a system administrator uploaded (`branding.upload`, checked by its bytes before it is stored) by its exact version, always with the type the upload checked, `nosniff`, `default-src 'none'` and at most five minutes of caching, or 404. `setupCode.status` and `setupCode.claim` take no session: the one-time setup code is the credential, checked with the account's creation in one transaction ([ADR-0018](docs/adr/0018-first-administrator-by-one-time-setup-code.md)). `legalTexts.published` takes no session either: people read the install's privacy notice and terms of use before they can sign in, so it returns only a published text, its version and date, never who published it; publishing and the version list are for system administrators. Client checks (`can()` in `enqueue`, hidden navigation) are convenience only. `checkContext` also rejects a stale `programUuid` and every call from an owner or board view. Of the install's and the program's records, those views read only their snapshot, the files an owner's portal lists (`fileLinks.links`) and the install profile (`installProfile.get`), which takes no program and gives every role the same install-wide answer. Their other calls concern only their own account (`operations.signedInUser`, `programs.select`, their license records, logbook and alert settings, `pushSubscriptions.held`) or the deployment's public facts (`pushSubscriptions.publicKey`, `alerts.emailEnabled`).
3. **The change log is append-only.** `writeAudit` (`convex/access.ts`) is the only insert into `audit`, and no code patches or deletes a row. A transfer adds `transferredAudit` links instead of re-tagging rows. Corrections append a new entry with a reason. Protection beyond the code: [ADR-0005](docs/adr/0005-audit-log-protection-by-access-and-backups.md).
4. **The demo adapter goes through the same domain rules.** `demoBackend` calls the same appliers and `submitOperation`; a rejected demo outbox entry is rethrown as `ConvexError` so the Sync center treats it like a server rejection.
5. **No secrets reach the browser.** The bundle reads no per-install value at build time: from Vite's env it reads only `BASE_URL`, and `scripts/bundleEnv.test.ts` fails on any other read. The release id (`__RELEASE_ID__`) is compiled in too, the same for every install. Each install's values come from `/config.json` at load time, which carries only `schemaVersion`, `convexUrl`, `demo`, `environment`, `appName`, `iconsVersion`, `installId`, the vendor's public Sentry DSN (`sentryDsn`), and the public branding's `accent` and `logoVersion` (with `appName` and `iconsVersion` taken from it when set, invariant 2); `installConfigSchema` (`src/domain/installConfig.ts`) strips any other field. Integration keys live in Convex environment variables or in rows sealed with AES-GCM (`convex/secrets.ts`, `CREDENTIALS_ENCRYPTION_KEY`), are decrypted only inside server actions, and status queries say whether a key is configured, never what it is. The key that signs file links is derived from the credential key on the server (`fileLinkKey`) and never leaves it.
6. **Every program-scoped call carries the active `programUuid`**, and the server's row loaders (`convex/programContext.ts`) read by that program or its aircraft.
7. **Derived columns are copies, never records.** Every write of a work order, job card, archived job card, cost record, parts request, purchase order or flight plan goes through `encode` (`convex/collections.ts`), and every write of a flight's start time adds `flightColumns`, so the history window's indexes see every record ([ADR-0013](docs/adr/0013-history-retention-window.md)). Reads decode the columns away, and `migrations:backfillHistoryColumns` fills older rows. File rows copy their owner the same way (`convex/fileColumns.ts`): job-card evidence its card's work order, set on upload and moved when the card joins an order, and an inventory file its item's program, set on every insert and moved by `writeChanged` when a transfer changes the item's program, so the snapshot reads files by order and program instead of once per record; the backfill fills and corrects both. The `recordNumbers` and `costLedger` tables are derived too, and never reach the change log: `writeChanged` and the direct inserts keep a work order's or job card's number row in step, saves number from those rows, and `migrations:rebuildRecordNumbers` rebuilds them; cost commands, issues and a job card joining a work order rewrite that order's `costLedger` rows (`convex/costLedger.ts`), which the board and `history.costReport` sum, and `migrations:rebuildCostLedger` rebuilds them. The `purchasingKeys` table holds what each parts request and purchase order is looked up by (request ids, repaired components, allocations, an active recurring list's aircraft; `convex/purchasingKeys.ts`): every write of one syncs its rows, and the backfill fills them. The window finds a request's orders by their `allocation` keys there, without reading every order. Saves load a bounded working set by these columns and tables (`convex/workingSet.ts`), never whole history; the parts-request and purchase-order saves too since H5.

Current violations and exceptions. Record fixes in `REFACTOR_ROADMAP.md`:

- Domain modules that do network I/O: none. The Geoapify request lives in `convex/addressVerification.ts` and the FAA DRS requests in `convex/faaDrs.ts`; `src/domain` keeps only the pure parsing and merging.
- Rules written twice, once per adapter (invariants 1 and 4), and drifted: none known. The FAA monitor command (`runFaaCommand`), program selection (`selectProgram`) and the account checks the demo skipped moved into `src/domain`; flight review and discrepancy resolve were fixed since.
- UI importing Convex directly: none in `src/components` since the Google and Microsoft sign-in screen went (ADR-0015); `main.tsx` is the entry point allowed above. Screens and the outbox share one message helper, `errorText` in `src/data/errors.ts`; `Components.tsx:465` and `Management.tsx:1119` still show `error.message`.
- Form-to-command shaping stays in components, for example the close-out readings in `WorkOrders.tsx`; ADR-0006 moves only those readings into the domain, after launch.
- Minor: `src/data/auditHistory.ts:1` is a React hook in the data layer; `src/data/store.ts:64-68` hard-codes draft-key prefixes owned by `GuidedFlight.tsx:55`, `FlightSession.tsx:49` and `Checklists.tsx:77`.

## 6. Core domain glossary

The 34 terms you meet first. Full definitions and words to avoid: [GLOSSARY.md](GLOSSARY.md). Terms marked "(not in GLOSSARY.md yet)" are defined only here.

| Term                                    | Meaning                                                                                                                                                                      |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Flight Program                          | The organization unit that owns aircraft, locations, stock and memberships; the first access boundary. Not "tenant".                                                         |
| Permission group                        | Named bundle of permissions (`read`, `flight`, `discrepancy`, `resolve`, `maintenance`) over all or selected aircraft of one program. Not "role".                            |
| Aircraft scope (not in GLOSSARY.md yet) | A group's `aircraftIds`; empty means every aircraft in the program, except owner groups, which must name theirs (`groupCoversAircraft`).                                     |
| Flight Program administrator            | Member of a `programAdmin` group: manages the whole program.                                                                                                                 |
| System administrator                    | `isAdmin` account: manages every program, user and group; only one that sees unassigned records.                                                                             |
| Owner portal (owner view)               | Read-only view for an aircraft owner group; `checkContext` refuses its calls, so of the records owners read only the snapshot, their portal's files and the install profile. |
| Snapshot (not in GLOSSARY.md yet)       | The scoped read model (`src/domain/model.ts`) the server sends and the device caches.                                                                                        |
| Command                                 | Validated request to change records in one step; applied by a domain applier, idempotent where it carries a request id.                                                      |
| Pending entry (outbox)                  | Flights and problem reports recorded on the device, waiting to sync (Sync center).                                                                                           |
| Held flight                             | A synced flight that conflicts with the aircraft's counters; `status: "review"` until an administrator accepts or rejects it (conflict review).                              |
| Counter change (not in GLOSSARY.md yet) | An administrator's correction of aircraft counters, recorded as a counter event; flights before it need chronology review.                                                   |
| Aircraft status                         | Computed airworthy, due soon or grounded, with reasons.                                                                                                                      |
| Dispatch gate                           | Check that blocks a flight on a grounded aircraft; a dispatch override records the reason with the flight.                                                                   |
| Discrepancy                             | A reported defect, open until resolved or deferred. Not "squawk".                                                                                                            |
| Deferral                                | Postponing a discrepancy under an MEL item and category, with placard text and a deadline.                                                                                   |
| Inspection                              | Recurring or one-time requirement on an aircraft or component, due by hours, cycles or calendar.                                                                             |
| Component                               | Serialized, life-tracked part, installed at a position or held in inventory.                                                                                                 |
| Component requirement                   | Service or life limit on a component in hours, cycles or calendar time.                                                                                                      |
| Overdue                                 | Limit reached: usage at 0 remaining, calendar from the day after the due date. Grounds the aircraft.                                                                         |
| Airworthiness directive (AD)            | FAA-mandated action tracked per aircraft or component, monitored against FAA DRS.                                                                                            |
| Compliance record                       | Append-only entry that an AD action was done; corrected only by appending.                                                                                                   |
| Work order                              | Numbered container (`WO-YYYY-NNNN`) of requested work on one aircraft, finished by close-out.                                                                                |
| Job card                                | Executable card for findings, work, parts, evidence and signoffs (`TC-YYYY-NNNN`); in a work order, the order's own copy of a job card template. Not "task card".            |
| Job card template                       | A job card kept on an inspection, component requirement or discrepancy as reusable instructions; never worked or signed. Not "task template".                                |
| Signoff                                 | A named person's recorded completion of a required step; internal work tracking, not return to service.                                                                      |
| Close-out                               | Completing a work order: applies component movements, freezes readings, produces the summary.                                                                                |
| Logbook entry                           | Generated, unsigned 43.9/43.11 text or PDF for signature in the aircraft logbook.                                                                                            |
| Correction                              | Audited change to a completed record that keeps the original and a reason.                                                                                                   |
| Audit entry (change log)                | Who changed what and when, with before, after and reason; shown in History.                                                                                                  |
| Status records (91.417)                 | The six permanent records the operator keeps: total time, life-limited parts, time since overhaul, inspection status, AD status, Form 337 copies.                            |
| Form 337 (not in GLOSSARY.md yet)       | FAA major repair and alteration form; copies are kept on the aircraft record and archived, never deleted.                                                                    |
| Kept manual (not in GLOSSARY.md yet)    | A reference manual stored on the device (Cache Storage) to open offline.                                                                                                     |
| Demo mode                               | Labelled in-browser mode with fictional data, isolated from live data.                                                                                                       |
| Off-site copy                           | Backup exports in R2 (90 days; first of each month forever); encrypted with `age` when a backup key is set ([ADR-0014](docs/adr/0014-backups-encrypted-only-with-a-key.md)). |

## 7. Where to look

| Task                                        | Start here                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Add a field to work orders                  | `src/domain/workOrders.ts` (`workOrderSchema`, `workOrderCommandSchema`, `saveWorkOrder`), then `src/components/WorkOrders.tsx`. Records are stored as zod-validated JSON in `payload`, so `convex/schema.ts` changes only for a new index; old payloads must still parse (optional or defaulted field). Check `workOrderCloseout.ts`, `src/data/logbookPdf.ts` and `scripts/backup/recordsWorkbook.ts`. Tests: `src/domain/workOrders.test.ts`, `convex/workOrders.test.ts`, `tests/e2e/work-orders.spec.ts`. |
| Change who can see or do X                  | `src/domain/model.ts` (`can`), `src/domain/programs.ts` (`programPermission`, `scopedSnapshot`), `src/domain/ownerView.ts`, `convex/programContext.ts` (`checkContext`, loaders), `convex/access.ts` (`authorized`, `admin`); navigation in `src/components/AppShell.tsx`. Read [Flight Program access](docs/flight-program-access.md).                                                                                                                                                                        |
| Add a Convex function                       | `convex/<feature>.ts`. Applier-backed write: `runCommand` (pattern: `convex/workOrders.ts` `save`). Other writes: `checkContext` plus `authorized`/`admin` plus `audit()`. Add the method to `Backend`, `convexBackend` and `demoBackend`. Test with convex-test seeded from `demoSnapshot()`.                                                                                                                                                                                                                 |
| Add or change a business rule               | The `src/domain` module for the feature and its `*.test.ts`; never in a component or one adapter.                                                                                                                                                                                                                                                                                                                                                                                                              |
| Change offline behaviour                    | `src/data/store.ts` (`enqueue`, `flush`, `permanentSyncError`), `src/data/local.ts`, `src/domain/model.ts` (`operationSchema`, `OFFLINE_WINDOW`), `src/domain/flightSubmission.ts`, `convex/operations.ts` `submit`, `src/main.tsx` (access gate, service worker), `vite.config.ts` (PWA).                                                                                                                                                                                                                     |
| Change an install setting or `/config.json` | `src/domain/installConfig.ts` (both schemas), `worker/installConfig.ts`, `scripts/installOverlay.ts`, `src/data/installConfig.ts` (start, refresh, adoption), `src/main.tsx` (start-up), `src/components/InstallSettingsNotice.tsx`; [ADR-0016](docs/adr/0016-one-release-for-every-install-and-a-staging-install.md).                                                                                                                                                                                         |
| Change what an error report holds           | `src/data/errorScrub.ts` (what a report keeps), `src/data/errorReporting.ts` (when the SDK loads, limits, tags); keep [error reports](docs/error-reports.md) and its privacy drafts true to them.                                                                                                                                                                                                                                                                                                              |
| Add a scheduled job                         | `convex/crons.ts` pointing at an internal function; chained work with `ctx.scheduler.runAfter` (see `convex/workOrderCopies.ts`, `convex/faa.ts`). Jobs outside Convex: `.github/workflows/`.                                                                                                                                                                                                                                                                                                                  |
| Add a screen                                | Lazy route in `src/App.tsx`, navigation in `src/components/AppShell.tsx`, styles in `src/styles/screens/`.                                                                                                                                                                                                                                                                                                                                                                                                     |
| Add an integration key                      | Seal it with `convex/secrets.ts`, read it in an internal function, use it in an action; see [credential key runbook](docs/runbooks/credentials-key.md).                                                                                                                                                                                                                                                                                                                                                        |
| Change backups or the workbook              | `scripts/backup/nightly.sh`, `scripts/backup/recordsWorkbook.ts`, `.github/workflows/backup.yml`; run `npm run test:backup`.                                                                                                                                                                                                                                                                                                                                                                                   |
| Release or roll back                        | `.github/workflows/deploy-install.yml`, README "Deployment" (also for one-off steps on deployments with older data), [Bad deploy](docs/runbooks/incident-response.md#bad-deploy) in the incident runbook.                                                                                                                                                                                                                                                                                                      |

## 8. Conventions and checks

Engineering rules: [CONSTRAINTS.md](CONSTRAINTS.md) (headers, TSDoc, function size, no suppressions; enforced on changed files by the edit hook and CI). Commits carry no AI attribution ([CLAUDE.md](CLAUDE.md)).

```sh
npm run check            # typecheck, oxlint, vitest (domain, data, convex-test, backup workbook), build
npm run check:standards  # headers and suppressions in files changed since origin/main
npm run test:e2e         # Playwright against the production build; demo adapter only
npm run test:backup      # backup script with fake Convex and R2
npm run test:local       # against `npm run dev:local`: real auth, sync, blocked public writes
```

The browser suite serves the build as an install that offers the demo and names no backend (`tests/fixtures/install-e2e.json`), so it never reaches Convex; server persistence and authorization are covered by the convex-test suites in `convex/*.test.ts`.

Decisions ([docs/adr/](docs/adr/)):

| ADR                                                                          | Decision                                                                                                                     |
| ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| [0001](docs/adr/0001-sso-in-app-not-cloudflare-access.md)                    | Access control stays in the app; Cloudflare Access is not the gate. Superseded in part by 0015.                              |
| [0002](docs/adr/0002-administrator-provisioned-accounts.md)                  | Administrators provision accounts; no public sign-up or self-service reset. Superseded in part by 0018.                      |
| [0003](docs/adr/0003-server-writes-through-one-command-transaction.md)       | Server writes go through one command transaction (`runCommand`).                                                             |
| [0004](docs/adr/0004-logbook-generator-and-status-record-system.md)          | Logbook-entry generator and status-record system, not the signed record.                                                     |
| [0005](docs/adr/0005-audit-log-protection-by-access-and-backups.md)          | Change log protected by limited access and off-site backups, not hash chaining.                                              |
| [0006](docs/adr/0006-architecture-cleanup-priorities-before-launch.md)       | Which architecture cleanups happen before launch.                                                                            |
| [0007](docs/adr/0007-convex-pro-one-project.md)                              | Convex Pro, one project; seats are the install's choice. Superseded in part by 0016: the vendor runs a staging install.      |
| [0008](docs/adr/0008-daily-backups-off-site-90-days-monthly-forever.md)      | Daily off-site backups, 90 days, monthly forever.                                                                            |
| [0009](docs/adr/0009-password-for-everyone-plus-google-and-microsoft.md)     | Everyone keeps a password; Google and Microsoft alongside. Superseded in part by 0015: password rules and sign-in log stand. |
| [0011](docs/adr/0011-readable-records-copy-in-dropbox.md)                    | Readable records copy in Dropbox.                                                                                            |
| [0012](docs/adr/0012-urgent-alerts-by-web-push-and-immediate-email.md)       | Urgent alerts reach people by Web Push and an immediate email; expiring dates are records. Superseded in part by 0016.       |
| [0013](docs/adr/0013-history-retention-window.md)                            | The workspace keeps a retention window of history; older records load page by page.                                          |
| [0014](docs/adr/0014-backups-encrypted-only-with-a-key.md)                   | Off-site backups are encrypted only when a backup key is set.                                                                |
| [0015](docs/adr/0015-remove-google-and-microsoft-sign-in.md)                 | Google and Microsoft sign-in removed; everyone signs in with a password.                                                     |
| [0016](docs/adr/0016-one-release-for-every-install-and-a-staging-install.md) | One release for every install, its settings read at load time; a vendor staging install.                                     |
| [0017](docs/adr/0017-install-wide-settings-as-append-only-versions.md)       | Install-wide settings are append-only versions; every role reads the install profile beside the snapshot.                    |
| [0018](docs/adr/0018-first-administrator-by-one-time-setup-code.md)          | The first administrator is created with a one-time setup code; the vendor holds only its fingerprint.                        |

There is no ADR-0010: numbers are not reused.
