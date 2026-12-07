---
status: accepted; superseded in part by ADR-0015; amended 2026-12-06 (own password change)
date: 2026-11-02
---

# Every user keeps a password; Google and Microsoft sign-in are offered alongside it

> Superseded in part by [ADR-0015](0015-remove-google-and-microsoft-sign-in.md): Google and Microsoft sign-in were removed. The password rules, the sign-in log, the session lifetime and the library version below still stand.

Every account, administrator-created as before (ADR-0002), signs in with an **email and password**. Users may also sign in with a **Google or Microsoft account** whose email matches their account. Single sign-on is a convenience and a route to a second factor, not a replacement: not every program has a Google Workspace or Microsoft 365 tenant holding all its pilots and mechanics, so a password must remain the method that always works. One-time email codes are not used.

## Rules

- **Existing accounts only.** A Google or Microsoft identity is attached to a user only when an account with that exact email already exists; otherwise sign-in is refused with "Accounts are managed by your administrator." No account is ever created by single sign-on.
- **Only verified email links.** Google sign-ins must carry `email_verified = true`. Microsoft sign-ins are accepted from personal Microsoft accounts, or from work accounts whose email is domain-verified (`xms_edov`); Microsoft's plain `email` claim is not trusted. After the first successful link, the identity is matched by the provider's account id, never by email again.
- **Any Google or Microsoft account** with a matching verified email is allowed. A program with its own Workspace or Microsoft 365 tenant may restrict sign-in to that domain or tenant.
- **Administrators see and can remove** a user's linked Google or Microsoft identities. Disabling a user blocks every method.
- **Second factor**: the app offers none of its own; `@convex-dev/auth` has no multi-factor support. A user who signs in with Google or Microsoft gets that provider's two-step verification, if it is turned on. An install that needs a second factor for everyone adds it in front of the app, for example at the identity or edge layer. Revisit when the library ships passkeys or authenticator codes.
- **Passwords**: at least 15 characters with no composition rules, checked against a list of common passwords, following NIST SP 800-63B for a password used as a single factor. Existing shorter passwords are accepted until the user's next administrator reset.
- **Sign-in log**: successful sign-ins (with method) and refused single-sign-on attempts are written to the change log.
- **Session lifetime** stays at 7 days, matching the offline window.
- **Library version**: `@convex-dev/auth` is upgraded to 0.0.96 or later before launch (fixes advisory GHSA-579h-4cfp-fh53).

## Consequences

- The app has no second factor of its own, so a password-only user signs in with one factor unless the install adds a second in front of the app. That limit fits the app's role: it is a status-record system, not the signed maintenance record (ADR-0004), and every write is attributed and logged (ADR-0005).
- Microsoft sign-in has an open library issue (convex-auth #457, PKCE) that may block it; it is tested early, and Google ships alone if Microsoft is blocked.
- The Google consent screen shows the `*.convex.site` callback domain unless a custom domain is set up.

## Considered options

- **Single sign-on only, with passwords only for emergency administrator access**: rejected; not every program can put every user in one tenant.
- **Hosted identity provider (Clerk, WorkOS, Better Auth)** for built-in multi-factor: deferred; it moves users out of Convex and conflicts with ADR-0001's keep-it-in-app choice.
- **Home-built authenticator codes**: rejected; building multi-factor on a beta library is riskier than relying on Google and Microsoft.
- **Link by explicit "connect your Google account" step while signed in with a password**: the fallback if verified-email linking proves unreliable for Microsoft work accounts.

## Amendment, 2026-12-06: people change their own password

Any signed-in person can change their own password under Settings → My account, with their current password. Until now only a system administrator could set one, in Administration → Users or by the break-glass reset. The Passwords rule above, including its 15-character minimum, now also applies to a person's own change, and "until the user's next administrator reset" reads "until the user's next password change".

- **One mutation over `setPasswordInStore`.** The sign-in library's store still sets a password only for a signed-in system administrator ("A password is set only by a system administrator in Administration."); that guard is unchanged. `changeMyPassword` checks the current password with the library's own account check, then calls one internal mutation that sets the new password through `setPasswordInStore`, ends the other sessions, forgets the alerted devices, clears the failed-sign-in count and writes the `user.password_changed` change-log row. They succeed or fail together: if the log write fails, the old password and every session stay. The audited [break-glass reset](../runbooks/break-glass-admin.md#reset-with-the-deploy-key) reaches the store the same way.
- **Only your own.** The action takes no user id; the account is the signed-in session's. The mutation refuses any caller who is not that user on that session.
- **The current password counts.** A wrong one spends an attempt of the same per-account limit as sign-in (10 an hour), and at the limit the change is refused even with the right password. A new password equal to the current one, or one the rules refuse, is refused before any attempt is spent, and so is a current password over 1,024 UTF-16 units, which is refused as wrong without being hashed (sign-in never applied the 128-character rule, so an older password may be longer than it).
- **What ends.** Every other session and its refresh tokens; the one in use stays. Every device alerted on the account is forgotten, this one included, until the person switches alerts on again.
- **Online only.** A password is never queued: the offline outbox holds flights and discrepancies only. The local demo has no real passwords and refuses.
- **A forgotten password** is still reset by a system administrator, and by break-glass when no administrator can. There is still no self-service reset by email (ADR-0002).
