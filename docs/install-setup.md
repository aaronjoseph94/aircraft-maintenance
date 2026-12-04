# Install setup: the first administrator

> **In short:** the customer creates the install's first system administrator at `<site>/setup` with a one-time setup code only they have seen; the vendor receives only its fingerprint. Setup then closes for good. The overview of the whole install flow is in [getting started: install setup](getting-started/install-setup.md).

A new install has no accounts. The customer creates its first system administrator on the install's setup page, `<site>/setup`, with a one-time **setup code** that only they have seen. Setup then closes for good, and administrators create every other account ([ADR-0002](adr/0002-administrator-provisioned-accounts.md)). The customer's side, from opening their accounts to Getting started, is in [the install guide](guide/install-guide.md). The decision, the code's strength and the threats it answers are in [ADR-0018](adr/0018-first-administrator-by-one-time-setup-code.md).

## The setup code

1. **The customer makes the code** in their own browser. It is 25 characters in five groups of five, such as `7KQ2M-X9D4R-…`. The same page shows its **fingerprint**, `sc1.` followed by two hashes.
2. **The customer keeps the code and sends only the fingerprint** to whoever deploys the install. The fingerprint alone cannot claim the install. The code must never be shared or shown, not even in part: each of its first 15 characters someone learns makes an offline search of the fingerprint cheaper, about 32 times for each of the first four, and five of them bring it within a GPU-day or two.
3. **The deploy step opens setup** with the fingerprint (`setupCode:open`, run by First-time setup) for 7 days. A fingerprint is not tied to an install: used for another install, it would let this customer's code claim that one, so each fingerprint goes only to the install it came for.
4. **The customer claims the install** at `<site>/setup`: the code, their name and email, and a password of 15 to 128 characters that is not a common one ([ADR-0009](adr/0009-password-for-everyone-plus-google-and-microsoft.md)). They become an active system administrator in no permission group, and can sign in with that email and password.

The code reads in any case, with spaces or dashes anywhere, and with I, L or O typed for 1 and 0. It works once.

### What a claim can answer

| Answer                                                                             | When                                                                                                                |
| ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| The account is created                                                             | The code matches the pending one, within its 7 days                                                                 |
| "That setup code was not accepted. Check it, or ask for a new one."                | Any other code. A wrong code counts as an attempt only when its first 15 characters match                           |
| "Too many attempts with this setup code. Try again within the hour."               | This code's first 15 characters were already tried 5 times in the current clock hour; the right code is refused too |
| "This install is not open for setup. Ask whoever deployed it to open setup again." | No code is pending, or its 7 days are over                                                                          |
| "This install is already set up. Sign in."                                         | The install has an account, or a code was claimed. A claim sent again after its answer was lost gets this answer    |

A password or account refusal is shown as for an administrator creating an account, and changes nothing: no attempt is counted.

### What is recorded

Each opening of setup writes `setupCode.opened` to the change log as `deploy`, with when setup closes and whether it replaced a pending code. Opening it again also records how many wrong codes the replaced code had seen and when it would have expired. A claim writes `user.created`, with the system administrator grant, and `setupCode.claimed`, with how many wrong codes were tried since setup was last opened and when that was. The rows name no Flight Program, so a system administrator finds them under **Unassigned records**. The code itself is never stored: the install keeps the fingerprint's two hashes until the claim, then deletes them.

### What the audit trail does not cover

The setup-code claim is the only function that creates an administrator: the auth library's own store, which the deploy key can run from the command line, refuses to store one, and sets no password unless a system administrator is signed in. The deploy key is still a root credential. Whoever holds it, and anyone signed in to the install's Convex dashboard, can write any table directly (a dashboard edit, `convex import`), and no change-log row records that. The change log guards against the library's route, not a stolen deploy key, so the key stays where only the deploy steps read it.

When nobody can sign in, the deploy key's one audited reset, `breakGlass:resetAdministratorPassword`, sets an active system administrator's password, signs that account out and records `user.password_reset` as `deploy` ([break-glass runbook](runbooks/break-glass-admin.md#reset-with-the-deploy-key)). `npx convex run admin:unauditedAdministrators` lists every active system administrator whose newest flag change is not an audited grant, the trace a direct table write leaves; run it after any break-glass repair.

## The setup-code page

The customer makes the code on the [setup-code page](guide/setup-code.html), one self-contained file that the vendor publishes on its own site or sends as a file. Its script runs only in the customer's browser: it sends nothing, keeps no copy of the code, and forgets the code when the page is left, so Back cannot show it again. Its content security policy blocks every sub-resource and connection request, scripts a host injects included. No policy in a page can stop it navigating away, and anything else on the same origin can read the code from it, so the page must stay exactly as published and be hosted alone.

### The published hash

The page's file has this SHA-256:

```
b67f09dd7d1163d960f32b8932494eaec2f35c98bffd696a2c7f84c0185fd58b
```

Publish this value with each release somewhere other than the page's host, such as the install guide or the release notes. To check the page, the customer saves it before making a code, compares the saved file's hash, then disconnects from the internet and opens the saved file:

- macOS or Linux: `shasum -a 256 setup-code.html`
- Windows: `certutil -hashfile setup-code.html SHA256`

`scripts/setupCodeGenerator.test.ts` fails, and shows the new value, whenever the page changes and this one does not.

### Hosting rules

The host must:

- serve it over HTTPS only, with `Strict-Transport-Security: max-age=31536000`, so nobody on the network can swap in another page. Over plain http the page refuses to run, because browsers withhold Web Crypto there;
- serve it from an origin with nothing else on it: no other page, and no script from anywhere else;
- send the headers `Content-Security-Policy: frame-ancestors 'none'`, `Cross-Origin-Opener-Policy: same-origin`, `X-Content-Type-Options: nosniff` and `Referrer-Policy: no-referrer`. A policy inside the page cannot forbid framing, so the page also refuses to make a code inside a frame;
- turn off every host feature that rewrites HTML or adds scripts, such as minifying, analytics or email obfuscation. Any change breaks the published hash, and the page's own policy then stops its script, so it makes no code.

The host may also send `X-Frame-Options: DENY`, for browsers older than `frame-ancestors`, and `Cache-Control: no-store`.

Nothing in this repository checks the host. Before each release, the vendor runs `curl -sI <page URL>`, confirms the five required headers above, and checks `curl -s <page URL> | sha256sum` against the published hash.

## Getting started

Once the install is claimed, its first system administrator sees **Getting started** at the top of the overview. It lists what a new install still needs, in this order, each with a link to where it is done:

1. Organization details: the name and a contact (Settings → Organization → Details).
2. Records time zone: confirmed or changed (Settings → Organization → Records time zone).
3. Email sending: a Resend key saved in the app whose test email was accepted (Settings → System → Email sending). The deployment's `RESEND_*` variables do not count, and a saved key that cannot be read says "The saved email key cannot be read. Enter it again."
4. Privacy notice and terms of use: both published (Settings → Organization → Privacy and terms).
5. First Flight Program: until there is one, the first-aircraft step says "Create a Flight Program first".
6. People and permission groups: an active account holds a group in a Flight Program.
7. First aircraft: an aircraft in the active Flight Program with no setup gaps (Aircraft setup).
8. Off-site backups: a fresh copy. Until then the step is waiting, not a task, because the vendor runs backups.

Each step is checked from the install's facts when the list opens: when the overview or Settings is opened, when the device reconnects, and after each hide or show. Nothing is ticked off and stored, so a step shows as done only if the server reported it done when the list was read. A change saved elsewhere, for example in another Settings block on the same page, shows the next time the list opens. If the facts cannot be read, the overview shows no card, and Settings shows the error with **Try again**. Only system administrators read the facts, and they never include a key or the organization's contact person. Offline there is no list, and Settings says "Connect to check setup progress."

**Hide** takes the list off the overview for every administrator of the install, and asks first while steps are open. Settings → Organization → Getting started always lists the steps, with **Show on the overview** or **Hide from the overview**. Each choice is a new version with its own change-log row (`gettingStarted.hidden` or `gettingStarted.shown`).

## Opening setup again

When the code is lost, or its 7 days pass unclaimed, the customer makes a new code and sends its fingerprint, and the deploy step runs First-time setup again with it. The earlier code stops working at once, and the new code has its own hourly allowance of attempts. Running First-time setup again with the same fingerprint gives that code another 7 days, but keeps the attempts it has spent in the current clock hour: the allowance belongs to the code.

If "Too many attempts" keeps appearing although nobody on the customer's side typed a wrong code, someone else knows the code's first 15 characters. Make a new code: reopening with the same fingerprint keeps the spent allowance.

Opening setup is refused once the install has any account or a code was claimed: "This install already has accounts; setup stays closed." From then on, a system administrator creates accounts in the app.

## An install claimed by someone else

The customer tries their code and sees "This install is already set up. Sign in." although nobody on their side claimed it. Treat it as an incident:

1. Do not use the install. Whoever claimed it is its system administrator, and the customer's code can no longer open it.
2. Someone with access to the install's Convex dashboard reads the `setupCode` row and the `setupCode.claimed` change-log row: when the claim happened, which account it created and how many wrong codes were tried first.
3. No records exist yet, so the vendor gives the install a fresh Convex deployment instead of repairing this one. The customer makes a new code, and First-time setup opens setup on the new deployment with its fingerprint.
4. Find how the code leaked before the new one is made. Anyone holding a code, or five of its first 15 characters together with the fingerprint, can claim an open install.
