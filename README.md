# Aircraft maintenance records

An installable web app that keeps the maintenance and status records an FAA-regulated operator must hold under 14 CFR Part 91, and runs the daily work that produces them: flights, discrepancies, inspections, work orders, parts and airworthiness directives. It is for the pilots, mechanics and inspectors, program administrators, aircraft owners and board members of one organization. Pilots can log flights and report problems with no signal, and because the records are safety-critical, the change log is append-only and every correction keeps the original with a reason.

<p align="center">
  <img src="docs/images/overview.png" alt="The Overview on a desktop: the sidebar grouped under Fly and Maintain, and three demo aircraft cards, each with its status, OK to fly line, meter readings and the next inspection due" width="880">
</p>

> [!IMPORTANT]
> The app generates logbook entry wording and is the system of record for the six **status records** of 14 CFR 91.417(a)(2). The signed logbook, not the app, is the maintenance record ([ADR-0004](docs/adr/0004-logbook-generator-and-status-record-system.md)).

## Contents

- [Feature tour](#feature-tour)
- [How it is built](#how-it-is-built)
- [Quick start](#quick-start)
- [Setting up a customer install](#setting-up-a-customer-install)
- [Documentation map](#documentation-map)
- [Licence and support](#licence-and-support)

## Feature tour

Every picture shows the built-in demo: fictional aircraft and people, kept only in your browser. Every feature, by who uses it, is in [features by role](docs/features-by-role.md).

### Know which aircraft may fly

Each aircraft has one computed **aircraft status** (airworthy, due soon or grounded) with the reasons behind it, and an **OK to fly** line that reads "Not OK to fly" exactly when the dispatch gate would refuse a flight.

<img src="docs/images/aircraft-status.png" alt="The aircraft dialog for demo aircraft N206DF: Due soon, OK to fly with the reason 100-hour inspection due soon, its Hobbs, tach and landings, inspection schedules and status notes, with buttons to export the status sheet or the records package" width="720">

### Log flights and report problems on a phone, even offline

Flights and problem reports wait on the device in the **outbox** and sync by themselves when the connection returns ([offline entries](docs/offline.md)).

<p>
  <img src="docs/images/phone-log-flight.png" alt="The Log a flight form on a phone, with the read-only starting Hobbs and tach, an ending Hobbs of 2342.6 and a computed flight time of 1.4 hours" width="260">
  &nbsp;&nbsp;
  <img src="docs/images/phone-report-problem.png" alt="The Report a problem form on a phone for N206DF, describing a crack in the left wingtip fairing, with Aircraft not airworthy until resolved ticked" width="260">
</p>

### Run maintenance through work orders

A **work order** (`WO-YYYY-NNNN`) records the aircraft's readings when it opens, collects the requested work and its job cards, and records inspection compliance at **close-out** ([work orders](docs/work-orders.md)).

<img src="docs/images/work-order.png" alt="Work order WO-2026-0001 for N206DF: supervisor, priority and status, the requested 100-hour inspection, and the aircraft readings captured when the order opened" width="720">

### Generate logbook entry wording

A completed work order produces unsigned 14 CFR 43.9 or 43.11 wording, as text or a PDF, for signature in the logbook. Open orders show a live sample ([logbook entries](docs/logbook-entries.md)).

<img src="docs/images/logbook-entry.png" alt="The sample log book entry on a work order: aircraft identity and times, the work order number, Task 1 100-hour inspection performed IAW Standard Practice found in AC43.13, and blank certificate and signature lines" width="720">

### See what needs attention

**Alerts** list inspections, ADs and component limits coming due or overdue, under the bell and on the Alerts page. Once an install sets them up, a daily email digest and urgent alerts by email and on devices follow ([alerts](docs/alerts.md)).

<img src="docs/wiki/images/alerts.png" alt="The Alerts page, What needs attention, with two Coming due alerts: the annual inspection on N182DF and the 100-hour inspection on N206DF with 8.8 hours remaining" width="720">

### Give the board a read-only summary

The **board view** shows fleet status, what falls due in the next 30 days and spend against budget, with a PDF to take to the meeting ([board view](docs/board-view.md)).

<img src="docs/wiki/images/board-view.png" alt="The board view's Fleet summary: tiles for airworthy, due soon, setup incomplete, grounded and overdue items, then each aircraft with its status and spend this quarter and year" width="720">

## How it is built

A React progressive web app talks to a Convex backend. Each install has its own Cloudflare site, Convex deployment, email account and backup storage. The modules, the offline model and the security principles are in [architecture](docs/architecture.md); the full system map is in [CONTEXT.md](CONTEXT.md).

```mermaid
flowchart LR
  subgraph Device["Phone, tablet or desktop"]
    App["PWA (src/)<br/>Zustand workspace store"]
    Store[("IndexedDB<br/>workspace copy + outbox")]
    SW["Service worker<br/>app shell offline"]
    Demo["Demo backend<br/>fictional data in the browser"]
  end
  Worker["Cloudflare Worker<br/>static site, /config.json"]
  subgraph Convex["Convex deployment (convex/)"]
    Fns["Functions, permission checks,<br/>change log, scheduled jobs"]
    DB[("Records and files")]
  end
  Resend["Resend<br/>alert email"]
  R2[("Cloudflare R2<br/>off-site backups")]

  App --- Store
  App --- SW
  App -. demo mode .-> Demo
  App -->|HTTPS| Worker
  App -->|WebSocket| Fns
  Fns --> DB
  Fns --> Resend
  DB -. backup job .-> R2
```

| Part         | Built with                                                                                         |
| ------------ | -------------------------------------------------------------------------------------------------- |
| App          | React 19, Vite, TanStack Router and Zustand; Recharts charts, Phosphor icons and a service worker  |
| Shared rules | TypeScript domain modules and zod schemas in `src/domain`, used by both the browser and Convex     |
| Backend      | Convex: database, file storage, functions, scheduled jobs and Convex Auth (password sign-in)       |
| Hosting      | Cloudflare Workers Static Assets, from the template `wrangler.jsonc`; headers in `public/_headers` |
| Checks       | TypeScript, oxlint, Vitest, convex-test and Playwright                                             |
| Pipeline     | GitHub Actions: CI, Deploy an install, Deploy staging, Nightly backup and First-time setup         |

## Quick start

Requires Node.js 22.12 or later and npm.

**Try the demo.**

```sh
npm ci
npm run dev
```

Open <http://localhost:5173> and choose **Explore the local demo**, or start straight in the demo with `npm run dev:demo`. The demo is labelled, uses fictional aircraft, keeps its data in your browser and is isolated from live data.

**Connect a backend and create the first administrator.** In a second terminal:

```sh
npm run dev:backend          # or npm run dev:local for an account-free local backend
npm run setup:auth           # sign-in keys, SITE_URL and the credential encryption key
npm run setup:code -- --open # a one-time setup code, local or development deployments only
```

Then open <http://localhost:5173/setup> and claim the install with the code it printed. You become the first system administrator, and setup closes for good. What each command does, every other script, and how to work in a dev container are in [developing the app](docs/development.md).

**Run the checks** before you call a change done:

```sh
npm run check                   # typecheck, lint, unit and server tests, production build
npx playwright install chromium
npm run test:e2e                # browser tests against the production build
```

The other checks (`npm run check:standards`, `npm run test:local`, `npm run test:backup`, `npm run format:check`) are under [verification](docs/development.md#verification). Code changes follow [CONSTRAINTS.md](CONSTRAINTS.md).

### Settings that live on the deployment

Some settings are set on the Convex deployment, not in the app's **Settings** page.

| Setting                                                  | What it turns on                                                                                                                  | More                                                                             |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `SITE_URL`                                               | The links in alert emails                                                                                                         | Set by `npm run setup:auth`                                                      |
| `CREDENTIALS_ENCRYPTION_KEY`                             | Encryption of the saved Resend key and saved Aircraft Spruce, FAA and Geoapify credentials                                        | [Credential key runbook](docs/runbooks/credentials-key.md)                       |
| `RESEND_API_KEY`, `RESEND_FROM`                          | Alert email only until a key is saved in Settings → System → Email sending; ignored after that, and removed next release          | [Alerts](docs/alerts.md)                                                         |
| `RECORDS_TIME_ZONE`                                      | Read only until the records time zone is saved in Settings → Organization (an IANA name). Default `America/New_York` (US Eastern) | [Monitoring runbook](docs/runbooks/monitoring.md#alerts-by-email-and-on-devices) |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Urgent alerts on devices (Web Push)                                                                                               | [Monitoring runbook](docs/runbooks/monitoring.md#alerts-by-email-and-on-devices) |

In the app, **Settings → System** shows which of these features are on (Deployment status) and holds the FAA and Geoapify keys, the deployment's expiring dates, the off-site backup status and a partial CSV extract (not a backup); **Settings → Flight Program** holds each program's details, labor rate, expiring dates, Aircraft Spruce account and partial CSV extract. **Settings → AI** holds the Ask AI settings and the **Allow MCP connections** switch for system administrators, and each person's AI tool connections.

## Setting up a customer install

The product is sold as **one install per customer**. An install holds one organization; its **Flight Programs** are divisions of that organization, and installs never share a deployment or data.

- **The customer owns the accounts**: Convex Cloud, Cloudflare, Resend and, for off-site backups, R2. A guided, automated account setup is planned; today the customer follows the [install guide](docs/guide/install-guide.md).
- **The vendor deploys releases.** The customer sends only what a deploy needs, never the Resend key, the setup code or a password. The vendor runs **First-time setup** and the first deploy.
- **The customer claims the install** with a one-time setup code only they have seen, then works through **Getting started** in the app.

[Install setup](docs/getting-started/install-setup.md) shows the whole flow on one page; [the first administrator](docs/install-setup.md) holds the setup code's rules. Deploys, one-off data steps and the runbooks are in [deployment](docs/deployment.md).

## Documentation map

| You want to                            | Start at                                                                      |
| -------------------------------------- | ----------------------------------------------------------------------------- |
| Find any page, grouped by who reads it | [docs/README.md](docs/README.md)                                              |
| Set up a new install's first day       | [Getting started: administrators](docs/getting-started/admin.md)              |
| Learn the daily work as a mechanic     | [Getting started: mechanics and inspectors](docs/getting-started/mechanic.md) |
| Learn a screen step by step            | The [user guide](docs/wiki/Home.md), by role and by screen                    |
| Understand the app without the code    | The [handbook](docs/handbook/README.md)                                       |
| Know what a word means                 | [GLOSSARY.md](GLOSSARY.md)                                                    |
| See how the system fits together       | [Architecture](docs/architecture.md) and [CONTEXT.md](CONTEXT.md)             |
| Know why something was decided         | [`docs/adr/`](docs/adr/), one record per standing decision                    |
| Operate production                     | [Deployment](docs/deployment.md) and the [runbooks](docs/runbooks/)           |
| Retake the screenshots                 | [docs/images/README.md](docs/images/README.md)                                |

## Licence and support

- **Proprietary.** The package is private, and customers receive the running app, not the source.
- **Support.** People using an install ask their organization's administrators; questions about the software go to the vendor, who supplies and deploys every release.
- **Security problems.** Follow [SECURITY.md](SECURITY.md); do not report them in a public issue.
