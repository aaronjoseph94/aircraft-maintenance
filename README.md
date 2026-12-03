# Aircraft maintenance records

> **New here?** Start with the [handbook](docs/handbook/README.md): what the app is and how it works. To learn the screens, read the [user guide](docs/wiki/Home.md).

**Aircraft operations and maintenance records for FAA-regulated operators.**

The app keeps the maintenance and status records a 14 CFR Part 91 operator must hold for its aircraft, and runs the daily work that produces them: flight logging, discrepancies, inspections, work orders, parts and airworthiness directives. Everything is scoped by **Flight Program** with permission groups, and pilots can log flights and report discrepancies with no signal.

<p align="center">
  <img src="docs/previews/desktop.png" alt="The Overview on a desktop: the grouped sidebar, the fleet counts and three fictional demo aircraft with their status, hours and next inspection due" width="880">
</p>

| At a glance       |                                                                                                       |
| ----------------- | ----------------------------------------------------------------------------------------------------- |
| **What it is**    | An installable web app (PWA) built with React, Vite, TanStack Router and Zustand, on a Convex backend |
| **Who uses it**   | Pilots, mechanics and inspectors, program administrators, aircraft owners and board members           |
| **Where it runs** | Website on Cloudflare, backend on Convex, releases through GitHub Actions                             |
| **Try it**        | `npm ci`, then `npm run dev`, then choose **Explore the local demo**                                  |

> [!IMPORTANT]
> The app generates logbook entry wording and is the system of record for **status records**. It is not the signed maintenance record ([ADR-0004](docs/adr/0004-logbook-generator-and-status-record-system.md)).

## Who it is for and how it is installed

- **Any FAA-regulated operator.** The app is built for FAA records only.
- **One organisation per install.** An install holds one organisation; its Flight Programs are internal divisions. Installs never share a deployment or data.
- **The customer's own accounts.** Each customer's install runs on the customer's own Convex Cloud, Cloudflare, Resend and R2 accounts, set up with a guided setup (planned). The vendor's own installs (staging and the demo) run on the vendor's accounts, with fictional data only.
- **The vendor deploys releases.** The customer's administrator runs the install; the vendor supplies and deploys releases.
- **Proprietary.** Customers receive the running app, not the source.

## Flight plan

| Leg               | Section                                                                   | Go here to                                              |
| ----------------- | ------------------------------------------------------------------------- | ------------------------------------------------------- |
| Walk-around       | [What it does](#what-it-does)                                             | See every feature, by who uses it                       |
| Under the cowling | [How it is built](#how-it-is-built)                                       | Understand the stack and the system map                 |
| Preflight         | [Start the app](#start-the-app)                                           | Run the demo in two commands                            |
| Taxi              | [Connect Convex and create accounts](#connect-convex-and-create-accounts) | Add a real backend, sign-in and the first administrator |
| Off the grid      | [Offline and installation](#offline-and-installation)                     | Install it on a phone and learn what works offline      |
| Run-up            | [Verification](#verification)                                             | Run the checks before a change ships                    |
| Departure         | [Deployment](#deployment)                                                 | Deploy a release to each install and back it up         |
| En route          | [Operations](#operations)                                                 | Find the runbook for the job at hand                    |
| Charts            | [Documentation map](#documentation-map)                                   | Find any feature page, decision or review               |
| Stowage           | [Repository layout](#repository-layout)                                   | Find where the code lives                               |
| Crew rules        | [Working on the code](#working-on-the-code)                               | Follow the engineering standards                        |
| Ground equipment  | [Dev container and Docker](#dev-container-and-docker)                     | Develop inside a container                              |

## What it does

_The walk-around: every part looked at in turn, grouped by who uses it._

<p align="center">
  <img src="docs/previews/mobile.png" alt="The Overview on a phone, with the fleet counts and the bottom tab bar around the Log flight button" width="260">
  &nbsp;&nbsp;&nbsp;
  <img src="docs/previews/flight-entry.png" alt="The Log a flight form on a phone" width="260">
</p>

### Pilots

- **Log a flight** on a phone, online or offline. The form shows the starting Hobbs and tach for the pilot to verify, and pending entries sync by themselves ([offline entries](docs/offline.md)).
- **Report a discrepancy** from the same place, also offline. The **Discrepancies** screen has its own place under Fly: counts of open, grounding, deferred and resolved-this-month reports, search with Open and All filters, and one **Record resolution** button per report, with a link to the work order that covers it.
- **See whether the aircraft may fly**: aircraft status, a dispatch gate and MEL deferrals (terms in the [glossary](GLOSSARY.md)).
- **Checklists and flight plans**: imported ForeFlight checklists and ICAO flight plan PDFs read in the browser ([checklists](docs/checklists.md), [flight plans](docs/flight-plans.md), [flight log options](docs/flight-log-options.md)).
- **Photograph the paper logbook line** for a flight ([logbook page photos](docs/logbook-photos.md)).
- **Open manuals offline** with **Keep on this device** ([reference library](docs/reference-library.md)).

### Mechanics and inspectors

- **Inspections** by hours, calendar, cycles or landings, built from templates ([inspection templates](docs/inspection-templates.md), [landing schedules](docs/landing-schedules.md), [maintenance workflows](docs/maintenance-workflows.md)).
- **Work orders, task templates and job cards** with signoffs, and generated logbook entry wording ([work orders](docs/work-orders.md), [task cards](docs/task-cards.md), [logbook entries](docs/logbook-entries.md)).
- **Component life tracking** with templates and printed tags ([component templates](docs/component-templates.md), [tracked components in inventory](docs/component-inventory.md)).
- **Airworthiness directives** with FAA DRS monitoring ([airworthiness directives](docs/airworthiness.md)).
- **Inventory** with QR labels, shelf life and core returns ([tags and labels](docs/inventory-printing.md), [attachments](docs/inventory-attachments.md)).
- **Parts and purchasing**: parts and repair requests, purchase orders, vendors and Aircraft Spruce ordering ([requests](docs/parts-and-repair-requests.md), [parts availability](docs/maintenance-parts.md), [purchase orders](docs/purchase-orders.md), [vendors](docs/vendors.md), [Aircraft Spruce](docs/aircraft-spruce.md)).
- **Certificates**: pilot and mechanic certificates with license copies ([user certifications](docs/user-certifications.md)).
- **CSV imports** for maintenance records and task files ([maintenance CSV import](docs/maintenance-csv-import.md), [task file import](docs/task-csv-import.md)).
- **Engine trends and cost tracking.**

### Program administrators

- **Set up an aircraft**: a wizard that loads an aircraft's history from CSV templates after a dry run ([aircraft setup](docs/aircraft-setup.md)).
- **Flight Programs, permission groups and users** ([Flight Program access](docs/flight-program-access.md), [aircraft and programs](docs/aircraft-programs.md)).
- **Alerts** under the bell, a daily email digest, urgent alerts by email and on devices, and expiring dates such as insurance or a service key ([alerts](docs/alerts.md)).
- **Forecasting and planning** of what falls due across the fleet.
- **Conflict review** for flights that collide or run longer than 24 hours, and a review step when two people change the same record: **Keep mine** applies only the fields you changed on top of the other person's save ([offline entries and colliding changes](docs/offline.md)).
- **Change history**: an append-only change log with a weekly summary ([change history](docs/change-history.md)).
- **Paper check**: a monthly list to tick against the paper logbooks ([paper check](docs/reconciliation.md)).
- **Records package**: the complete record set for one aircraft as one ZIP file ([records package](docs/records-export.md)).
- **Organization**: the organization the install serves, its name, address, website and certificate number, shown on About these records ([organization](docs/organization.md)).
- **Records time zone**: the calendar the server's alerts, work order numbers and renewal dates are judged on, changed by system administrators with a reason and kept as an audited history ([records time zone](docs/records-time-zone.md)).
- **Addresses**: saved shipping addresses and address lookup ([saved addresses](docs/saved-addresses.md), [addresses](docs/address-verification.md)).

### Owners and board members

- **Owner portal**: a reduced, read-only view of the aircraft an owner group names ([Flight Program access](docs/flight-program-access.md)).
- **Board view**: a read-only fleet summary with a PDF to take to the meeting ([board view](docs/board-view.md)).
- A member who holds both an owner group and a board group sees those two views side by side, never the full workspace.

### The look

- **One design across the app**: white pages and cards, the Outfit font, one cobalt accent (#2563EB), and status colours kept for status only (green for airworthy, amber for due soon, red for grounded or overdue), always with a word and an icon.
- **Navigation**: a white sidebar on desktops grouped under Fly, Maintain and Manage, an icon rail on tablets, and a bottom tab bar with **Log flight** and a **More** sheet on phones. Lists restack on phones instead of scrolling sideways.
- **Charts** for fleet readiness and hours flown, inspections, the flight log, work orders, stock levels, costs and more, each with a text alternative.
- **A stock Cessna picture** on every aircraft card until an aircraft photo is uploaded, and icons from Phosphor. Motion is subtle and stops when the device asks for reduced motion.

<details>
<summary><strong>Details worth knowing before you enter data</strong></summary>

- There is no legacy operational data to import. Create aircraft with verified opening Hobbs and tach readings, total-time adjustments, cycles and landings, then create users and permission groups.
- The flight form shows read-only **Starting Hobbs** and **Starting tach** for pilot verification, with separate ending-reading inputs. Starting readings stay paired with the aircraft version when the form opens. Historical flights display their recorded starting readings, not today's counters. The flight log includes all four start and end values. Offline starting readings use the cached record; conflicts still require review.
- Aircraft total time uses the selected Hobbs or tach meter plus **Total time adjustment**.
- Number and money fields refuse a decimal comma ("2342,5" or "45,50") with a message beside the field, so a slip cannot be saved as a value ten or a hundred times too large.
- Flight Programs have an editable directory with name, address, email, contact name and website.
- While paper logbooks run beside the app, the monthly [paper check](docs/reconciliation.md) lists each aircraft's flights and completed work orders to tick against the paper.

</details>

The vocabulary is in [GLOSSARY.md](GLOSSARY.md).

## How it is built

_Under the cowling: what is in there and how the parts connect._

```mermaid
flowchart TB
  People["Pilots, mechanics,<br/>administrators<br/>phones, tablets, desktops"]
  subgraph CF["Cloudflare"]
    App["Web app<br/>installable, with an offline copy"]
  end
  subgraph CX["Convex"]
    Fns["Functions and<br/>permission checks"]
    DB[("Records and<br/>change log")]
    Files[("Manuals and<br/>attachments")]
    Jobs["Scheduled jobs<br/>FAA AD check, alert digest"]
  end
  Ext["Outside services<br/>FAA DRS, Geoapify,<br/>Aircraft Spruce,<br/>Resend email, Web Push"]
  subgraph GH["GitHub Actions"]
    CI["CI"] -->|green push on main| Staging["Deploy staging"]
    Staging -->|staging install| Deploy["Deploy an install<br/>by hand for other installs"]
    Nightly["Nightly backup<br/>by hand"]
  end
  R2[("Cloudflare R2<br/>backups")]

  People --> App
  App -->|live sync| Fns
  Jobs --> Fns
  Fns --> DB
  Fns --> Files
  Fns --> Ext
  Deploy -.->|publishes the site| App
  Deploy -.->|deploys functions| Fns
  DB -.->|export| Nightly
  Nightly --> R2
```

| Part         | Built with                                                                                                                                                                                   |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| App          | React, Vite, TanStack Router and Zustand; charts by Recharts (MIT), loaded only when a chart is shown; icons by Phosphor (MIT); a PWA with a service worker and an offline copy in IndexedDB |
| Shared rules | TypeScript domain modules and zod schemas in `src/domain`, used by both the browser and the server                                                                                           |
| Backend      | Convex: database, file storage, functions, scheduled jobs and Convex Auth                                                                                                                    |
| Hosting      | Cloudflare Workers Static Assets, configured from the template `wrangler.jsonc`, with security headers in `public/_headers`                                                                  |
| Checks       | TypeScript, oxlint, Vitest and Playwright                                                                                                                                                    |
| Pipeline     | GitHub Actions: CI, Deploy an install, Deploy staging, Nightly backup and First-time setup                                                                                                   |

The browser talks only to the website, Convex and the vendor's Sentry, which receives [scrubbed error reports](docs/error-reports.md). Every other outside service is called from Convex.

For the full system map, the layers and the rules between them, read [CONTEXT.md](CONTEXT.md). The standing decisions are in [`docs/adr/`](docs/adr/).

## Start the app

_Preflight: from a fresh checkout to a running demo._

Requires Node.js 22.12+ and npm.

```sh
npm ci
npm run dev
```

Open <http://localhost:5173>. Choose **Explore the local demo** to use fictional aircraft with persistent browser storage. The demo is explicitly labeled and isolated from live Convex data. You can also run `npm run dev:demo`. Demo accounts do not authenticate real users.

| Command               | What it does                                           |
| --------------------- | ------------------------------------------------------ |
| `npm run dev`         | The app on port 5173, with the demo available          |
| `npm run dev:demo`    | The app straight into demo mode                        |
| `npm run dev:backend` | A Convex development backend, local or cloud           |
| `npm run dev:local`   | An account-free local Convex backend                   |
| `npm run setup:auth`  | Sign-in keys and `SITE_URL` on the selected deployment |
| `npm run setup:code`  | A setup code for the first administrator               |
| `npm run build`       | Typecheck and production build                         |
| `npm run preview`     | Serve the production build, settings from `.env.local` |

A build names its release in `index.html` (`<meta name="release">`): `RELEASE_ID`, else `GITHUB_SHA` (the commit, in CI), else `development`. A release id is 1 to 64 letters, digits, `.`, `_` or `-`, starts with a letter or digit and is not `latest`; any other stops the build. Source maps go to `dist-sourcemaps/`, never into `dist/`.

The checking commands are listed under [Verification](#verification).

## Connect Convex and create accounts

_Taxi: a real backend, sign-in and the first administrator._

**1. Start a backend.** In a separate terminal:

```sh
npm run dev:backend
```

Choose a local or cloud development project. For an account-free local backend, run `npm run dev:local`. Convex writes `.env.local` with `VITE_CONVEX_URL`; restart Vite if necessary. Keep the backend terminal running. The `dev:local` command pins the backend version compatible with this Debian Bookworm container; newer backend binaries may require newer system libraries. If your container filesystem does not report file-change events, restart this command after backend edits to push the current functions.

**2. Configure authentication, then create the first administrator.**

```sh
npm run setup:auth
npm run setup:code -- --open
```

Then open <http://localhost:5173/setup> and claim the install with the code it printed.

- `setup:auth` generates signing keys on the selected deployment without printing them and preserves an existing pair; a `JWT_PRIVATE_KEY` without its `JWKS`, or the reverse, is replaced with a new pair, since half a pair cannot keep anyone signed in. It sets `SITE_URL` to the `SITE_URL` environment variable when you give one; without it, an address already on the deployment is kept, and a deployment that has none gets `http://localhost:5173`. It prints which of these it did.
- It also creates `CREDENTIALS_ENCRYPTION_KEY` (32 random bytes, base64) if the deployment has none. That key encrypts saved Aircraft Spruce, FAA and Geoapify credentials with AES-GCM; saving those credentials fails until it is set. To set it by hand: `openssl rand -base64 32 | npx convex env set CREDENTIALS_ENCRYPTION_KEY`. Never change or delete it in place on a deployment with saved credentials, or administrators must re-enter them; to rotate it, follow [the credential key runbook](docs/runbooks/credentials-key.md). Plain-text values are refused.
- `setup:code -- --open` makes a one-time setup code in this terminal and opens setup with its fingerprint for 7 days, on a local or development deployment only. On `/setup` you enter the code, your name and email, and a password (15–128 characters, not a common password); you become the first system administrator, and setup closes for good. It is refused once the deployment has any account. On a customer's install the customer makes the code and the deploy step opens setup from its fingerprint: see [Install setup](docs/install-setup.md).

**3. Set up access in the app.** System administrators create Flight Programs, permission groups, and users. Assign each user to program-specific groups to grant access. Select the active Flight Program at the top of the sidebar (under **All sections** on a phone); aircraft and locations inherit it automatically. See [Flight Program access](docs/flight-program-access.md) for setup, roles, transfers, and offline isolation.

### Settings that live on the deployment

Some settings are set on the Convex deployment, not in the app's **Settings** page.

| Setting                                                  | What it turns on                                                                                                                  | More                                                                             |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `SITE_URL`                                               | The links in alert emails                                                                                                         | Set by `npm run setup:auth`                                                      |
| `CREDENTIALS_ENCRYPTION_KEY`                             | Encryption of saved Aircraft Spruce, FAA and Geoapify credentials                                                                 | [Credential key runbook](docs/runbooks/credentials-key.md)                       |
| `RESEND_API_KEY`, `RESEND_FROM`                          | Alert email only until a key is saved in Settings → System → Email sending; ignored after that, and removed next release          | [Alerts](docs/alerts.md)                                                         |
| `RECORDS_TIME_ZONE`                                      | Read only until the records time zone is saved in Settings → Organization (an IANA name). Default `America/New_York` (US Eastern) | [Monitoring runbook](docs/runbooks/monitoring.md#alerts-by-email-and-on-devices) |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Urgent alerts on devices (Web Push)                                                                                               | [Monitoring runbook](docs/runbooks/monitoring.md#alerts-by-email-and-on-devices) |

In the app, **Settings → System** shows which of these features are on (Deployment status) and holds the FAA and Geoapify keys, the deployment's expiring dates, the off-site backup status and a partial CSV extract (not a backup); **Settings → Flight Program** holds each program's details, labor rate, expiring dates, Aircraft Spruce account and partial CSV extract.

### Alerts by email and on devices

- Maintenance alerts appear under the bell in the header for everyone, including demo mode, with no set-up.
- **Email** (a daily digest at about 08:00 in the records time zone, and urgent alerts at once) needs the install's own [Resend](https://resend.com) API key and an address at a domain verified in Resend. A system administrator enters both in **Settings → System → Email sending**; a test email to that administrator must go through before they are saved, and the key is stored sealed under `CREDENTIALS_ENCRYPTION_KEY`. Emails come from the organization's name at that address. Until email is set up there, the deployment's `RESEND_API_KEY` and `RESEND_FROM` variables still work, for this release only. Without either, email is skipped and in-app alerts keep working. The emails link back to `SITE_URL`.
- **Alerts on devices** (Web Push) need the three `VAPID_*` variables; until then Settings → Alerts says they are not turned on.
- Who gets which alert, the switches under Settings → Alerts and the cap of 60 urgent emails a day are in [alerts](docs/alerts.md); the operator's steps are in the [monitoring runbook](docs/runbooks/monitoring.md#alerts-by-email-and-on-devices).
- System administrators whose alert email is on also get an "Off-site backups" warning, at the top of their digest or on its own, when a daily backup run is missed or none has been recorded: at the first digest at least 2 hours after the run was due, which [alerts](docs/alerts.md#how-alerts-reach-people) lists per records time zone ([backup runbook](docs/runbooks/backup-restore.md#who-is-told-when-it-fails)); Settings → System shows the newest copy.

### Accounts and sign-in

- System administrators can reset passwords; a reset also ends the user's sessions and clears a sign-in lockout (10 failed attempts per hour). Disabling a user ends their sessions.
- Public password signup and password-reset registration paths are disabled server-side.
- Passwords that administrators set need 15–128 characters and must not be common; existing shorter passwords keep working until their next reset.
- Everyone signs in with email and password; Google and Microsoft sign-in were removed before launch ([ADR-0015](docs/adr/0015-remove-google-and-microsoft-sign-in.md)).

### Local test administrator

The local smoke test creates a development-only administrator if needed and saves its credentials to ignored `.env.local-admin.json`. If that file exists in this workspace, use that account for the existing local database instead of claiming setup again; setup closes after the first claim. Test aircraft are clearly named `TEST-*`. Create a separate Convex project for operational use.

## Offline and installation

_Off the grid: what works with no signal, and how to put the app on a phone._

```sh
npm run build
npm run preview
```

Open the preview URL (`http://localhost:4180`, not the browser tests' 4173) online, sign in, and allow the app to cache before testing offline. The service worker is enabled in production builds, not the Vite development server. On iOS use Safari → Share → **Add to Home Screen**; on Android/desktop use the browser's install action. Production requires HTTPS. Native app-store packages are outside this PWA delivery.

The preview reads the install's settings (`/config.json`) from `.env.local`, as `npm run dev` does: the backend `VITE_CONVEX_URL` names, with the demo offered, or only the demo when `VITE_DEMO_MODE=true`. Settings that are not valid show **This install needs attention.** in the app, and the reason in the preview's terminal.

| With no connection you can                                              | You need a connection for                   |
| ----------------------------------------------------------------------- | ------------------------------------------- |
| Add flights and discrepancies                                           | Access changes, corrections and resolutions |
| Take a photo of the paper logbook line for a flight that has not synced | Switching Flight Program                    |
| Open reference manuals kept on the device                               | Everything else                             |

- The first time the app opens on a device it needs a connection: it fetches the install's settings from `/config.json` and stores them before it starts. Later starts use the stored copy at once, offline too. With no connection and no stored copy the app shows **Time to connect.** with **Try again**; settings that are not valid show **This install needs attention.** ([troubleshooting](docs/wiki/Troubleshooting.md#the-app-will-not-open)). On iOS, an app added to the Home Screen keeps its storage apart from Safari, so its first launch needs a connection too.
- The copy on the device is the workspace: six months of flights, three months of closed maintenance, every open item, and the records that stay complete (aircraft, inspections, ADs, components, checklists and inventory), which is what logging a flight needs. Closed parts requests, closed purchase orders and older flight plans page in like other history: older records load with **Load older** and need a connection ([history paging](docs/history-paging.md#the-window)).
- A photo taken for a flight that has not synced waits on the device and uploads after it ([logbook page photos](docs/logbook-photos.md)).
- Reference manuals a user keeps on the device (**Keep on this device** in the Reference library) also open offline; see [reference library](docs/reference-library.md#keep-on-this-device).
- Pending entries appear in **Sync center** and sync automatically when connected. Conflicting flights go to administrator review without changing aircraft totals.
- Signing out deletes everything the app keeps on the device for that user. Entries and photos that have not synced are counted first and deleted only when the user confirms ([signing out](docs/offline.md#signing-out-and-shared-devices)). Phones and tablets used for the app must have a screen lock.
- Access expires seven days after login; pending entries remain saved. Sign in with the original account to sync them. A device clock up to five minutes behind the server still opens; one further behind is asked to set its date and time automatically.
- What happens to a refused entry, a held flight, or a record two people changed at once is in [offline entries and colliding changes](docs/offline.md).
- When a new version of the app has downloaded, a notice says **A new version is ready. Save any open form first.** **Reload now** switches to it and reloads the page; a form not yet saved is lost, so save it first.

## Verification

_Run-up: the checks before every departure._

```sh
npm run check
npx playwright install chromium
npm run test:e2e
```

| Command                   | What it checks                                                          |
| ------------------------- | ----------------------------------------------------------------------- |
| `npm run check`           | Typecheck, lint, unit and server tests, and the production build        |
| `npm run check:standards` | File headers and the no-suppression rule, on files changed since `main` |
| `npm run test:e2e`        | A production build with a release, then the browser tests against it    |
| `npm run test:local`      | Real sign-in and database behavior against a local Convex backend       |
| `npm run test:backup`     | The backup job, without credentials                                     |
| `npm run format:check`    | Formatting of application-owned files                                   |

- **Browser tests** run against the production build, overlaid as an install (`scripts/install-overlay.mjs` with `tests/fixtures/install-e2e-settings.json`, into `.install/e2e`) and served with its pinned security headers (`scripts/serve-dist.mjs`); any Content-Security-Policy violation fails the run. `npm run test:e2e` builds first, with the release `browser-tests`: `tests/e2e/error-reporting.spec.ts` needs a build with a release. `npx playwright test` runs them on the build already in `dist/`, as CI does with the build it checks and keeps; build it with `RELEASE_ID=browser-tests npm run build`. They cover offline reload/sync, conflict review, expiry, mobile navigation, administration, read-only starting meter verification, inspection completion, component service, and inventory movements. `tests/e2e/responsive.spec.ts` visits every page at phone and tablet sizes in both themes and fails on any sideways page scroll. The optional live-browser test runs when `.env.local-admin.json` exists and a local Convex backend is running. The suite always offers the demo. From `.env.local`, when it exists, it takes only a local backend (`serve-dist.mjs --install-from-env .env.local`). It ignores a cloud backend there, says so and runs as CI does, and it refuses a demo-only or invalid file. Without the file, as in CI, the install has no backend (`tests/fixtures/install-e2e.json`).
- **Local backend test.** With `npm run dev:local` running, `npm run test:local` tests actual authentication and database behavior. It refuses non-local URLs. It provisions development-only records and tests login, aircraft creation, idempotent sync, discrepancy resolution, review, and blocked public writes.
- **Manuals.** Reference manuals are not stored in the repository; upload them to the app's Reference library. The manual-upload browser test uses a small sample PDF, or a full-size manual when a local copy named `sample-manual.pdf` sits in the repository root (it is git-ignored).
- **Browser libraries.** The Dev Container includes Chromium runtime libraries after a rebuild. On a Linux host, install Playwright system dependencies with `npx playwright install-deps chromium` using administrator privileges.
- iOS Add to Home Screen still needs verification on a physical device.

## Deployment

_Departure: how a change reaches the hangar._

Every install runs the same release build and reads its own settings at load time ([ADR-0016](docs/adr/0016-one-release-for-every-install-and-a-staging-install.md)). An install's website runs on Cloudflare (Workers Static Assets, configured from the template `wrangler.jsonc`, with the security headers in `public/_headers`) and its backend on Convex.

| Step             | What happens                                                                                                                                                                                                                                                                                                                                                                                  |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A push to `main` | **CI** runs the checks, the backup job's tests and the browser tests, with a dependency audit and a secret scan alongside. It builds once and keeps that build for 90 days: the site as `release-site` and its hidden source maps as `release-sourcemaps`                                                                                                                                     |
| A deploy         | **Deploy an install** deploys the newest commit on `main` to one install, named by its GitHub environment. It downloads CI's release build of that commit and checks it, writes the install's files from its settings, deploys the Convex functions (if the install has a backend), uploads the source maps to the vendor's Sentry, publishes the site to Cloudflare and checks the live site |
| A backup by hand | **Nightly backup** copies production off-site to Cloudflare R2, encrypted with `age` when a backup key is set ([ADR-0014](docs/adr/0014-backups-encrypted-only-with-a-key.md)), plus an optional readable Excel workbook in Dropbox                                                                                                                                                           |

- **Deploy an install** runs by hand from `main`, or from a workflow that calls it with the CI run to deploy. Run by hand, it needs a green CI run for the commit (or its emergency option), and for a customer install a ticked box confirming a backup. **Deploy staging** calls it for the `staging` install after every green CI push to `main`, once the repository variable `STAGING_ENABLED` is `true`; until then it runs nothing. **Nightly backup** runs only by hand.
- **An install's GitHub environment** holds its settings: the variable `INSTALL_SETTINGS` (JSON, checked against `installSettingsSchema` in `src/domain/installConfig.ts`) and the secrets `CONVEX_DEPLOY_KEY`, `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. The vendor's security contact and Sentry DSN come from the repository variables `VENDOR_SECURITY_CONTACT` and `VENDOR_SENTRY_DSN`, never from the settings.
- **Check settings before you deploy them.** This prints the install's addresses, or the reason the deploy would refuse the settings:

  ```sh
  node scripts/install-overlay.mjs --check --kind customer \
    --vendor-contact mailto:security@vendor.example.test \
    --settings-file tests/fixtures/install-settings/customer.json
  ```

  Use `--kind vendor` for the vendor's own installs (`staging`, `demo`), and `--settings-file -` to read the settings from standard input.

- A new, empty Convex deployment needs no terminal: run the manual **First-time setup** workflow once, before its first deploy.
- Rolling back a bad release is in the incident runbook's [Bad deploy](docs/runbooks/incident-response.md#bad-deploy).
- Only **Deploy an install** publishes a site: keep Cloudflare's own Git build disconnected; a build refuses to run there.
- Before deploying a customer install by hand, take a Convex backup (dashboard > Backups).
- Backups are encrypted with `age` when a backup key is set ([ADR-0014](docs/adr/0014-backups-encrypted-only-with-a-key.md)). Running the backup by hand, checking it and restoring are in the [backup runbook](docs/runbooks/backup-restore.md); `npm run test:backup` tests it without credentials.
- The settings that are set on the deployment are listed under [Settings that live on the deployment](#settings-that-live-on-the-deployment).
- Never upload `.env.*`, local backend state, or test credentials. No production deployment is performed by the setup scripts.

### One-off steps for deployments with older data

**A fresh deployment skips the first two.** Each repairs data written by earlier versions and stays documented for any deployment that holds such data. Both are safe to rerun, batch themselves and do nothing once complete.

| Run once                                      | After deploying the version that                              | Until it runs                                                                                                                                                                            |
| --------------------------------------------- | ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npx convex run memberships:backfill`         | adds the `memberships` table                                  | Flight Program member lists (pilot pickers, group-deletion reviews) show only accounts changed after the deploy. Permissions are unaffected: they still come from each user's group list |
| `npx convex run attachments:backfillAircraft` | stores the aircraft on job-card evidence and work-order files | Those older files still show: the workspace snapshot reads them through a slower fallback on every load                                                                                  |

**The history migrations apply to production too.** After a release that adds derived columns or lookup keys, and after restoring any backup, run these in order, each until it reports 0:

1. `migrations:backfillHistoryColumns`, the derived columns and lookup keys;
2. `migrations:rebuildRecordNumbers`, the work order and job card number rows;
3. `migrations:rebuildCostLedger`, the cost ledger the board and the cost report total from.

Then `migrations:reconcileCostLedger` must answer `differing: 0`. After a restore or an import, also run `flightTotals:reconcile`, which compares every aircraft's totals and flights' starting readings with a replay of its flights. If it lists any aircraft, change nothing (a counter change would make the aircraft's later replays refuse), keep its output and escalate to the vendor; a non-empty result blocks going live until the vendor has looked at it. None of these changes a record or writes a change-log row. Why each exists is in [history paging](docs/history-paging.md#before-deploying-s7).

### Data from the original app

This product was built from an app made for a single operator. It cannot load anything that app stored, and there is no migration:

- **Devices.** The workspace, the offline outbox and sign-in sessions are kept under new browser storage names. A device that ran the original app starts empty here, and entries still waiting in its outbox are not sent.
- **Databases and backups.** The original app's retired flight-operation values are no longer valid, so this build cannot be deployed over its Convex deployment or restore its backups. The backup job also names its R2 objects and Dropbox files differently, and its Dropbox clean-up removes only files with the new names.

No customer is affected: there are no installs yet.

## Operations

_En route: keeping it flying._

### Known limits

The workspace loads a retention window of history, and older records page in ([history paging](docs/history-paging.md), ADR-0013). Closed parts requests, purchase orders and flight plans page in too; ADs' compliance history and component movements still load whole, and Convex caps each request at 16 MiB read. At the size test's volume (six aircraft, 300 flights, 30 parts requests and 20 purchase orders a year each) an administrator's workspace reads 7.3 MiB at one year and 8.8 MiB at twenty, growing about 0.1 MiB a year, and every save stays under 3.5 MiB ([measured](docs/history-paging.md#measured-at-20-fleet-years-s8-h5-release)). One known exception: a Weekly summary of a month or longer can say it was cut short. Accepting a held flight from long ago, which once passed Convex's one-second limit at 20 years, now replays only a window of its aircraft's flights. If the load fails, the app shows a page saying so instead of a blank screen.

### Runbooks

| When you need to                                   | Open                                                                   |
| -------------------------------------------------- | ---------------------------------------------------------------------- |
| Set up or change an install, staging included      | [Installs](docs/runbooks/installs.md)                                  |
| Back up, check a backup or restore                 | [Backup and restore](docs/runbooks/backup-restore.md)                  |
| Keep the readable Excel copy of the records        | [Dropbox records copy](docs/runbooks/dropbox-records-copy.md)          |
| Switch on error reporting, uptime checks or alerts | [Monitoring](docs/runbooks/monitoring.md)                              |
| See what error reports hold, or delete them        | [Error reports](docs/error-reports.md)                                 |
| Respond to an incident                             | [Incident response](docs/runbooks/incident-response.md)                |
| Get in when every administrator is locked out      | [Break-glass administrator access](docs/runbooks/break-glass-admin.md) |
| Reach the production database                      | [Production database access](docs/runbooks/database-access.md)         |
| Rotate the credential encryption key               | [Credential encryption key](docs/runbooks/credentials-key.md)          |
| Check or stop the file sweep                       | [Unreferenced file sweep](docs/runbooks/file-sweep.md)                 |

## Documentation map

_The chart table: where everything is written down._

| Looking for                            | Start at                                                                                        |
| -------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Where to start, and how to run the app | The [handbook](docs/handbook/README.md): what the app is and how it works                       |
| How to use a screen                    | The [user guide](docs/wiki/Home.md), by role and by screen                                      |
| What a word means                      | [GLOSSARY.md](GLOSSARY.md)                                                                      |
| How a feature behaves                  | [`docs/`](docs/), one page per feature; the tour in [What it does](#what-it-does) links to each |
| Why something was decided              | [`docs/adr/`](docs/adr/), one record per standing decision                                      |
| How the system fits together           | [CONTEXT.md](CONTEXT.md)                                                                        |
| How to operate production              | [`docs/runbooks/`](docs/runbooks/), listed under [Runbooks](#runbooks)                          |
| Reporting a security problem           | [SECURITY.md](SECURITY.md)                                                                      |
| A sample program to explore            | [Hosted sample aviation program](docs/sample-program.md)                                        |

## Repository layout

_Stowage: where things are kept._

| Path             | Holds                                                                                              |
| ---------------- | -------------------------------------------------------------------------------------------------- |
| `src/components` | Screens and forms                                                                                  |
| `src/domain`     | The business rules: types, schemas and calculations shared by the browser and the server           |
| `src/data`       | The workspace store, the offline outbox, the demo backend, and PDF and export writers              |
| `src/styles`     | Design tokens and per-screen styles                                                                |
| `convex`         | The backend: schema, sign-in, every function, permission checks, the change log and scheduled jobs |
| `scripts`        | Setup scripts, the install overlay, the local test server and smoke test, and the backup job       |
| `tests`          | Browser tests and shared fixtures; unit and server tests sit beside the code they test             |
| `docs`           | The handbook, the user guide, feature pages, decisions and runbooks                                |
| `public`         | Security headers, icons and fonts                                                                  |
| `.github`        | CI, Deploy an install, Deploy staging, Nightly backup, First-time setup and dependency updates     |

## Working on the code

_Crew rules: how changes are made here._

- **Read [CONTEXT.md](CONTEXT.md) first.** It maps the system and names the rules between the layers.
- **Follow [CONSTRAINTS.md](CONSTRAINTS.md).** Every code file starts with a header stating its responsibility, layer and dependencies; every export is documented; no lint or type-check suppressions. CI checks the enforced rules on every changed file.
- **These are safety-critical records.** Prefer appending corrections over editing history, and never weaken an authorization or audit path to make a change smaller.
- **Use the words in [GLOSSARY.md](GLOSSARY.md)** in code, screens and docs.
- **Refactoring work** is queued in [REFACTOR_ROADMAP.md](REFACTOR_ROADMAP.md).
- **Before you call a change done**, run the checks under [Verification](#verification).
- **Found a vulnerability?** Follow [SECURITY.md](SECURITY.md).

## Dev container and Docker

_Ground equipment: a ready-made workshop._

Compose publishes Vite port 5173 and local Convex ports 3210/3211 on the host loopback interface. Cloud Convex development also works.

<details>
<summary><strong>Develop in a dev container</strong></summary>

Prerequisites: Docker Desktop (or Docker Engine with Compose) running on your computer, and an editor that supports the [Dev Container specification](https://containers.dev/), such as VS Code with the **Dev Containers** extension.

1. Open this repository in your editor.
2. Open the Command Palette (`Cmd+Shift+P` on macOS, `Ctrl+Shift+P` on Linux/Windows).
3. Run **Dev Containers: Reopen in Container**.

The editor builds the image and opens `/workspace` inside the container. Its terminals run as the non-root `node` user with Node.js 22, npm, Git, and native build tools. The configuration follows the [Dev Container specification](https://containers.dev/implementors/json_reference/).

After pulling a changed configuration into an existing environment, run **Dev Containers: Rebuild Container** to apply it.

</details>

<details>
<summary><strong>Start with Docker Compose</strong></summary>

From the repository root:

```sh
docker compose up -d --build
```

In your editor, run **Dev Containers: Attach to Running Container**, select this project's `app` container, and open `/workspace`.

To apply this repository's extension configuration, use **Dev Containers: Reopen in Container** from the repository folder. Attaching directly to a running container can use separate editor configuration.

For a terminal without an editor:

```sh
docker compose exec app bash
```

The repository is bind-mounted at `/workspace`: edits made on your computer or inside the container are reflected in both places. Linux dependencies live in a separate `node_modules` Docker volume, and npm's download cache has its own volume. Install dependencies inside the container so native packages match Linux.

</details>

<details>
<summary><strong>Run the application in the container</strong></summary>

Use a terminal inside the container:

```sh
npm install
npm run dev -- --host 0.0.0.0 --port 5173 --strictPort
```

Use `npm ci` instead of `npm install` when installing from an existing lockfile. Open <http://localhost:5173> on your computer. Port 5173 is published only on your computer's loopback interface. Configure the application's Convex environment variables in `.env.local` as needed; environment files are ignored by Git.

</details>

<details>
<summary><strong>Stop or rebuild</strong></summary>

```sh
docker compose down
docker compose up -d --build
```

Stopping with `down` preserves the dependency and npm cache volumes. After changing the Dockerfile while using a dev container, run **Dev Containers: Rebuild Container**.

</details>
