---
status: accepted
date: 2026-12-03
---

# Install identity: the organization record, public branding and public images

Each customer runs its own install ([ADR-0016](0016-one-release-for-every-install-and-a-staging-install.md)), and until now its name and icons were deploy values the vendor set. Customers now set their organization's details and the install's look in the app, as append-only settings ([ADR-0017](0017-install-wide-settings-as-append-only-versions.md)). Part of that look must show before anyone signs in: the sign-in screen, the page title, the web app manifest and the icons. That page has no session, so whatever it shows is readable by anyone who knows the install's address. The organization record also holds a contact person, a certificate number and an address, which are not for the public, and the app's records are safety-critical, so a slow or broken Convex must never stop the page before sign-in from loading.

## Decision

- **One organization record per install.** It holds the name, an optional short name, a postal address with an optional contact person, a website and an optional operator certificate number. Only system administrators read the whole record. Every signed-in role reads its identity through the install profile, without the contact person's name, email or phone. The certificate number shows only when set, and only to signed-in members: on the records package, the status sheet and the `/about` page.
- **The public sees an allow-list, nothing more.** `GET /public/v1/branding` (`convex/publicHttp.ts`) answers anyone with `{ schemaVersion, name?, shortName?, accent, logo?, icons?, aircraftPhoto? }`, each image as `{ version }`. `publicBrandingOf` in `src/domain/branding.ts` builds it field by field, and the strict `publicBrandingSchema` refuses any other field, on the server before it answers and in the Worker when it reads. It never carries the address, the contact person, the website, the certificate number, an icon set's source, who saved a version or why, or anything about the caller. A damaged stored row answers that setting's defaults and never its payload. Convex sends `Cache-Control: no-store`, so the Worker's edge cache is the only cache. [CONTEXT.md](../../CONTEXT.md) invariant 2 names the route.
- **The Worker keeps a last good copy and falls back to its variables.** This and the image rules below are decided here and built with the Worker's branding read and the image uploads that follow the route. It reads the route with a 1.5 s limit, keeps an answer fresh at the edge for 60 s and as the last good copy for 7 days, and serves the branding fields in `/config.json`, the manifest and the icons. When Convex fails, hangs or answers something the schema refuses, it uses the last good copy; with none, or after 7 days, it uses the deploy's variables. The page before sign-in therefore always loads, at worst with the name the install was deployed with.
- **Public images are typed, versioned and removable.** The logo, the icon set and the default aircraft photo are PNG or WebP within fixed sizes; SVG is refused everywhere. Each is named by the first 16 hex digits of its SHA-256 and served typed as an image with `nosniff` and `default-src 'none'`, cached for 5 minutes, never as `immutable`. A system administrator may remove a replaced image, for example a photo showing a person: the file is deleted, the settings history keeps a "removed" marker, and the change log records who, when and why. Removal is refused while the image is in use. Afterwards Convex answers 404 for it, and the Worker serves only the current version.

## Consequences

- **Adding a public field is a reviewed widening.** It takes the field in `publicBrandingSchema` and `publicBrandingOf`, the route's tests (which list the allow-list and search the body for every private value) and a change to this decision. Anything about a person stays off the route.
- **A field the Worker does not know makes the whole answer invalid** to that Worker, which then keeps its last good copy. A new field therefore ships in the Worker's schema before Convex sends it, or with a new `schemaVersion`.
- **The name before sign-in can lag** a save by up to a minute while the edge copy is fresh, and by up to 7 days while Convex is unreachable.
- **Copies already outside the install stay.** Removing an image deletes the install's file; copies already on devices or in saved PDFs stay where they are, and the Look settings say so.
- **The route takes no credential and reads nothing from the request.** Every caller gets the same body, so it reveals only what anyone opening the app's address would see.

## Considered options

- **Branding in deploy variables only**, as before: rejected; every rename or new logo would take a vendor deploy.
- **The page before sign-in calls a public Convex query directly**: rejected; it would load the Convex client before sign-in and fail with Convex, and `/config.json` already carries the install's branding.
- **The install profile, public**: rejected; it holds the organization's identity for signed-in roles and is decided field by field, and the page before sign-in needs far less.
- **Images deleted with no trace, or kept forever**: rejected; the first loses the record of what was shown, and the second leaves no way to take down a photo that should not be public.
- **An allow-listed public route, a Worker with a last good copy and variable fallback, and typed, removable public images**: chosen.
