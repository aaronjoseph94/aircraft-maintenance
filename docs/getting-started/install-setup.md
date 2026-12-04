# Getting started: install setup

> **In short:** each customer gets its own install on accounts the customer owns. The customer opens the accounts and makes a one-time setup code; the vendor runs First-time setup and the first deploy; the customer claims the install with the code and works through **Getting started**. The step-by-step guide is the [install guide](../guide/install-guide.md); this page is the overview.

## Who does what

```mermaid
sequenceDiagram
  participant C as Customer
  participant V as Vendor
  participant I as The install
  C->>C: open Convex, Cloudflare, Resend and R2 accounts
  C->>C: make a setup code, keep it, copy its fingerprint
  C->>V: deploy key, Cloudflare token, address, fingerprint<br/>(never the Resend key, the code or a password)
  V->>I: First-time setup: checks, sign-in keys,<br/>functions and schema, setup open 7 days
  V->>I: first deploy of the site
  C->>I: claim at /setup with the code
  Note over I: setup closes for good
  C->>I: work through Getting started
```

1. **Open the accounts** (install guide steps 1–5): choose the install's address, and open a Convex project, a Cloudflare account with the domain, a Resend account with a verified sending domain and, for off-site backups, an R2 bucket. The customer owns every account.
2. **Make the setup code** (step 6) on the setup-code page, offline. The code stays in the customer's password manager; only its **fingerprint** (`sc1.…`) goes to the vendor. The page can be checked against its published SHA-256 first ([the first administrator](../install-setup.md#the-published-hash)).
3. **Hand over** (step 7) the deploy values through the secure channel the vendor names. The vendor keeps them in a deployment environment set aside for the install.
4. **First-time setup** (step 8) is a GitHub Actions workflow the vendor runs. It refuses a deployment that already has users, configures the sign-in keys and site address, deploys the Convex functions and schema, and opens setup with the fingerprint for 7 days.
5. **First deploy** (step 9) publishes the site at the customer's address.
6. **Claim the install** (step 10) at `<your address>/setup`: the code, a name, an email address and a password of 15 to 128 characters. The claimant becomes the first system administrator, and setup closes for good.
7. **Getting started** (step 11) lists what the install still needs; see [the administrators' guide](admin.md).

## The legal gate

First-time setup and Deploy an install both refuse a customer install until the wording about error reports in the privacy notice has been approved (the step "Require approved error-report wording"). The vendor tells the customer if that holds the install up. The wording itself is in [error reports](../error-reports.md#privacy-notice-wording).

## After the claim

<img src="../images/sign-in.png" alt="The sign-in screen: email and password fields, a Sign in button, and the line Accounts are created by your administrator. No public signup." width="560">

From now on everyone signs in with an email and password that an administrator created; there is no public sign-up. If the code is lost, setup closed before the claim, or someone else claimed the install, follow [if something goes wrong](../guide/install-guide.md#12-if-something-goes-wrong).

## More

- [Install setup: the first administrator](../install-setup.md): the setup code's rules, what a claim records, reopening setup.
- [Deployment](../deployment.md): releases, Deploy an install and the runbooks.
- [Installs runbook](../runbooks/installs.md): the vendor's side, staging included.
