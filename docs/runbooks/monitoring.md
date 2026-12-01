# Monitoring: errors, uptime, the backup heartbeat, and alerts that reach people

How to switch on error reporting (Sentry), outside monitoring (Better Stack), and the alert email and push channels.

The code is in place and stays dormant until these keys exist: without a Sentry DSN in the install's config the app loads no Sentry code, without `BACKUP_HEARTBEAT_URL` the backup job skips its ping, without the Resend variables no email goes out, and without the VAPID variables no device can be alerted. Browser reporting lives in `src/data/errorReporting.ts`, its scrubber in `src/data/errorScrub.ts`, and the deploy wiring in `.github/workflows/deploy-install.yml`. What a report holds, and the privacy wording drafts: [error reports](../error-reports.md). Why these tools: [error monitoring options](../research/error-monitoring-options.md) (dated research, 2026-11-01).

## Sentry: browser errors

One Sentry project, the vendor's, receives the reports of every install. Customers set up nothing.

1. Create the vendor's Sentry organization and one **React** project. The organization's data region (US or EU) is chosen now and cannot change later; the privacy wording names it. In Project Settings → Security & Privacy, keep **Data Scrubber** on and turn on **Prevent Storing of IP Addresses**. Copy the project's DSN (Project Settings → Client Keys). A DSN is public: it only lets a browser send events. In GitHub → Settings → Secrets and variables → Actions → **Variables**, add it as `VENDOR_SENTRY_DSN` at repository level, never on an install's environment, where a value of the same name would override it. Each run of **Deploy an install** writes it into that install's config (`/config.json`); install settings cannot set it.
2. Nothing to add to the Content-Security-Policy: each deploy pins the DSN's ingest host into the install's `connect-src`, exactly and without a wildcard (`scripts/install-overlay.mjs --sentry-dsn`). An install deployed without a DSN allows no Sentry host.
3. Optional, for readable stack traces: in Sentry → Settings → Auth Tokens, create an organization token (scope `org:ci`). Add it as the repository secret `VENDOR_SENTRY_AUTH_TOKEN`, and the organization and project slugs as the repository variables `VENDOR_SENTRY_ORG` and `VENDOR_SENTRY_PROJECT`, again never on an install's environment. CI builds each commit once and keeps its hidden source maps out of `dist/`, in the `release-sourcemaps` artifact; **Deploy an install** uploads them to the vendor's project for that commit, and a failed upload is only a warning. Source maps never reach a published site or a customer's account, so the source stays with the vendor. If the token leaks, revoke it in Sentry, create a new one and replace the secret.
4. Deploy the staging install, open it, and in the browser console run `setTimeout(() => { throw new Error("Sentry test") })`. Check that the event reaches Sentry with the deployed commit as its release, the install's environment, and the tag `installId` set to the install's Worker name. Its message reads `[text]`: the scrubber keeps no app error's text ([error reports](../error-reports.md#what-a-report-holds)). Events recorded offline are sent once the device is online again, in the same visit or at a later start. To switch browser reporting off, delete `VENDOR_SENTRY_DSN` and deploy: each install deployed without it serves no DSN and loads no Sentry code. There is no switch for one install.

## Sentry: reports by install, and retention

- **Find.** Every report carries the tag `installId`, the install's Worker name from its install settings. In the project's Issues, search `installId:<worker name>`.
- **Delete.** Select the issues that search finds and choose **Delete**; Sentry acts on up to 1,000 issues at a time, so repeat until the search finds nothing. The API's bulk remove, `DELETE /api/0/projects/<org>/<project>/issues/?query=installId%3A<worker name>`, with a token that holds `event:admin`, also removes at most 1,000 issues a call: run the same search in Issues first, URL-encode the query, and repeat until the search finds nothing. **A call that loses its `query` deletes the first 1,000 unresolved issues of every install.** An issue groups the same error across installs, so deleting one also deletes other installs' reports of that error: diagnosis is lost, never records.
- **Retention.** The aim is 30 days. Sentry sets how long errors are kept by plan, not per project: 30 days on its Developer plan, 90 days on Team and Business, and another period only under an Enterprise contract ([Sentry's retention periods](https://docs.sentry.io/security-legal-pii/security/data-retention-periods/), checked 2026-12-01). The privacy wording's `<retention period>` comes from the vendor's plan.

## Sentry: server errors

Until server-error reporting is decided, step 5 applies only to the vendor's own installs (staging, demo), never to a customer install.

5. Create a second Sentry project for **Node.js** and copy its DSN. In the Convex dashboard, on the production deployment, open Settings → Integrations → **Sentry** and paste it. This needs Convex Pro. Check the first server event for personal data.

## Better Stack: uptime and the backup heartbeat

6. Create two HTTP monitors: `https://app.example.com/`, and the Convex deployment's `https://<deployment>.convex.site/.well-known/openid-configuration` (the sign-in service).
7. Create a heartbeat with a 24-hour period and a grace period of a few hours, since GitHub can start scheduled runs late. In GitHub → Settings → Environments → `backups`, add its URL as the secret `BACKUP_HEARTBEAT_URL`. The next successful **Nightly backup** pings it; a failed or skipped run sends no ping, so Better Stack alerts.
8. Cloudflare's bot protection (Cloudflare → Security → Settings → **Bot traffic**) can block uptime monitors: allowlist the monitor, or switch that protection off.

## Alerts by email and on devices

The rules are in [docs/alerts.md](../alerts.md); this is the operator's part.

**Records time zone.** Set the deployment's records time zone first if the program is not on US Eastern time: `npx convex env set RECORDS_TIME_ZONE America/Chicago --prod` (an IANA name; the default is `America/New_York`). The server judges "overdue", "expired" and "grounded" by the date in that zone, so the emails and push messages agree with what members see on the due date; left on the default, a program further west gets them up to three hours before its own midnight. Use the same value for the `RECORDS_TIME_ZONE` variable of the `backups` environment in GitHub, which sets the readable workbook's time zone ([Dropbox records copy](dropbox-records-copy.md)).

9. **Email (Resend).** `RESEND_API_KEY` and `RESEND_FROM` on the Convex deployment turn on the daily digest (13:00 UTC) and the immediate emails for urgent alerts. Resend's free tier sends **100 emails a day**. The app spends at most **60 a day on immediate emails** for the whole deployment (`IMMEDIATE_EMAILS_PER_DAY` in `src/domain/alerts.ts`, counted in the `rateLimits` table under `alerts:immediate`, reset at 00:00 UTC; an email Resend refuses is not counted), leaving at least 40 for the digest. Count the members with **Email me a daily alert digest** on: above 40, lower the cap or move Resend to a paid plan, or the digest run logs "Email provider rejected the request (429)" for the rest. The check's result in the Convex logs (`sendImmediate`) reports `sent`, `failed` and `capped`. Each Flight Program may spend only its share of the 60 (`immediateEmailShare`: an equal split between the programs with an active member, at least 10 each), counted under `alerts:immediate:<program uuid>`, so one program's flood of urgent alerts cannot hold back another's. When a program's share first holds an email back in a day, the log shows "A Flight Program reached its share of immediate alert emails" with its uuid, and the system administrators with urgent emails on get "System: <program> reached its share of urgent alert emails". If that recurs for a program, look at how many of its members get urgent emails before raising `IMMEDIATE_EMAILS_PER_DAY`.
10. **Push (Web Push).** Generate one VAPID key pair for the deployment on a trusted computer: `npx web-push generate-vapid-keys` (nothing is installed in the repository; the command prints a public and a private key in base64url). Set them on the Convex deployment, never in the repository or `.env` files:

    ```sh
    npx convex env set VAPID_PUBLIC_KEY <public key> --prod
    npx convex env set VAPID_PRIVATE_KEY <private key> --prod
    npx convex env set VAPID_SUBJECT mailto:<your install's address> --prod
    ```

    All three must be set before **Settings → Alerts → Alert this device** appears; until then that block, and Settings → System → Deployment status, say that alerts on devices are not turned on. Record the pair under **Settings → System → Deployment expiring dates** with a yearly review date. Rotating the pair invalidates every device's subscription: each device's switch then reads off, and members switch it on again on each device. The server removes the old subscriptions after their push services refuse them on three checks in a row. If the private key leaks, rotate it the same way.

11. **Checking delivery.** Turn **Alert this device** on in a browser, then save an expiring date with yesterday's date under Settings → Flight Program: within a minute the device shows "<program>: 1 urgent alert" and the opted-in members receive the email. The Convex logs show `sendImmediate` with `pushed: 1` and `sendUrgent` with `sent: 1`. A push service that answers 404 or 410 has that device's subscription removed; the member switches alerts on again.

## Privacy rules

12. Keep error reports free of personal data. [Error reports](../error-reports.md) lists what a report holds and what is removed, and the privacy wording relies on it: change that page with any change to what is sent.

- Error reports only: never add Sentry's replay, feedback or tracing integrations. `errorReporting.ts` removes the session integration, turns client reports off, and hands Sentry a transport that drops any envelope that is not an error report, so no visit or session records, performance data or replays leave the device.
- No user identity: never call `Sentry.setUser`. `errorReporting.ts` turns off Sentry's user, IP address, cookie, body and query string collection, and collects only the `User-Agent` request header.
- Deny by default: `beforeSend` and `beforeBreadcrumb` pass everything through `src/data/errorScrub.ts`, which builds each report afresh from keep-lists and replaces emails, ids, registration marks, tokens and quoted text in what it keeps. A field reaches Sentry only once a keep-list names it, with a test in `src/data/errorScrub.test.ts`. Sentry's own internal error reports skip `beforeSend`, so `errorReporting.ts` leaves out the HttpContext and CultureContext integrations and gives every event its page address, already scrubbed, and the `User-Agent` itself; its transport counts those reports in the page load's 10 ([error reports](../error-reports.md#limits)).
- Volume: errors are not sampled (`ERROR_SAMPLE_RATE = 1`): fleets are small and errors rare, so each one is worth having. `MAX_EVENTS_PER_SESSION` (10) caps the reports made in one page load, Sentry's own failure reports included, which limits how much one noisy device can send. A report counts once, when it is made: one queued offline waits on the device (at most 30) and is sent once the device is online again, in the same visit or at a later start, on top of that page load's own 10. A crash-and-reload loop or many devices can still use up the vendor's monthly quota. A report keeps at most 30 breadcrumbs.
- Sentry's server-side settings (step 1) stay on: **Data Scrubber** and **Prevent Storing of IP Addresses**, on the server project of step 5 too.
