# Flight tracking

> **In short:** flight tracking shows where an aircraft was last reported and where a finished flight went, from a paid tracking service the customer chooses: FlightAware AeroAPI, AirNav Radar or Flightradar24 (positions only). It is **off** until a system administrator enters the customer's key and switches it on. Nothing polls: every paid call starts from a person's request, under a monthly budget. Why it works this way: [ADR-0021](adr/0021-flight-tracking-and-flightradar24-positions-only.md).

Tracking is a cross-check, never the record. It never changes a logged flight: logged times, Hobbs and tach stay the pilot's entries, and the flight log and logbook remain the record (14 CFR 91.417).

## What it shows

- **An aircraft's last reported position:** when it was reported ("Last seen 3 min ago"), altitude, ground speed and heading when the provider gives them, and its coordinates (such as "39.9088° N, 105.1172° W") on the chosen aircraft's card. Nothing refreshes itself.
- **A finished flight's route:** every provider flight of the aircraft that departs inside the logged flight's window, as legs in flown order with their airports and times. The window runs from 2 hours before the logged start to 2 hours after the start plus the longest meter span (6 hours when no meter moved, 24 hours at most). Of more than 6 matching flights, the 6 departing nearest the logged start are kept. Routes can be looked up for accepted flights only, within 7 days of the flight.
- **Its provider's credit**, where the provider asks for one: "Positions: Flightradar24" beside every Flightradar24 position.
- **No map.** A basemap would load tiles from a third party in every viewer's browser, which the install's Content Security Policy forbids. Positions and routes show as text and tables.

The aircraft is found by its **registration** (N-number), not a call sign.

| Screen                                  | What                                                                         | Guide                                                   |
| --------------------------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------- |
| Flight tracking (menu: Fly → Track)     | The counts, **Refresh positions**, **All aircraft** and the list of aircraft | [Flight tracking](wiki/Flight-Tracking.md)              |
| Aircraft and Flight plans               | **Track flight**, which opens Flight tracking on that aircraft               | [Flight tracking](wiki/Flight-Tracking.md#track-flight) |
| Flight log                              | **Show route** on each accepted flight                                       | [Flight tracking](wiki/Flight-Tracking.md#show-route)   |
| Settings → System → **Flight tracking** | On or off, provider, API key and the monthly budget in US dollars            | [Settings](wiki/Settings.md#flight-tracking)            |

## Who may do what

- **See tracking:** a system administrator, or a member whose group in the active Flight Program covers the aircraft with `read` and **See flight tracking**, or is a Flight Program administrator group. Of the default groups only Program managers see it; an administrator ticks the permission on any other group. Owner groups cannot hold it, a retired board group grants nothing, and the owner portal shows no tracking.
- **Refresh positions:** asks only about aircraft the person may track in the active Flight Program (any of them for a system administrator), at most 10 at a time, the never-seen and longest-unseen first. The server refuses the whole request, before spending, if any aircraft is not the person's to track.
- **All aircraft:** lists stored positions only and never calls a provider, so it costs nothing. A member sees the aircraft their own groups may read with **See flight tracking** (a Flight Program administrator group counts), in every Flight Program they belong to; a system administrator sees every aircraft in a Flight Program. Each row carries the registration, model, Flight Program and last position, without ids.
- **Settings and keys:** system administrators only.

## Cost

Every paid call is admitted by the server in one transaction:

- **Free for 5 minutes.** A position looked up in the last 5 minutes is served to anyone without a call.
- **Monthly budget**, one dollar figure a system administrator sets under Settings → System → Flight tracking: more than $0 and at most **$200** a month, in whole cents, **$50** until it is set ([ADR-0023](adr/0023-flight-tracking-cap-set-in-settings.md)). It is stored as the cap (`monthlyCapUsd`) and as the budget in the provider's own unit: the same dollars for a dollar plan, and for a credit plan the whole credits the figure buys, rounded down so the budget is never worth more than the cap (`budgetForCap`). Choosing another provider keeps the figure and works the budget out again in that provider's unit. A warning shows at 80%; at 100% lookups stop until the month turns. Lowering the figure below what the month has spent stops further paid lookups the same way, and raising it admits the next one.
- **An equal share per Flight Program**, so one program cannot spend another's.
- **Per person:** one lookup a minute and 30 a day; a Refresh positions press counts once.
- **Per aircraft:** one lookup at a time.
- A failed call is refunded only when the provider certainly did not bill it.

Prices are the providers' published list prices as of December 2026. They are kept with the settings and checked by the server. The Settings panel does not edit them: it sends the saved prices back unchanged. The server still accepts a price table from a system administrator's own API client, because it does not tell that client from the form; the change is audited, with the whole table before and after in the change log. The server accepts any price that leaves every call worth at least a millionth of a dollar, so a near-zero price per credit makes the dollar budget meaningless for that provider's credits. A provider's plan fees are not counted against the budget, so pick a plan that fits it.

## Providers

| Provider            | Serves            | Host                        | Notes                                                                                                                   |
| ------------------- | ----------------- | --------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| FlightAware AeroAPI | Positions, routes | `aeroapi.flightaware.com`   | Billed per result set; business use needs the Standard plan ($100 monthly minimum)                                      |
| AirNav Radar        | Positions, routes | `api.radarbox.com`          | Monthly credit packs, no rollover; from $119.95 for 10,000 (unconfirmed)                                                |
| Flightradar24       | Positions only    | `fr24api.flightradar24.com` | Explorer: $9 a month, 30,000 credits, 8 per position; up to 15 aircraft per call; kept 30 days at most; always credited |

Plans as the providers published them in December 2026; check them before choosing one. Plans and sign-up: [FlightAware](https://www.flightaware.com/commercial/aeroapi/), [AirNav Radar](https://www.airnavradar.com/api) and [Flightradar24](https://fr24api.flightradar24.com/subscriptions-and-credits). The app itself calls providers from the server alone.

The server calls only these hosts and refuses a redirect. Each call has a 10-second limit and a 4 MB answer limit, and its answer is schema-checked: a coordinate that is not a number or is out of range is read as no position. Provider text is never shown as markup.

**Flightradar24 serves positions only.** With it active, Show route answers "Routes can't be looked up with the current tracking provider." before anything is spent; routes already stored from the other providers stay readable.

## Keys and what is recorded

- A key is typed once into the **API key** field under Settings → System → Flight tracking and saved with the settings (the key first, then the settings), sealed as the install seals its other secrets, and never shown again. It is read only by the server when it calls the provider, and is never in the change log, an error message, a device's offline copy or a backup.
- The change log records each settings change (on or off, provider, budget, the dollar cap, and the prices when they change) with the values before and after, and each key replacement, with who and when, never the key.
- Lookups write no record. The position cache keeps each aircraft's last lookup and the last position found; stored routes are appended and never edited.
- **Positions stay off devices and out of backups, whatever the provider.** The device's offline copy keeps no position (the screen shows none offline), and the nightly backup clears every cached position from every copy, encrypted or not, keeping the rows ([backup runbook](runbooks/backup-restore.md)). This is stricter than Flightradar24's terms require; keeping FlightAware and AirNav positions in backups is a one-word change to the backup's filter if the owner prefers it ([ADR-0021](adr/0021-flight-tracking-and-flightradar24-positions-only.md)).

## Privacy and retention

- **Flightradar24's 30 days.** Its positions are kept only in the position cache. The daily "Tracking storage limit sweep" (`convex/trackingRetention.ts`, run by `convex/crons.ts`) clears each one 29 days after it arrived, a day early so none outlives 30 days between runs, and keeps the row with its lookup time. The snapshot and All aircraft also withhold a position once it reaches 30 days, so a missed sweep never shows one past the limit.
- **Offline:** the Flight tracking screen says "Flight tracking needs a connection" and lists nothing, so nothing stale is shown as live.

## In the demo

The demo starts with tracking off. A system administrator switches it on with any well-formed key, which is checked and dropped. Its provider is fake: no request leaves the browser, and its positions and routes are made up.

## Code

Rules in `src/domain/tracking.ts`, who sees what in `src/domain/trackingAccess.ts`, the providers in `src/domain/trackingProviders.ts` with one adapter each (`trackingFlightAware.ts`, `trackingAirNav.ts`, `trackingFlightradar24.ts`, sharing `trackingAdapter.ts`), the screen's list rules in `src/domain/fleetTracking.ts`. The server: lookups in `convex/tracking.ts`, admitting each paid call in `convex/trackingBudget.ts`, access checks in `convex/trackingGuards.ts`, the provider call in `convex/trackingFetch.ts`, All aircraft and Refresh positions in `convex/trackingFleet.ts`, settings and keys in `convex/trackingSettings.ts`, the snapshot's tracking part in `convex/trackingSnapshot.ts`, and the storage-limit sweep in `convex/trackingRetention.ts`. The demo's fake provider is `src/data/demoTracking.ts`.
