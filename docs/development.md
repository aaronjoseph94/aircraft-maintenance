# Developing the app

> **In short.** How to run the app on your own computer, connect it to a Convex backend, create the first administrator, run every check, and work inside a dev container. The system's layers and rules are in [architecture](architecture.md) and [CONTEXT.md](../CONTEXT.md); releasing to an install is in [deployment](deployment.md).

## Start the app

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

## Testing the installed app offline

The service worker runs in production builds only, not on the Vite development server.

```sh
npm run build
npm run preview
```

Open the preview URL (`http://localhost:4180`, not the browser tests' 4173) online, sign in, and allow the app to cache before testing offline.

The preview reads the install's settings (`/config.json`) from `.env.local`, as `npm run dev` does: the backend `VITE_CONVEX_URL` names, with the demo offered, or only the demo when `VITE_DEMO_MODE=true`. Settings that are not valid show **This install needs attention.** in the app, and the reason in the preview's terminal.

How a pilot installs and uses the app offline is in [offline entries](offline.md#installing-the-app-and-working-offline).

## Connect Convex and create accounts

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
- It also creates `CREDENTIALS_ENCRYPTION_KEY` (32 random bytes, base64) if the deployment has none. That key encrypts saved Aircraft Spruce, FAA and Geoapify credentials with AES-GCM; saving those credentials fails until it is set. To set it by hand: `openssl rand -base64 32 | npx convex env set CREDENTIALS_ENCRYPTION_KEY`. Never change or delete it in place on a deployment with saved credentials, or administrators must re-enter them; to rotate it, follow [the credential key runbook](runbooks/credentials-key.md). Plain-text values are refused.
- `setup:code -- --open` makes a one-time setup code in this terminal and opens setup with its fingerprint for 7 days, on a local or development deployment only. On `/setup` you enter the code, your name and email, and a password (15–128 characters, not a common password); you become the first system administrator, and setup closes for good. It is refused once the deployment has any account. On a customer's install the customer makes the code and the deploy step opens setup from its fingerprint: see [Install setup](install-setup.md).

**3. Set up access in the app.** System administrators create Flight Programs, permission groups, and users. Assign each user to program-specific groups to grant access. Select the active Flight Program in the selector in the account panel (your initials at the right of the top bar; under **All sections** on a phone); aircraft and locations inherit it automatically. See [Flight Program access](flight-program-access.md) for setup, roles, transfers, and offline isolation.

### Settings that live on the deployment

Some settings are set on the Convex deployment rather than in the app's **Settings** page. They are listed in the [README](../README.md#settings-that-live-on-the-deployment).

### Alerts by email and on devices

- Maintenance alerts appear under the bell in the header for everyone, including demo mode, with no set-up.
- **Email** (a daily digest at about 08:00 in the records time zone, and urgent alerts at once) needs the install's own [Resend](https://resend.com) API key and an address at a domain verified in Resend. A system administrator enters both in **Settings → System → Email sending**; a test email to that administrator must go through before they are saved, and the key is stored sealed under `CREDENTIALS_ENCRYPTION_KEY`. Emails come from the organization's name at that address. Until email is set up there, the deployment's `RESEND_API_KEY` and `RESEND_FROM` variables still work, for this release only. Without either, email is skipped and in-app alerts keep working. The emails link back to `SITE_URL`.
- **Alerts on devices** (Web Push) need the three `VAPID_*` variables; until then Settings → Alerts says they are not turned on.
- Who gets which alert, the switches under Settings → Alerts and the cap of 60 urgent emails a day are in [alerts](alerts.md); the operator's steps are in the [monitoring runbook](runbooks/monitoring.md#alerts-by-email-and-on-devices).
- System administrators whose alert email is on also get an "Off-site backups" warning, at the top of their digest or on its own, while the newest off-site backup is more than 26 hours old or none has been recorded ([backup runbook](runbooks/backup-restore.md#who-is-told-when-it-fails)); Settings → System shows the newest copy.

### Accounts and sign-in

- System administrators can reset passwords; a reset also ends the user's sessions and clears a sign-in lockout (10 failed attempts per hour). Disabling a user ends their sessions.
- Public password signup and password-reset registration paths are disabled server-side.
- Passwords that administrators set need 15–128 characters and must not be common; existing shorter passwords keep working until their next reset.
- Everyone signs in with email and password; Google and Microsoft sign-in were removed before launch ([ADR-0015](adr/0015-remove-google-and-microsoft-sign-in.md)).

### Local test administrator

The local smoke test creates a development-only administrator if needed and saves its credentials to ignored `.env.local-admin.json`. If that file exists in this workspace, use that account for the existing local database instead of claiming setup again; setup closes after the first claim. Test aircraft are clearly named `TEST-*`. Create a separate Convex project for operational use.

## Verification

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
| `npm run generate:help`   | Rewrites `src/domain/helpSections.ts` from `docs/wiki`                  |

- **Browser tests** run against the production build, overlaid as an install (`scripts/install-overlay.mjs` with `tests/fixtures/install-e2e-settings.json`, into `.install/e2e`) and served with its pinned security headers (`scripts/serve-dist.mjs`); any Content-Security-Policy violation fails the run. `npm run test:e2e` builds first, with the release `browser-tests`: `tests/e2e/error-reporting.spec.ts` needs a build with a release. `npx playwright test` runs them on the build already in `dist/`, as CI does with the build it checks and keeps; build it with `RELEASE_ID=browser-tests npm run build`. They cover offline reload/sync, conflict review, expiry, mobile navigation, administration, read-only starting meter verification, inspection completion, component service, and inventory movements. `tests/e2e/responsive.spec.ts` visits every page at phone and tablet sizes in both themes and fails on any sideways page scroll. The optional live-browser test runs when `.env.local-admin.json` exists and a local Convex backend is running. The suite always offers the demo. From `.env.local`, when it exists, it takes only a local backend (`serve-dist.mjs --install-from-env .env.local`). It ignores a cloud backend there, says so and runs as CI does, and it refuses a demo-only or invalid file. Without the file, as in CI, the install has no backend (`tests/fixtures/install-e2e.json`).
- **Local backend test.** With `npm run dev:local` running, `npm run test:local` tests actual authentication and database behavior. It refuses non-local URLs. It provisions development-only records and tests login, aircraft creation, idempotent sync, discrepancy resolution, review, and blocked public writes.
- **Manuals.** Reference manuals are not stored in the repository; upload them to the app's Reference library. The manual-upload browser test uses a small sample PDF, or a full-size manual when a local copy named `sample-manual.pdf` sits in the repository root (it is git-ignored).
- **Browser libraries.** The Dev Container includes Chromium runtime libraries after a rebuild. On a Linux host, install Playwright system dependencies with `npx playwright install-deps chromium` using administrator privileges.
- iOS Add to Home Screen still needs verification on a physical device.
- **Guide text for Ask AI.** `src/domain/helpSections.ts` is generated from the wiki pages in `docs/wiki`, which stay the only place the text is written. After editing a wiki page, run `npm run generate:help` and commit the result; `scripts/helpContent.test.ts` fails while the two differ.

## Repository layout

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

- **Read [CONTEXT.md](../CONTEXT.md) first.** It maps the system and names the rules between the layers.
- **Follow [CONSTRAINTS.md](../CONSTRAINTS.md).** Every code file starts with a header stating its responsibility, layer and dependencies; every export is documented; no lint or type-check suppressions. CI checks the enforced rules on every changed file.
- **These are safety-critical records.** Prefer appending corrections over editing history, and never weaken an authorization or audit path to make a change smaller.
- **Use the words in [GLOSSARY.md](../GLOSSARY.md)** in code, screens and docs.
- **Refactoring work** is queued in [REFACTOR_ROADMAP.md](../REFACTOR_ROADMAP.md).
- **Before you call a change done**, run the checks under [Verification](#verification).
- **Found a vulnerability?** Follow [SECURITY.md](../SECURITY.md).

## Dev container and Docker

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
