---
status: accepted
date: 2026-12-06
---

# Flight tracking on demand, under a budget, with Flightradar24 as a positions-only provider

> Amended by [ADR-0026](0026-retire-board-view-and-board-groups.md): the board view is retired; a stored board group grants nothing, so its member sees no tracking, and only the owner portal remains of the "owner and board views" below.

> Amended by [ADR-0023](0023-flight-tracking-cap-set-in-settings.md): the monthly budget's dollar limit is a cap a system administrator sets in Settings (up to $200, $50 by default), and the price table is no longer edited there.

The owner asked for flight tracking in the app: where an aircraft is now, where a finished flight went, and one screen that shows where the fleet was last seen. The answers come from paid flight-tracking services. Each install belongs to one customer ([ADR-0016](0016-one-release-for-every-install-and-a-staging-install.md)), so the customer holds the provider account and pays for it, and nothing may spend money or send data to a provider until that customer chooses to. Records here are safety-critical, so tracking must never become, or change, the record.

Three providers are offered: FlightAware AeroAPI, AirNav Radar and Flightradar24. Flightradar24 sells positions by the credit on plans small enough for the budget below and answers up to 15 registrations in one call, but its terms add two rules the others don't have: its data may be kept **30 days at most**, and wherever it is shown it must be **credited to Flightradar24**.

## Decision

- **Off until the customer switches it on.** A system administrator chooses the provider, enters the customer's own key and switches tracking on in Settings → System → Flight tracking. Until then no call is made, nothing is spent, and members see no tracking. Of the default permission groups, only Flight Program administrators see it; an administrator grants **See flight tracking** to any other group.
- **Keys are the customer's and stay on the server.** A key is sealed as the install seals its other secrets, read only by the server when it calls the provider, never sent back to a browser, never written to the change log, an error or a log line, and never kept on a device or in a backup. The change log records that a key was replaced, by whom and when.
- **Every call is made by the server, to fixed hosts.** Only `aeroapi.flightaware.com`, `api.radarbox.com` and `fr24api.flightradar24.com` are called; a redirect is refused. Each call has a 10-second limit and a 4 MB answer limit, and its answer is schema-checked: a coordinate that is not a number or is out of range is read as no position. Provider text is never put into the page as markup.
- **On demand, under a budget.** Nothing polls. A position is looked up when someone asks, and served free to anyone for 5 minutes after. Each paid call is admitted in one transaction against the monthly budget (at most $50 a month, whatever the unit), an equal share for each Flight Program, one lookup per person a minute and 30 a day, and one lookup per aircraft at a time. A failed call is refunded only when the provider certainly did not bill it.
- **Who sees what follows permission groups.** A person sees an aircraft's position and routes only when a group of the active Flight Program covering that aircraft holds `read` and **See flight tracking** (a Flight Program administrator group counts), or they are a system administrator. **Refresh positions** asks only about such aircraft and refuses the whole request, before spending, if any is not. **All aircraft** reads stored positions only and never calls a provider; it lists the aircraft a person's own groups may read with **See flight tracking** (or as Flight Program administrators), every one for a system administrator, with registration, model, Flight Program and last position, and no ids.
- **The Flight tracking screen** sits under Fly → Track. It shows the counts, **Refresh positions**, **All aircraft** and a sortable list of 10 rows a page; the chosen aircraft's card gives its coordinates. **Track flight** on the Aircraft screen and Flight plans opens the screen on that aircraft, and **Show route** on an accepted flight in the Flight log lists its legs and times. Offline, the screen says tracking needs a connection and lists nothing.
- **No map.** A basemap would load tiles, styles and fonts from a third party in every viewer's browser, which the install's strict Content Security Policy forbids and which would tell that third party where each viewer is looking. Positions and routes show as text and tables instead.
- **Flightradar24 serves positions only.** It is never asked for a route. A route lookup while it is active is refused before any reservation or call ("Routes can't be looked up with the current tracking provider."), the budget refuses to reserve a route call for it, and the server refuses to store a route from it. Routes already stored from the other providers still show.
- **One call per batch.** Refresh positions asks Flightradar24 about up to 15 aircraft in one call. Each aircraft is still reserved and refunded on its own, so the budget, the program shares and the holds count as before.
- **Flightradar24 positions are kept at most 30 days.** They live only in the position cache, never in the change log or the stored routes. A daily job clears each one 29 days after it arrived, a day early so none outlives 30 days between runs, and keeps the row with its lookup time.
- **No position stays on a device or in a backup, whatever the provider.** The cache is operational data, not a record. The device's offline copy keeps none, as the screen shows none offline, and the nightly backup clears every cached position from every copy, encrypted or not, keeping the rows. This goes further than Flightradar24's terms, which concern only its own positions; the owner may reverse it for backups by limiting the backup's filter to Flightradar24 again.
- **Flightradar24 positions are always credited.** Wherever one shows, the screen says "Positions: Flightradar24" beside it.

## Consequences

- **Tracking is a cross-check, never the record.** It never changes a logged flight: logged times, Hobbs and tach stay the pilot's entries, and the flight log and logbook remain the record (14 CFR 91.417).
- **Owner and board views show no tracking.** Their reduced snapshots carry none, and owner and board groups cannot hold the permission.
- **With Flightradar24 active, no new routes can be looked up.** Show route still answers, with the refusal; stored routes stay readable.
- **A Flightradar24 position older than 29 days is gone** until someone looks again, and a restore from backup brings the cache back without any position. Nothing else is lost: the cache is not a record.
- **Prices are the providers' published list prices** as of December 2026 and can be edited in Settings. Flightradar24's are 8 credits a position at $0.0003 a credit (Explorer's $9 for 30,000). Its request and answer shapes come from its published API description; confirm its prices, rate limit and storage and credit terms against the customer's plan before switching it on.
- **A person can spend up to 300 position calls a day** through Refresh positions (30 refreshes of 10 aircraft). The monthly budget and the program shares are the limits that hold the ceiling.

## Considered options

- **A map with a hosted basemap:** rejected; it needs third-party requests from every browser and a looser Content Security Policy.
- **All aircraft open to everyone signed in, across programs:** rejected; a person sees only aircraft in programs their groups may read.
- **Tracking in owner and board views:** rejected for now; those views are deliberately reduced.
- **Storing Flightradar24 routes with the others:** rejected; stored routes are appended and kept for good, which breaks the 30-day limit, and deleting from them would edit history.
- **Not storing Flightradar24 positions at all:** rejected; the 5-minute shared cache keeps a second viewer from paying for the same answer.
- **Clearing them only from unencrypted backups:** rejected; encrypted copies are kept 90 days and monthly ones for good ([ADR-0008](0008-daily-backups-off-site-90-days-monthly-forever.md)).
- **Refreshing on a timer while the screen is open:** rejected; it would spend without anyone asking.
