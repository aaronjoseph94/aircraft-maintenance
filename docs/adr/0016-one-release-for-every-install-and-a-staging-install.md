---
status: accepted
date: 2026-12-01
---

# One release for every install, and a vendor staging install

> Supersedes in part [ADR-0007](0007-convex-pro-one-project.md) (its "Separate long-lived staging project: not needed now"), for the vendor only. Customer installs still need no staging, and the rest of ADR-0007 stands. Also supersedes in part [ADR-0012](0012-urgent-alerts-by-web-push-and-immediate-email.md): `security.txt` is written at each deploy, so it is no longer a dated renewal.

> Amended: three corrections to the wording below. The decision stands as made.
>
> - **What CI builds.** Read "One artifact per commit" as: CI builds `dist/` once, with no install inputs, checks that wrangler can bundle the Worker, and keeps the build. Every install deploys that build with its own overlay files, and wrangler bundles the Worker from the same commit at each deploy.
> - **Before this decision**, the Content-Security-Policy was pinned to the one deployment at deploy; its Sentry host, `security.txt` and the Worker's name and route were edited by hand.
> - **Error reports** are capped at 10 made per page load, not per session.

Until now a release was built for one deployment: the Convex URL, the demo switch and the Sentry key were compiled into the bundle, and the Content-Security-Policy, `security.txt` and the Worker's name and route were edited by hand for it. Sold one install per customer, that means one build per install, none of them the build CI tested. Pilots log flights offline, so whatever replaces it must never make the app wait on the network to start.

## Decision

- **One artifact per commit.** CI builds `dist/` and the Worker code once, with no install inputs, and every install deploys those same bytes.
- **Per-install values come from one validated settings object.** The install settings (`src/domain/installConfig.ts`) are generated into the Worker's variables and into the overlay files written at deploy: `_headers` with the CSP pinned to the install's hosts, `security.txt` and `security-policy.txt`, the generated wrangler config, and an install epoch stamped into `sw.js`, so a settings-only deploy also refreshes cached shells.
- **`/config.json` holds no secret.** The install's Worker answers it from its variables; secrets stay in Convex environment variables and GitHub secrets. The CSP is pinned at deploy, so a tampered config or stored copy cannot reach a host the pin does not allow.
- **The stored copy comes first.** The app keeps the config in `localStorage`, starts from it without waiting, and refreshes it in the background. Only a device with no stored copy waits for `/config.json`; if that fails, it shows a connection screen with **Try again**.
- **A backend change is guarded.**
  - In v1 it is a change of address for the same Convex deployment, such as adding a custom domain, so the data stays in one place. Moving to a different deployment is a new install: export the pending entries, then set devices up afresh.
  - A device adopts a change of outbox namespace only at a start where it is online, the person pressed **Reload now** for exactly that change, the current namespace has nothing waiting to sync (or a system administrator overrides after exporting every pending entry on the device), and no other window still runs on the old settings. Every start reports unsynced entries left in any other namespace, with an export.
  - The install settings list up to two additional Convex deployments, pinned into the CSP beside the current one, so a change takes three deploys: add the new deployment, switch to it while keeping the old one listed, and remove the old one once devices have drained. **Reload now** first applies a waiting service-worker update.
  - Other settings that apply at the next start (environment, error reporting, install id) are adopted at any start, offline included.
- **The demo is a setting** (`off`, `offered`, `only`), not a build. A customer install is never `offered` or `only`.
- **Error reports go to the vendor's Sentry** for every install. The deploy sets the DSN, and install settings cannot. Reports are scrubbed of personal data and record text before sending, tagged with the install's id and environment, and capped per session. Source maps go only to the vendor's Sentry, never into `dist/` or a customer's account.
- **`security.txt` lists the vendor's security address first**, and the customer's optional address second. The deploy refuses an install whose first contact is not the vendor's.
- **A vendor staging install is deployed after every green CI push on `main`.** It holds fictional data only and is labelled "Staging · test data only".

## Consequences

- The vendor is a processor of customers' error data. The privacy notice and the customer agreement must say so, and need a lawyer's review.
- Every release, and every settings deploy that changes the CSP, raises "A new version is ready".
- Every merge to `main`, and so each data migration, runs on the staging install before it reaches a customer. Customer installs still need no staging of their own.
- A device keys its outbox and its sign-in by the backend's origin, as the install config gives it. Earlier builds keyed them by the build's URL text, which differs only for a URL not written exactly as its origin (with a trailing slash or an upper-case host, for example). No install had shipped, so no device data needed migrating.
- A device upgrading from a build before the install config holds no stored copy, so its first start on this release needs a connection, as a new device's does. No install had shipped, so no device meets this yet.

## Considered options

- **Build per install**: rejected; many builds per release, none of them the artifact CI tested.
- **Write `config.json` and the manifest into each install's `dist/` at deploy**: rejected; branding could not change without a vendor redeploy.
- **The Worker answers `/config.json`, the manifest and the icons from its variables; the CSP pin and the security files are overlay files**: chosen.
- **The Worker in front of every request (`run_worker_first`), injecting the config into the HTML**: rejected; every request is billed and can hit the free plan's limits, the injected HTML goes stale in the precached shell, and it duplicates `_headers`.
- **The browser reads its config from the install's Convex**: rejected; it needs the Convex URL to find the Convex URL, and has nothing before the socket opens.
- **The Worker reads its values from KV**: rejected; eventually consistent, one more resource and token per install, and not rolled back with the Worker.
- **No backend change on the device in v1**, so a new Convex address means export, then a fresh setup of every device: not chosen; the guarded change lets a change of address reach devices without setting each one up again.
