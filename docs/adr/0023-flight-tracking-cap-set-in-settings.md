---
status: accepted
date: 2026-12-06
---

# The flight tracking cap is set in Settings, up to $200

This amends [ADR-0021](0021-flight-tracking-and-flightradar24-positions-only.md), which held the monthly budget's dollar value to no more than $50, a constant in the code, and let the price table be edited in Settings. The system administrator asked to set that dollar limit in Settings instead, so raising or lowering it needs no release, and to leave the providers' prices out of the form.

## Decision

- **The cap is a stored setting** (`monthlyCapUsd`), kept with the tracking settings and saved through the same mutation: system administrators only, the same settings version, and the same `tracking.settings.updated` change-log entry, which now records the cap before and after.
- **$50 by default.** A deployment that never sets it, and settings saved before it existed, keep the $50 cap they were held to (`DEFAULT_TRACKING_CAP_USD`); there is no migration. A form that sends no cap keeps the stored one.
- **At most $200** (`MAX_MONTHLY_CAP_USD` in `src/domain/monthlyCap.ts`), and more than $0, checked on the server: "The monthly tracking cap must be more than $0 and at most $200." The limit is a guard against a typing mistake, not a spending policy.
- **In whole cents,** also checked on the server, so a cap is a figure a person could write on a cheque: "The monthly tracking cap must be in whole cents, such as $12.34." A sub-cent cap such as $0.001 is refused, and the form shows its own wording for the same mistake.
- **The budget's dollar value stays within the cap,** checked on the server as before: "The monthly tracking budget can't be more than $<cap>." The cap is written in whole dollars when it is whole and with cents otherwise ("$50", "$75.50").
- **One dollar figure in the form.** Settings asks for the **Monthly budget (US dollars)** and sends it as the cap. The budget in the provider's own unit follows from it (`budgetForCap`): the same dollars for a dollar plan, and for a credit plan the whole credits the cap buys, rounded down so the budget is never worth more than the cap. Changing provider keeps the figure; the budget is worked out again in the new provider's unit on save, which replaces the reset to a default that ADR-0021's form made.
- **Prices are no longer edited in Settings.** They stay in the stored settings and in the server's checks (a credit plan needs its price per credit, and every call must count at least a millionth of a dollar). A save from the form sends the saved prices back unchanged, and the server keeps the stored prices of any provider a save sends none for. The server rule itself is unchanged: see the last consequence below.
- **The cap rules are shared.** `src/domain/monthlyCap.ts` holds them without reference to tracking, so another paid service can use the same cap and limit.

## What stays as ADR-0021 and the fork built it

- The budget is **metered in the provider's own unit**, and a credit budget is a **whole number of credits**.
- A provider's **billing unit changes only at the start of a month** while it has spend this month.
- **Program shares, the per-person limits, and reserving before the call and refunding after it** work on the budget as before; a failed call is refunded only when the provider certainly did not bill it.
- A billed request that would pass the month's budget is refused with "This month's tracking budget is used up; it resets on 1 <month>."

## Consequences

- A system administrator can now allow up to four times the original spend without a code change. The 80% warning, program shares and per-person limits follow the budget as before.
- Lowering the cap below what the month has already spent is allowed: the budget is lowered with it, tracking refuses further billed requests with the message above, and it resumes when the month turns or the cap is raised. Raising the cap takes effect for the next reservation.
- The cap shows to system administrators only, with the rest of the tracking status. A cap saved by a pilot's or a member's request is refused, whatever the form sent.
- A key and the settings are saved in two steps (the key first, then the settings), each audited. If the settings then fail, the key stays saved and the form says so, in every case: "The key was saved, but the settings were not." comes first, followed by the server's words.
- The form no longer edits prices, but the server still accepts a price table from a system administrator's own API client, which is not limited to what the form sends. Such a change is audited: the `tracking.settings.updated` entry records the whole price table before and after whenever it differs. The server accepts any price that leaves every call worth at least a millionth of a dollar, so a near-zero price per credit makes the dollar cap meaningless for that provider's credits: the budget would count millions of credits that cost almost nothing a credit on paper, and the cap would no longer bound what the provider bills. The shipped prices are the providers' published list prices as of December 2026; changing them is a deliberate act by a system administrator, and the change log is where it is seen.

## Considered options

- **Keep the constant:** rejected. Each change of the cap needed a release.
- **A $1,000 limit:** rejected in favour of $200, closer to the original $50.
- **Keep the price table in the form:** rejected; the budget is the one figure an administrator decides, and a mistyped price weakens the check that holds the budget to the cap.
