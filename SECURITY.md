<!-- The public copy is public/.well-known/security-policy.txt: change both together. -->

# Security policy

Each install replaces the contact address and the web address below.

This service keeps aircraft maintenance records. We welcome reports of security
weaknesses and handle them in confidence.

## Report a vulnerability

Email **security@example.com** with "Security" in the subject. Please
don't report it in a public issue, post or pull request.

Include:

- what is affected (a page, an address or a function) and the weakness;
- the steps to reproduce it, with any proof of concept;
- the impact you expect, and what you were able to reach;
- when you tested;
- how to reach you, and whether you want to be credited.

## What to expect

- We acknowledge your report within **3 business days**.
- We triage it within **10 business days**: we confirm or decline it and tell
  you the next step.
- We keep you informed until it is fixed, and credit you if you wish. This is
  not a paid bounty programme.

## Scope

In scope: the web app at <https://app.example.com> and its Convex
backend (the functions, sign-in and file storage the app uses).

When a system administrator switches on Ask AI, the app sends each question,
and the record text needed to answer it, to the provider the organisation
chose, with a key the organisation owns. How the app seals that key, where it
sends it and what it sends are in scope; the provider's own service is not.

When a system administrator switches on AI tool connections, the backend also
answers `POST /mcp` on its HTTP actions address, read only, to an AI tool that
presents a personal access token (`amr_pat_`) a person made in Settings. The
route and its controls are in scope: the token check (only a hash is stored),
the refusal of browser requests, the size and rate limits, the revocation when
an account is disabled, reset or changes its password, the switch, and what a
token may read, which must be no more than its owner sees in the Flight
Program they have selected. A token that works after it is revoked or while
the switch is off, one that reads another Flight Program's records or writes
anything, or one that reaches a log or an error is a vulnerability. What an
AI tool or its provider does with the answers is not in scope.

Out of scope:

- denial of service;
- social engineering of our members, staff or providers;
- physical attacks;
- automated scanning that degrades the service;
- third-party services, such as Convex, Cloudflare, GitHub, Resend, an Ask AI
  provider or an AI tool someone connects: report those to the provider.

## Testing rules

- Test only with accounts you own or were given for testing.
- Do not access, change or delete other users' data. If you reach it by
  accident, stop, keep no copy, and tell us what you saw.
- Use no more data or requests than you need to show the problem.

## Safe harbour

If you follow this policy in good faith, we consider your research authorised,
we will not take legal action against you for it, and we will say so if anyone
else does. Good faith means you keep to the rules above, avoid harm to people's
privacy and to the service, and give us time to fix the problem.

## Coordinated disclosure

Keep the details private until a fix is released or 90 days have passed since
your report, whichever is sooner. We will agree the publication date with you.
