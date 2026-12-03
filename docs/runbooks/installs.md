# Installs: settings, staging and set-up

An **install** is one deployed copy of the product: its own Cloudflare site and GitHub environment and, unless it is the demo, its own Convex deployment. Every install runs the same release build that CI tested; what makes it that install is its **install settings** ([ADR-0016](../adr/0016-one-release-for-every-install-and-a-staging-install.md)). This runbook covers the settings, where their values live, the vendor's staging install, first-time setup, changing an install's backend address, and the vendor's demo install.

## An install's settings

The settings are one JSON object, the `INSTALL_SETTINGS` variable of the install's GitHub environment. `src/domain/installConfig.ts` defines them.

| Field                         | What it is                                                                        | Rule                                                                                                                 |
| ----------------------------- | --------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `schemaVersion`               | The settings' version                                                             | Always `1`                                                                                                           |
| `convexUrl`                   | The Convex deployment's address                                                   | https only. Required when `demo` is `off`, optional when `offered`, refused when `only`                              |
| `convexSiteUrl`               | The deployment's HTTP actions address, which serves file links and sign-in        | Only for a Convex custom domain; a `<name>.convex.cloud` address gives its own                                       |
| `additionalConvexDeployments` | Up to 2 more `{ "convexUrl", "convexSiteUrl" }`, still reachable during a change  | Only while [the backend address changes](#change-an-installs-backend-address)                                        |
| `demo`                        | `off`, `offered` (**Explore the local demo** on sign-in) or `only` (no backend)   | Default `off`. A customer install is always `off`                                                                    |
| `environment`                 | `production` or `staging`                                                         | Default `production`. Only the vendor's staging install is `staging`                                                 |
| `appName`                     | The name the app shows until the organization's name is saved in Settings         | 1 to 60 characters; default the product name                                                                         |
| `workerName`                  | The Cloudflare Worker's name, and the install's id in error reports               | Lowercase letters, digits and dashes                                                                                 |
| `host`                        | The site's domain                                                                 | A custom domain, or `<workerName>.<subdomain>.workers.dev`                                                           |
| `securityContacts`            | 1 or 2 `mailto:` or `https:` addresses for `security.txt`, in order of preference | At least one `mailto:`, and the vendor's address (`VENDOR_SECURITY_CONTACT`) first. Required unless `demo` is `only` |

An unknown key stops the deploy, so a typo never passes unnoticed. The settings never hold a secret.

**Don't change `host` on an install in use.** It is the app's web address, and a browser keeps each address's storage apart: every device would start empty at the new address, with its pending entries left behind at the old one. On a `workers.dev` address, `workerName` is part of `host`.

### What the deploy sets, not the settings

- **The Sentry DSN** comes from the repository variable `VENDOR_SENTRY_DSN` on every deploy; settings that name `sentryDsn` are refused. Without that variable, an install deployed afterwards reports no errors: the deploy warns `Error reporting is off: VENDOR_SENTRY_DSN is empty.`, its Summary says so, and it goes on.
- **The install's id** in error reports is its `workerName`.
- **Whether it is the vendor's or a customer's.** The `staging` and `demo` environments deploy as vendor installs. Every other environment deploys as a customer install, which refuses a `demo` other than `off` and the `staging` environment.
- **The files written for each deploy** (`scripts/install-overlay.mjs`): the Content-Security-Policy in `_headers`, pinned to the install's Convex hosts and the Sentry ingest host (plus `X-Robots-Tag: noindex` on staging); `security.txt` with an `Expires` date renewed each deploy, and its policy page; the install epoch in `sw.js`, so a settings-only deploy also refreshes the app on devices; and the Worker's wrangler config, with its variables.

### Check settings before saving them

Run the deploy's own check from a clone, after `npm ci`. Use `--kind vendor` for `staging` and `demo`, and `--kind customer` for every other install:

```sh
node scripts/install-overlay.mjs --check --kind customer \
  --vendor-contact mailto:<vendor security address> \
  --settings-file tests/fixtures/install-settings/customer.json
```

It prints the addresses it read and exits 0:

```
convex-url=https://happy-otter-123.convex.cloud
convex-site-url=https://happy-otter-123.convex.site
site-url=https://records.acme.example.test
```

Or it prints why it refuses and exits 1, for example `A customer install never offers the demo: set demo to "off".`, or `INSTALL_SETTINGS is not valid: (root): Unrecognized key: "sentryDsn"`. `--settings-file -` reads the settings from standard input.

## Where the values live on GitHub

**Each install's GitHub environment** (`staging`, `demo`, one per customer) holds:

- the variable `INSTALL_SETTINGS`;
- the secrets `CONVEX_DEPLOY_KEY` (a production key, `prod:…`, for the deployment `convexUrl` names; none for a demo-only install), `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`;
- **a deployment branch rule that allows `main` only.** A run started from another branch runs that branch's copy of the workflows, so the rule is the only guard on the install's secrets.

**The repository, for the vendor only,** holds the variables `VENDOR_SENTRY_DSN`, `VENDOR_SENTRY_ORG`, `VENDOR_SENTRY_PROJECT` and `VENDOR_SECURITY_CONTACT`, and the secret `VENDOR_SENTRY_AUTH_TOKEN` (source-map uploads). It also holds the variable `STAGING_ENABLED`, which turns staging's automatic deploys on: Deploy staging reads it before any environment applies, so on an environment it has no effect.

Keep the two apart, both ways:

- **No `VENDOR_` name on an install's environment.** An environment's secret or variable overrides the repository's of the same name, so a `VENDOR_SENTRY_DSN` there would send that install's error reports elsewhere, and a `VENDOR_SECURITY_CONTACT` would change whose address its `security.txt` lists first.
- **No install's name at repository or organisation level:** not `CONVEX_DEPLOY_KEY`, `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` or `INSTALL_SETTINGS`. A job reads a repository (or organisation) secret or variable whenever its environment lacks one of that name, whether it was run by hand or called, so a `CLOUDFLARE_API_TOKEN` there would stand in for an install that lacks its own, and publish with it. The wizard refuses to turn staging's deploys on while any of them is there.

### Check an install's environment

Check every install's environment this way after any change to it, not only staging's:

```sh
gh api 'repos/{owner}/{repo}/environments/<environment>' \
  --jq .deployment_branch_policy.custom_branch_policies
# true
gh api 'repos/{owner}/{repo}/environments/<environment>/deployment-branch-policies' \
  --jq '.branch_policies[] | "\(.type) \(.name)"'
# branch main, and nothing else
gh secret list --env <environment>    # names only; no VENDOR_ name
gh variable list --env <environment>  # INSTALL_SETTINGS; no VENDOR_ name
gh secret list                        # the repository: no install's secret
gh variable list                      # the repository: no INSTALL_SETTINGS
```

## The staging install

The vendor's own install, deployed after every green push to `main` once `STAGING_ENABLED` is `true`, holding fictional data only. It is where every merge, and so every data migration, runs before it reaches a customer.

- **Accounts.** The vendor organisation on Convex, Cloudflare and Sentry, held by the vendor's owner, with the vendor's administrator invited as an administrator: the Convex project `staging` on the free plan, a Worker at `<workerName>.<subdomain>.workers.dev` until there is a product domain, and the vendor's Sentry project.
- **Settings.** `environment` is `staging` and `demo` is `offered`, with the vendor's security address only:

  ```json
  {
    "schemaVersion": 1,
    "convexUrl": "https://<name>.convex.cloud",
    "demo": "offered",
    "environment": "staging",
    "workerName": "records-staging",
    "host": "records-staging.<subdomain>.workers.dev",
    "securityContacts": ["mailto:<vendor security address>"]
  }
  ```

- **It looks like staging.** The sign-in screen and the workspace show the label "Staging · test data only"; its pages and Worker answers carry `X-Robots-Tag: noindex`, so search engines leave it out; its error reports carry the Sentry environment `staging`.
- **Data.** The [sample program](../sample-program.md) and test accounts only. Never import a customer's records or backup into it.
- **Deploys.** **Deploy staging** (`.github/workflows/staging.yml`) runs after each green CI run of a push to `main` in this repository, while the repository variable `STAGING_ENABLED` is `true`. It calls **Deploy an install** with `environment: staging`, that CI run's id as `ci_run_id`, and its commit as `commit`. Staging takes no backup box. A run whose commit is no longer the newest on `main` deploys nothing, and says so.
  - **Pause staging deploys** by setting `STAGING_ENABLED` to `false` (GitHub → Settings → Secrets and variables → Actions → Variables, or `gh variable set STAGING_ENABLED --body false`). Set it back to `true` to resume: the next green push deploys. Check it with `gh variable get STAGING_ENABLED`. While it is not `true`, a green push deploys nothing, and **Deploy an install** by hand still deploys staging.
  - **Never re-run an old Deploy staging run.** GitHub replaces a waiting deploy with the run queued last, so a late re-run cancels a newer commit's waiting run, then deploys nothing itself; staging waits for the next push. To deploy now, re-run the newest Deploy staging run, or run **Deploy an install** from `main` for `staging`, which needs green CI for `main`'s newest commit.
  - When a run warns that the public checks were skipped (Cloudflare answered GitHub's runner with 403), open the site yourself and check the label.

### Set staging up

The wizard walks a person through every step only a person can do, and checks each one. From a clone of the repository:

```sh
npm ci
gh auth login
bash scripts/setup-staging.sh
```

It first names the repository it will change and asks to go on. It never asks for a secret, nor for the setup code: each secret goes from the provider's page straight into GitHub's settings, and the wizard checks it there by name. Its 18 stages:

1. The vendor organisation on Convex, Cloudflare and Sentry: the vendor's owner holds each, and the vendor's administrator is an administrator.
2. The GitHub environment `staging`, restricted to `main`.
3. The Convex project `staging`, its address, and its production deploy key as `CONVEX_DEPLOY_KEY`.
4. The `workers.dev` subdomain, the Worker's name, and `CLOUDFLARE_ACCOUNT_ID`.
5. A token from the "Edit Cloudflare Workers" template as `CLOUDFLARE_API_TOKEN`.
6. The vendor's Sentry project: **Data Scrubber** and **Prevent Storing of IP Addresses** on; `VENDOR_SENTRY_DSN`, `VENDOR_SENTRY_ORG` and `VENDOR_SENTRY_PROJECT`.
7. The retention the Sentry plan gives and the organization's data region, put in place of `<retention period>` and `<Sentry data region>` in the two quoted drafts of [error reports](../error-reports.md#facts-to-settle-before-either-draft-is-used) and merged to `main`; the stage reads `main`. Sentry sets retention by plan, not by project.
8. The upload token as the repository secret `VENDOR_SENTRY_AUTH_TOKEN`.
9. `VENDOR_SECURITY_CONTACT`.
10. Staging's `INSTALL_SETTINGS`, written from the answers and checked with `install-overlay.mjs --check --kind vendor`.
11. No `VENDOR_` name on `staging`, no install's name at repository level, and no `FIRST_ADMIN_PASSWORD` left on `staging` by the setup before setup codes: nothing reads it, so the stage asks you to delete it.
12. **First-time setup** for `staging`, opened with a setup code, as for a customer's install. You make the code on the [setup-code page](../install-setup.md#the-setup-code-page), opened from the clone, and keep it to yourself; whoever holds it can claim staging. You run First-time setup with its **fingerprint** (`sc1.…`, two hashes of the code) as `setup_code_fingerprint`: the fingerprint opens setup for 7 days but cannot claim it. The wizard never sees the code or the fingerprint. The check looks for a green run whose job is `Set up staging`, so another install's later setup never counts.
13. The first deploy, by hand: a green **Deploy an install** run whose job is `Deploy staging`, and the site serving staging's settings with `noindex` and the label.
14. **Claim staging** at `<site>/setup` with the code, your name and email, and a password: you become staging's first system administrator, a vendor staff member, and setup closes. The check asks staging's deployment for `setupCode:status` and passes only on `ready`. If the code is lost or 7 days pass, make a new code and run First-time setup again with its fingerprint ([Open setup again](#open-setup-again)).
15. Email sending: the vendor's staging Resend key, entered in staging's app under Settings → System → Email sending (never in the wizard), until Email sending shows On with an accepted test. Then delete `RESEND_API_KEY` and `RESEND_FROM` from staging's Convex deployment if they are set: once a key is saved in the app they are ignored, and they stop working after the next release.
16. The sample program: `sampleProgram:seed` with the first administrator's email, run from the Convex dashboard (Functions), so no deploy key reaches a shell.
17. The old `production` environment retired, with `PRODUCTION_URL` and `VITE_SENTRY_DSN`. The stage waits while `main` still has `deploy.yml`, which would create `production` again. Keep the `backups` environment.
18. `STAGING_ENABLED` set to `true` at repository level, last, and only once all of these pass again: the `main`-only branch rule; staging's three secrets and `INSTALL_SETTINGS`; no `VENDOR_` name on `staging`; no `FIRST_ADMIN_PASSWORD` on `staging`; no install's secret or settings at repository level; a green `Set up staging` run; a green `Deploy staging` run by hand; and staging claimed (`setupCode:status` is `ready`). The stage names each one that fails, and sets nothing. From then on, each green push to `main` deploys staging.

The answers (addresses and names, never a secret) are kept in `.env.staging-wizard`, which git ignores.

### Rerunning the wizard

Run it again at any time, for example after a step you skipped:

- **Enter keeps each saved answer.** A GitHub variable changes only after you say yes.
- **Staging's settings.** When `INSTALL_SETTINGS` already exists, stage 10 shows each field your answers would change, and saves only after a yes. It refuses, and stops, when the change would touch `convexUrl`, `convexSiteUrl`, `additionalConvexDeployments`, `workerName` or `host`: on a live install, another deployment is a new install, and a new address takes [three deploys](#change-an-installs-backend-address).
- **Every check runs again,** and passes at once for work already done.
- **A check you skip** is listed at the end as still to do.
- **First-time setup and the first deploy** are not offered again once a green run for `staging` exists (among the 20 newest green runs of each workflow), the claim is not asked for again once staging is set up, and email sending is not asked again once you confirmed it on an earlier run (`STAGING_EMAIL_ACCEPTED` in the answers file).

A rerun finishes set-up; it never moves a live staging. Change a live staging's settings as for any install: [Change a setting](#change-a-setting).

### After staging exists: measure the load on Convex Cloud

At 20 fleet-years the load test measured the administrator's snapshot at about 12 s on a local backend ([system operations](../history-paging.md#system-operations-2026-12-01)); Convex Cloud may differ. Before any snapshot redesign, run the load test's snapshot and History measurements on Convex Cloud, with fictional data only, on a deployment of its own or on staging reset afterwards. The load test refuses every backend but a local one ([its hard rules](../../scripts/loadtest/README.md#hard-rules)), so this first needs a reviewed change to that guard.

## Set up a new install

A customer install needs approved error-report wording before it is set up. Until a lawyer has approved the wording in its privacy notice and the vendor's facts are settled, both **First-time setup** and **Deploy an install** refuse the install ([Error reports](../error-reports.md#facts-to-settle-before-either-draft-is-used)), so get the approval first. First-time setup opens setup for only 7 days, and the customer cannot claim until the site is deployed. If setup's 7 days run out before the site is deployed, for example because a deploy failed or was late, the customer sends a new fingerprint and you run First-time setup again ([Open setup again](#open-setup-again)). Staging and the demo are not held back.

The customer first opens their accounts and sends you their values, following [the install guide](#the-install-guide-and-the-setup-code-page) up to [7. Hand over to your vendor](../guide/install-guide.md#7-hand-over-to-your-vendor). Put the deploy key, Cloudflare token and account ID straight into the environment's secrets, then delete them from the channel they came through and tell the customer they are stored. R2 values, when the vendor runs the customer's backups, go to the backup job's `R2_*` secrets and `R2_BUCKET` variable ([Backup and restore](backup-restore.md)).

1. **The environment.** Create the install's GitHub environment, restricted to `main`, with `INSTALL_SETTINGS` (checked as [above](#check-settings-before-saving-them)), `CONVEX_DEPLOY_KEY`, `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. [Check it](#check-an-installs-environment). Delete any `FIRST_ADMIN_PASSWORD` an environment still holds; nothing reads it. Delete any `BOOTSTRAP_ADMIN_PASSWORD` from the Convex deployment's environment variables too, and reset that administrator's password if it is still the one stored there.
2. **The customer's fingerprint.** The customer makes a setup code on the [setup-code page](../install-setup.md#the-setup-code-page) ([6. Make your setup code](../guide/install-guide.md#6-make-your-setup-code)) and sends you only its fingerprint (`sc1.…`). If they send the code, or part of it, do not use it: ask for a new code. If First-time setup refuses the value as a setup code, delete that workflow run (Actions → the run → Delete workflow run), since its inputs and step log show the value, and ask for a new code.
3. **First-time setup.** Run the **First-time setup** workflow from `main` with `environment` set to the install, `setup_code_fingerprint` set to the fingerprint, and `empty_deployment` ticked. For a customer install it first refuses wording that is not approved. It reads the install's settings, checks the deploy key's deployment, checks the fingerprint, refuses a deployment that already has users, sets the sign-in keys and the site address, deploys the Convex functions after checking the deployment's address, and opens first-administrator setup for 7 days; its Summary says until when. It refuses a demo-only install, which has no Convex deployment. Run it before the install's first deploy: the two share one queue per install, and a deploy queued behind a waiting First-time setup cancels it.
4. **Deploy.** Run **Deploy an install** from `main` for the install. For a customer install it asks for a backup first. For staging, the wizard sets `STAGING_ENABLED` last, once staging is claimed ([stage 18](#set-staging-up)).
5. **The customer claims the install** at `<site>/setup` with their code ([10. Claim your install](../guide/install-guide.md#10-claim-your-install)), and becomes its first system administrator. You never receive the code. The guide's step 11 then takes them through Getting started, their Resend key included, which you never receive either.

### The install guide and the setup-code page

The customer follows [the install guide](../guide/install-guide.md) (`docs/guide/install-guide.md`) and makes their code on [the setup-code page](../guide/setup-code.html) (`docs/guide/setup-code.html`). Customers cannot see this repository, so the guide links only to provider pages and its own steps.

- **Publish both on the vendor's site.** Until it has one, send both as files. The setup-code page follows its [hosting rules](../install-setup.md#hosting-rules): an origin of its own, so the guide goes elsewhere.
- **Fill in the guide's vendor placeholders before sending it:** `<the Convex plan your vendor names>`, `<the secure channel your vendor names>` and `<address of the setup-code page>`. The customer fills in the rest.
- **Check that both still match `main` before sending.** A copy from an older release can name another hash, or Settings places that have moved. The guide's step 6 quotes the page's SHA-256, and `scripts/installGuide.test.ts` fails when the two differ.

### Open setup again

When the code is lost, or 7 days pass unclaimed, ask the customer for a new code's fingerprint and run **First-time setup** again with it; the old code stops working. It is refused once the install has any account ("This install already has accounts; setup stays closed."): from then on a system administrator creates accounts in the app. [Details](../install-setup.md#opening-setup-again).

### An install claimed by someone else

If the customer sees "This install is already set up. Sign in." and nobody on their side claimed it, do not use the install. Give it a fresh Convex deployment, then run First-time setup on it with a new code's fingerprint. [Details](../install-setup.md#an-install-claimed-by-someone-else).

### Custom domains: the check comes late

First-time setup checks the deploy key against `INSTALL_SETTINGS` before it touches Convex, but only for a `<name>.convex.cloud` address, whose first label is the key's deployment name. For a custom domain the address can be checked only inside `convex deploy` (its `--cmd` hook), which runs after `npm run setup:auth`. So with a wrong key and a custom-domain `convexUrl`, setup writes sign-in keys and `SITE_URL` to the key's deployment before the deploy step refuses it. "Refuse a deployment that already has users" stops it first when that deployment has accounts, so only an empty deployment can be written to. Before running First-time setup for a custom-domain install, check in the Convex dashboard that the deploy key belongs to the deployment whose canonical URL is the custom domain.

## Change a setting

1. Check the new settings with `install-overlay.mjs --check` ([above](#check-settings-before-saving-them)).
2. Save them as the environment's `INSTALL_SETTINGS` (GitHub → Settings → Environments → the install).
3. Run **Deploy an install** from `main` for that environment. For a customer install, take a Convex backup first; the run asks.

Devices fetch the settings at each start and each time they come back online. A new `appName` then shows in every open window, with no reload. The other settings apply at the device's next start after that, offline included, with one exception: a new `convexUrl`, which takes [three deploys](#change-an-installs-backend-address). A deploy that changes the Content-Security-Policy also shows "A new version is ready".

**The organization's name and look win.** Once a system administrator saves the organization's name in Settings, the install's Worker reads it, with the accent and the image versions, from the Convex site (`CONVEX_SITE_URL`, which the deploy sets from `convexSiteUrl` or the `<name>.convex.site` twin of `convexUrl`; a demo-only install has none). That name replaces `appName` on the sign-in screen, in the title and in the manifest, so `appName` only names an install before its first save. The Worker waits at most 1.5 s for Convex and keeps a copy at the edge: a fresh one for 60 s, so a change in Settings shows before sign-in within a minute, and a last good one kept at most 7 days, which may answer during a Convex outage. Cloudflare's cache is best effort and per data centre, so no hold is promised: during an outage a device may get the defaults (`appName`, the default accent, no logo). Cloudflare's Cache API does nothing on a `workers.dev` host, so there (as on staging) every request reads Convex, and an outage falls back to `appName` at once. A failure logs one line in the Worker's logs, such as `Branding: Convex unavailable (status 500).`, never a value.

## Change an install's backend address

**The data rule.** A backend change moves an install between two addresses of **one** Convex deployment, such as from `<name>.convex.cloud` to a custom domain set up on that same deployment (custom domains need Convex Pro). The records stay where they are. Moving to a **different** deployment is a new install: set it up as [above](#set-up-a-new-install), have everyone export their pending entries, and set each device up afresh at the new install. The steps below are not for that.

**What a device does.** It fetches the new settings, shows a notice ([what people see](../wiki/Install-Settings-Changes.md)), and keeps syncing to the old address. It moves only at a start where all of these hold:

- the server confirms the change: the device fetches `/config.json`, and the answer names exactly the change it holds;
- someone pressed **Reload now** for that change;
- nothing waits to sync in its current outbox: no one's entries or photos (photos it cannot match to a server included), and no open flight from **Start flight**. A count that fails, or takes more than 3 seconds, holds the move too.

Other open windows don't hold it. When one window moves, every other window of the app stops itself and asks for a reload ("Settings changed in another window."); anything saved there after the count shows later under **From an earlier server**.

A system administrator can move a held device on ([below](#a-held-devices-way-out)). After the move, **everyone signs in again on that device, always**: the app keeps sign-in under the backend's address (`authStorageFor` in `src/main.tsx`). At the start that moves it, the device removes the earlier address's sign-in, its copy of the records and its kept manuals. Entries, photos and open flights stay, listed under **From an earlier server**; other form drafts (checklists, guided flights, aircraft setup) stay on the device but are not listed.

### Before you start

- **Set up the new address on the deployment** (Convex dashboard; custom domains need Convex Pro), and check that it answers. The HTTP actions address serves the sign-in service: `curl -fsS https://<new site address>/.well-known/openid-configuration`. The API address answers with some HTTP status: `curl -sS -o /dev/null -w '%{http_code}\n' https://<new address>/`.
- **Leave the deployment's environment variables alone until step 2.** An override before then makes deploy 1's Convex step refuse.
- **Keep `convexSiteUrl` on `<name>.convex.site` when only the API address must move.** The sign-in token issuer then never changes, and devices that have not moved are not affected.
- **Rehearse the change on a Convex Pro deployment.** Staging is on the free plan, which has no custom domains, so it cannot.

### The three deploys

Each deploy is: [check the settings](#check-settings-before-saving-them), save them as `INSTALL_SETTINGS`, and run **Deploy an install** from `main`. For a customer install, take a Convex backup first (in step 2, before anything changes). Each deploy changes the Content-Security-Policy, so devices show "A new version is ready". Tell the install's administrators before step 2: people should let their entries sync, and will sign in again.

CI keeps the release build of each push to `main` for 90 days. If a deploy says `The release build for <commit> has expired`, push a commit to `main` so CI builds it again, then deploy.

1. **Add the new address.** Keep `convexUrl`, and list the new address under `additionalConvexDeployments`:

   ```json
   "convexUrl": "https://happy-otter-123.convex.cloud",
   "additionalConvexDeployments": [
     {
       "convexUrl": "https://api.records.acme.example.test",
       "convexSiteUrl": "https://files.records.acme.example.test"
     }
   ]
   ```

   Deploy. Each device's app now takes a policy that allows both addresses, once the device takes the update. **Wait two weeks** (the default; longer than the seven days a device opens offline), so every device in use has opened the app online.

2. **Switch,** in this order, within minutes:
   1. Take the Convex backup (customer installs).
   2. For staging, set `STAGING_ENABLED` to `false`: a push in this window would fail at the Convex step.
   3. In the Convex dashboard, make the new address the deployment's own: Deployment Settings, **Override Environment Variables**, `CONVEX_CLOUD_URL`, and `CONVEX_SITE_URL` only when the HTTP actions address moves too.
   4. Set `convexUrl` (and `convexSiteUrl`) to the new address, list the old one under `additionalConvexDeployments` (as in `tests/fixtures/install-settings/custom-domain-change.json`), save, and run **Deploy an install** at once, with the backup box ticked for the backup from 1.
   5. For staging, set `STAGING_ENABLED` back to `true`.

   Deploy an install's Convex step refuses until the deployment's addresses match the settings, so a step out of order stops there, before anything is pushed. When `CONVEX_SITE_URL` is overridden, sign-in and token refresh may fail on every device until that deploy's Convex step has pushed, because the deployment may still trust only the old issuer; keep the window short. Pending entries are safe meanwhile: a session that ends without signing out keeps them.

   **The way back:** until the first device moves, remove the overrides and deploy step 1's settings again. After that, only go forward.

   Devices move as people press **Reload now**. **Wait two weeks** again, and until no device shows the settings notice. A held device may need one more press: a deploy that lands while a device is still installing the previous version is missed by that press, because the browser folds the update check into the install in progress, and it applies at the next press or start.

3. **Remove the old address,** once every device in use has moved. Ask each Flight Program's administrators whether any device still shows the settings notice ("This install's settings changed…"). A device that shows only the notice about entries from an earlier server has moved: export those entries from its Sync center. They never sync, whatever the policy allows, so they don't hold up this step. Then remove `additionalConvexDeployments` and deploy.

   **A device that turns up later** without having moved can no longer reach the old address, and its people may not be able to sign in. Put the old address back under `additionalConvexDeployments` and deploy. Once that device has taken the update, its entries sync and it moves; or a system administrator signs in on it, exports everything, and moves it on. Then remove the old address again and deploy. This works because the deployment still answers its `<name>.convex.cloud` address; rehearse it once.

The Convex hosts each deploy's policy allows, for the examples above, as the overlay writes them (each cloud host over https and wss, each site host for file links):

| After deploy | Convex hosts in the policy                                                                                                        |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| 1            | `happy-otter-123.convex.cloud`, `happy-otter-123.convex.site`, `api.records.acme.example.test`, `files.records.acme.example.test` |
| 2            | The same four, the new address first                                                                                              |
| 3            | `api.records.acme.example.test`, `files.records.acme.example.test`                                                                |

### A held device's way out

Nothing is ever deleted from a device. In order:

1. **Let it sync.** Keep the device online. Each person's entries send when they sign in on it, and an entry made in another Flight Program once that program is selected; an open flight ends with **End flight**. Anyone can save a copy of their own with **Export my pending entries**.
2. **A system administrator moves it on.** Signed in on that device: **Export all pending entries on this device**, keep the file, then **Move to the new settings anyway**, which appears only after that export in the same page load. If someone saves a new entry in between, export again.
3. **What stays behind.** Entries left on the device after a move show in the Sync center under **From an earlier server**, with **Export my entries from the earlier server** (and **Export all entries from the earlier server** for a system administrator), and a notice at every start says how many remain. They never sync. Enter again, as new entries, what the exported files hold and the records lack, after checking Change history.

## The demo install

The vendor's public demo, for the marketing site: the app with fictional data, running entirely in the visitor's browser, with no backend and no sign-in. What a visitor enters stays in their browser; only scrubbed error reports leave it. Those reach the vendor's Sentry from anonymous visitors, with each device's IP address (which Sentry is set not to store), and no switch turns reporting off for one install: the marketing site's privacy notice must say so.

### Set the demo up

1. **The environment.** Create the GitHub environment `demo`, restricted to `main`; it deploys as a vendor install. Add the secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` for the vendor's Cloudflare account. It needs no `CONVEX_DEPLOY_KEY` and no First-time setup: there is no Convex deployment, and Deploy an install skips its Convex step.
2. **The settings.** Save these as `INSTALL_SETTINGS`:

   ```json
   {
     "schemaVersion": 1,
     "demo": "only",
     "workerName": "records-demo",
     "host": "records-demo.<subdomain>.workers.dev",
     "securityContacts": ["mailto:<vendor security address>"]
   }
   ```

   - No `convexUrl`: the settings refuse one beside `"demo": "only"`, and the policy allows no Convex host.
   - The vendor's security address, so the site publishes `security.txt`. Without `securityContacts` the deploy leaves both security files out.
   - The deploy adds the vendor's DSN from `VENDOR_SENTRY_DSN`, as for every install, so the demo's errors reach the vendor's Sentry under `installId:records-demo`. Its environment stays `production`: no staging label, and no `noindex`.

   Check them first. The repository's demo fixture (without contacts) gives an empty `convex-url=` and the site's address:

   ```sh
   node scripts/install-overlay.mjs --check --kind vendor \
     --vendor-contact mailto:security@vendor.example.test \
     --settings-file tests/fixtures/install-settings/demo.json
   ```

   ```
   convex-url=
   convex-site-url=
   site-url=https://records-demo.vendor.workers.dev
   ```

3. **[Check the environment](#check-an-installs-environment).**
4. **Deploy it by hand:** run **Deploy an install** from `main` with `environment` set to `demo`. It deploys the newest commit on `main` once CI has passed for it, and asks for no backup. Nothing deploys the demo by itself.
5. **Open the site.** The demo opens without sign-in.

### Keep the demo current

- **Which version.** Deploy the demo from the newest `main` until releases carry tags; then the demo follows the latest release tag, which needs Deploy an install to accept a tag first.
- **Link to it, never frame it.** The marketing site links to the demo's address. Every page carries `frame-ancestors 'none'`, so a browser refuses to show it inside another site's page.
