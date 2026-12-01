---
status: accepted; superseded in part by ADR-0016 (2026-12-01)
date: 2026-11-02
---

# Convex Pro; one project holding production, previews and restore rehearsals

> Superseded in part by [ADR-0016](0016-one-release-for-every-install-and-a-staging-install.md): the vendor now runs a long-lived staging install, so "Separate long-lived staging project: not needed now" no longer holds for the vendor. Customer installs still need no staging, and the rest of this decision stands.

Each install runs on Convex Cloud **Pro**, about US$25 a month per developer seat (check Convex's current pricing). Pro is what makes the other hardening decisions possible: scheduled daily backups (ADR-0008), preview deployments for per-change testing (release process), log streams and alerting integrations (monitoring), and 50 GB of monthly egress for the nightly off-site export. The number of seats, and so of people who deploy and administer Convex, is the install's choice; pilots, mechanics and administrators of the app are app users, not Convex members, and cost nothing.

## Topology

- **One Convex project** per install, and one production deployment: installs never share a deployment.
- **Production deployment**: the only one holding real records.
- **Each seat holder's development deployment** for day-to-day work.
- **Preview deployments** (Pro) created per change by CI and deleted after 14 days. These serve as staging; the release-process decision settles how they are used.
- **Restore rehearsals** import a production backup into a short-lived preview deployment (or, if a preview deployment refuses the import, a second free project used only for rehearsals). Real data must never be imported into a deployment anyone else can sign in to.

## Consequences

- **ADR-0005's two-administrator rule**: that decision limits production dashboard access to _two_ named administrators, so an install that adopts it needs at least two seats.
- The customer's organization, not an individual, should own and pay for the Convex team, so that it owns production.
- Pro's included egress (50 GB a month) bounds the nightly export: dataset plus files, times 30, must stay under it. Revisit when file storage passes about 1.5 GB.

## Considered options

- **Free/Starter plan**: rejected. No scheduled backups, at most two stored backups per deployment, no preview deployments, no log streams.
- **A fixed seat count for every install**: rejected; seats follow who deploys and administers, and ADR-0005's rule sets the minimum for an install that adopts it.
- **Separate long-lived staging project**: not needed now; preview deployments cover it.
