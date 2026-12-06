---
status: accepted
date: 2026-12-06
---

# Maintenance may override a grounded aircraft, and the program is told

Until now only a Flight Program administrator (or a system administrator) could override the [dispatch gate](../../GLOSSARY.md) and log a flight on a grounded aircraft. The owner decided to widen this: in a small mission program the person who inspects the aircraft is often the one who flies it, and making them wait for an administrator to type a reason adds no safety. What adds safety is that the override is recorded and that others in the program see it.

## Decision

- **Who may override:** anyone with **maintenance** permission on that aircraft, in its Flight Program, plus program and system administrators as before (`canOverrideDispatch` in `src/domain/aircraftStatus.ts`). Logging the flight still needs flight permission on the aircraft, so a pilot who also holds maintenance qualifies, while a maintenance-only member is told of overrides but cannot log one. A user with flight permission only does not: the form shows the grounding items, no reason field, and "Maintenance or an administrator must resolve, defer or override these." The server runs the same rule in the outbox submission (`src/domain/flightSubmission.ts` calls `dispatchGate`) and refuses anyone else with "Only maintenance for this aircraft or a Flight Program administrator can override a grounded aircraft."
- **What is recorded (append-only):** the flight keeps the override: who, their name, when, the reason (10–1000 characters), and the grounding items at that moment. The change log keeps its existing `flight.dispatch_override` row with the same values, now named **Grounding overridden** in Change history, so the aircraft's history shows it; the stored action is unchanged. The flight log shows a **Grounding overridden** pill, and the flight's card shows the whole record.
- **The override resolves nothing.** The overdue inspection, past-due component or open report stays as it was, and the aircraft stays grounded for the next flight.
- **Who is told:** a `grounding-override` alert (For review) to the program's administrators and everyone with maintenance on that aircraft, except the person who overrode. It shows under the bell for 7 days and is listed once in the daily digest; its key is the flight, so it is never listed twice. It is not an urgent alert: no immediate email or push.

## Why this is safe enough

- The pilot in command stays directly responsible for, and the final authority on, the operation of the aircraft (14 CFR 91.3), and may not fly it unless it is in an airworthy condition (14 CFR 91.7). The override does not move that responsibility; it records the person's judgement and reason where everyone can read them.
- The people best placed to question the decision, the administrators and maintenance, are told under the bell at once and in the next daily digest, and the Change history Summary lists every override for the weekly review.

## Consequences

- More people can release a grounded aircraft. Who they are is set by permission groups, so an administrator who wants fewer gives fewer people maintenance on that aircraft.
- An override recorded before this change has no grounding items stored; the flight still shows who, when and why.
- Offline, the device applies the same rule from its last copy; the server checks again when the entry syncs, so a permission removed in the meantime, a disabled account or an ended session still refuses it, and the entry stays in the Sync center with the message.

## Considered options

- **Administrators only (as before):** rejected by the owner. It blocks a mechanic-pilot from flying an aircraft they have just inspected themselves.
- **Anyone who may log flights:** rejected. A pilot without maintenance access has not inspected the aircraft and cannot judge the items.
- **An urgent alert:** rejected. The flight has already been decided and logged; the digest and the bell are enough, and urgent emails are capped per day ([ADR-0012](0012-urgent-alerts-by-web-push-and-immediate-email.md)).
- **A second change-log row for the aircraft:** rejected. The existing row already carries the aircraft and every value; naming it plainly gives the same history without two entries for one event.
