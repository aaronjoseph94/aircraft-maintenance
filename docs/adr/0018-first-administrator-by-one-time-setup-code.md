---
status: accepted
date: 2026-12-02
---

# The first administrator is created with a one-time setup code

> Supersedes in part [ADR-0002](0002-administrator-provisioned-accounts.md): its clause "the first administrator is bootstrapped through an internal function". There is still no public sign-up and no self-service reset, and administrators make every later account.

Until now the vendor chose the first administrator's password and held it as the GitHub secret `FIRST_ADMIN_PASSWORD`, and `admin:bootstrap` checked for no users in one call and created the account in another. Sold one install per customer, the vendor should never hold a credential that makes an administrator on a customer's install. So the customer now creates their own first administrator on a public screen, `/setup`, with a code only they have seen. That makes `setupCode.claim` the product's first public function that creates an account, and an administrator at that, so every choice below starts from the attacker's view.

## Decision

- **The customer makes the code; the vendor gets its fingerprint.** A generator page makes the code in the customer's browser (`crypto.getRandomValues`) and shows its fingerprint. The vendor passes the fingerprint to First-time setup, which runs `setupCode:open`. Nothing the vendor holds can claim the install.
- **The code.** 25 Crockford base32 characters (125 bits), shown in five groups. The first 15 characters are the **selector** (75 bits) and the last 10 the **verifier** (50 bits). The fingerprint is `sc1.<SHA-256("selector|" + selector)>.<SHA-256("code|" + code)>`, each digest in unpadded base64url. A fast hash is enough: the code is 125 random bits, and slow hashing is for passwords people choose. The rules are in `src/domain/setupCode.ts`.
- **Setup is open for 7 days.** `setupCode:open`, an internal mutation run by the deploy step, refuses once any account exists or a code was claimed. Otherwise it replaces any pending code, starts the window and the attempt count again, and writes `setupCode.opened` as actor `"deploy"`, with `{ expiresAt, replacedPending }`.
- **One claim, one transaction.** `setupCode:claim({ code, name, email, password })` is a public mutation that takes no session. In order, it:
  1. checks the account and the password (ADR-0009): a refusal throws, and nothing is written;
  2. answers `closed` when any account exists or a code was claimed;
  3. answers `waiting` when no unexpired code is pending;
  4. hashes the typed code with `crypto.subtle` inside the mutation, and answers `invalid` without writing when the selector's digest does not match. A code longer than 64 characters, or one that does not read as a code, is `invalid` without being hashed;
  5. spends one of the selector's 5 attempts this clock hour (`rateLimits`, key `setup-code:<selector digest>`). Once they are spent it throws "Too many attempts with this setup code. Try again within the hour.", which loses nothing, as nothing is written yet;
  6. when the code's digest does not match, adds one to `failedAttempts` and **returns** `invalid`, because a throw would roll the count back;
  7. creates the account through the auth library's own store, as a nested mutation in the same transaction: active, a system administrator, in no permission group;
  8. deletes the digests, sets `claimedAt` and `claimedBy`, and writes `user.created` (the account as its own actor) and `setupCode.claimed` with `{ failedAttempts, openedAt }`.

  Digests are compared in constant time (`sameDigest`). Convex runs each mutation as one serializable transaction, so of two claims racing, the second finds the install closed.

- **`setupCode:status`**, a public query, answers `ready`, `open` or `waiting`, so the sign-in screen can offer setup.
- **No function takes digests.** Whoever reads the stored ones (with a deploy key, in the dashboard or in a backup) still needs the code to claim.
- **Both platform questions are settled.** `crypto.subtle.digest` runs in Convex mutations, and the auth library's account creation is safe to call from the public claim; both were checked on the pinned packages and the local backend. No pure-JavaScript hash is added.

## Strength

Someone holding the fingerprint can search for the code offline. With _s_ the number of selector characters they already know, in any positions, that costs about **2^(75 − 5s) + 2^50** SHA-256 operations: first the rest of the selector against its digest, then the verifier against the code's. The times assume one GPU at 2×10^10 hashes a second, worst case; half that is enough on average.

| Selector characters known | Work | One GPU                                           |
| ------------------------- | ---- | ------------------------------------------------- |
| 0 (the fingerprint only)  | 2^75 | about 60,000 years                                |
| 1                         | 2^70 | about 1,900 years                                 |
| 2                         | 2^65 | about 59 years                                    |
| 3                         | 2^60 | about 1.8 years (a week on about 100 rented GPUs) |
| 4                         | 2^55 | about 22 days                                     |
| 5                         | 2^51 | about 31 hours                                    |
| 10 to 15                  | 2^50 | about 16 hours                                    |

- **The precondition is holding the fingerprint.** Only the vendor, who receives it and passes it to First-time setup, and the install, in its stored digests until the claim deletes them, hold it. Without it, the only attack is online guessing (threat 1).
- **Every part of the code is secret.** Any five characters of the selector bring the search down to a GPU-day or two, well within the 7 days and past the attempt limit; three bring it under two GPU-years. The generator page and the install guide must say never to share or show any part of the code.
- **With N installs open at once,** one search for any of their selectors costs 2^75/N. Only the vendor holds many fingerprints.

## Threats

| #   | Threat                                       | Answer                                                                                                                                                                                                                                                                                                                                     |
| --- | -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | Online guessing                              | A wrong selector costs a function call and writes nothing; each guess has a 2^-75 chance. After a selector match, 5 tries an hour at the 50-bit verifier make 840 in 7 days, a chance of about 2^-40                                                                                                                                       |
| 2   | Lockout by spending the attempts             | A wrong selector spends nothing: only someone holding the code's first 15 characters can spend its allowance. The deploy step can open setup again with a new code                                                                                                                                                                         |
| 3   | Two claims at once                           | One serializable transaction reads the users and the row; the other claim answers `closed`                                                                                                                                                                                                                                                 |
| 4   | Filling the database by flooding             | A wrong selector only reads. Floods cost function calls, as sign-in floods already do                                                                                                                                                                                                                                                      |
| 5   | The code leaking from vendor systems         | It is never in them: it is made in the customer's browser, and only the fingerprint reaches the vendor, as a workflow input. The code is never in a URL, and error reports drop form values                                                                                                                                                |
| 6   | A deploy-key holder                          | No function takes digests, so stored ones cannot be replayed. A holder can open setup with their own fingerprint; the customer's code then fails, and the `setupCode.opened` rows show it. A deploy key can push any code, so this is detection, not prevention ([ADR-0005](0005-audit-log-protection-by-access-and-backups.md)'s posture) |
| 7   | Reopening after the claim                    | `open` and `claim` refuse once an account exists or `claimedAt` is set; `claimedAt` keeps setup closed even when every account is deleted                                                                                                                                                                                                  |
| 8   | A stolen code claimed first                  | It works once. The customer sees "already set up", and the install gets a fresh Convex deployment and a new fingerprint (`docs/install-setup.md`); `setupCode.claimed` gives the time and the failed attempts                                                                                                                              |
| 9   | `status` shows an unclaimed install          | Accepted for the 7-day window; the install guide tells the customer to claim straight after the deploy                                                                                                                                                                                                                                     |
| 10  | Phishing                                     | The install guide tells the customer to enter the code only at their install's own address                                                                                                                                                                                                                                                 |
| 11  | A weak password, oversized arguments, timing | ADR-0009's rules run on the server before anything is written; a code longer than 64 characters is refused without being hashed; digests are compared in constant time. Timing shows at most whether the 75-bit selector matched                                                                                                           |
| 12  | An offline search of the fingerprint         | See **Strength**: 2^75 from the fingerprint alone                                                                                                                                                                                                                                                                                          |
| 13  | A login left with the email but no user      | Refused with the uniform "This email cannot be used for a new account" whether or not its password matches, so the answer never tells which; the login is never adopted                                                                                                                                                                    |
| 14  | A library upgrade changes account creation   | The convex-test suite pins the new administrator's profile and that they can sign in                                                                                                                                                                                                                                                       |

`convex/setupCode.test.ts` pins every line that code can enforce.

## Consequences

- CONTEXT.md invariant 2 names `setupCode.status` and `setupCode.claim`, beside the sign-in endpoints, as public functions without a session.
- The internal bootstrap and `FIRST_ADMIN_PASSWORD` go only together with, or after, the setup screen, so a new install always has a way to its first administrator.
- Running First-time setup again reopens setup while the install has no account, and is refused after.
- An install claimed by someone else gets a fresh Convex deployment and a new fingerprint: no records exist yet.
- The attempt counter's `rateLimits` row keeps the selector's digest as its key after the claim. It matches nothing once the code is claimed or replaced.
- Break-glass recovery is unchanged: this path makes only the first administrator, and only on an install with no account.

## Considered options

- **First-time setup makes the code in Convex and prints it in the run summary**: rejected. Anyone who can read the repository's Actions runs sees it, it travels by email, and the vendor holds an administrator-making code for 7 days.
- **The customer makes the code in their browser, and the vendor gets only its fingerprint**: chosen.
- **The customer runs an internal function in their own Convex dashboard**: rejected. The deploy step could no longer open setup again, customers would need the function runner, and later automation could not do it for them.
- **A 50-bit selector and a 75-bit verifier**: rejected. The selector's digest is in the fingerprint, and 50 bits fall offline in about a GPU-day, so anyone holding the fingerprint could spend the attempts and block the claim. That split kept about 75 bits after a leak of up to 10 leading characters; the chosen one gives that up for a selector no one can search for.
- **Slow hashing (scrypt) for the code**: not needed for 125 random bits, and the generator page needs only Web Crypto.
- **A vetted pure-JavaScript SHA-256 as a fallback**: not needed, since Web Crypto runs in mutations.
