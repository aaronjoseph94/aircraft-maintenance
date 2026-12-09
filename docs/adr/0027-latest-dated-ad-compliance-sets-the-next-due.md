---
status: accepted
date: 2026-12-09
---

# Maintenance may correct AD compliance in any order, and the latest-dated entry sets the next due

Recorded AD compliance could only be corrected by a Flight Program administrator, and only if the corrected entry still fitted between the entries before and after it: its date and counters had to lie between its neighbours' and below the aircraft's current totals. Real logbooks do not always read that way. A wrong page copied into the wrong line, an entry typed against the wrong aircraft total, or a date mistyped by a year are the usual errors, and each leaves a wrong entry that the rule would not let anyone fix without first correcting the entries around it. The person who holds the logbook and found the error is usually the mechanic, not an administrator. The records are still append-only ([ADR-0005](0005-audit-log-protection-by-access-and-backups.md)): the question here is only who may add a correction and when the app refuses one.

The next due date and hours of a repeating action came from the entry last in the history. Once a correction can leave entries out of date order, "last recorded" and "latest done" are different entries, and the due must follow the work, not the order the lines were typed.

## Decision

- **Who may correct.** Anyone with maintenance permission on the AD's aircraft in its Flight Program, the same check that records new compliance (`assertADOwner` in `src/domain/airworthiness.ts`). Program administrators hold every permission on their program's aircraft, so they still can. A member without maintenance on that aircraft is refused with "Aircraft maintenance permission required." The Flight Program rules are unchanged: an AD another program holds is "AD not found." to a correction, as it is to new compliance. The administrator-only refusal ("Flight Program administrator permission is required to correct a compliance record.") is deleted.
- **What a correction is no longer refused for.** Its date or counters lying before the entry before it or after the entry after it, its landings lying outside "last compliance to the aircraft total", and its hours or cycles lying above the aircraft's current totals. A correction records what the logbook says; whether that agrees with the other entries is for the people reading the history, the principle ADR-0028 sets for every recorded history.
- **What a correction is still refused for.** A date in the future ("Completion date cannot be in the future."), a date before 17 December 1903, a work order that is not this aircraft's or is cancelled ("Select an appropriate work order for this aircraft."), another action ("A correction must be for the same required action."), an entry that does not exist ("Compliance entry not found."), an entry uuid already recorded ("Compliance entry already recorded."), no change ("Change at least one field before saving a correction."), a missing reason, and the counter rule below.
- **Which entry sets the next due.** For each required action, the corrected entry with the latest date. On equal dates, the entry whose original was recorded last. A correction keeps its original's place, so correcting a note on an entry cannot change which entry wins a tie. `dueSettingEntry` in `src/domain/adDue.ts` is the one comparison; `lastCompliance` returns it, so status, remaining time, stale-initial-limit notices, the status sheet, the AD report and parts planning all read that entry.
- **The counter rule.** A correction is refused when the entry that would then set the due lacks a counter the action's repeat interval needs. If that is the corrected entry itself: "Record the counter needed to calculate the next due." If it is another entry that the correction would make the setter, the message names it so the person corrects it first: "This correction would make the entry of 2026-01-10 set the next due, and it lacks the hours the interval needs. Correct that entry first." (`hours`, `hours and cycles`, `hours, cycles and landings`). Nothing else about counters is checked.
- **When the due limits are recomputed.** Only when the entry that sets the due after a correction is the corrected entry, or is a different entry than before the correction (`dueAfterCorrection`). Then the limits are the setter's date and counters plus the action's intervals (`dueFrom`). Otherwise they are untouched, so limits changed by hand after the compliance are not overwritten when an older entry is corrected. An entry that ends the action (`terminatedBy`), or an action with no repeat interval, never moves its limits.
- **New compliance is checked as before.** A new entry is measured against the entry that now sets the due (`lastCompliance`) and the aircraft's current totals, with the same messages, and it always becomes the setter. It is not a correction and gets none of the relaxations above.
- **The record is only added to.** A correction is appended with the root original it corrects and its reason; the original stays in `history`, unchanged. The `ad.correct` change-log row keeps the actor, the reason and the AD before and after. The compliance history lists entries in the order they were recorded, and the one that sets each action's next due carries the tag "Sets next due".

## Why this is safe enough

- A correction cannot hide what was first written: both entries are kept, the original is shown under the correction ("Originally recorded: ..."), and the change log says who corrected it and why.
- The next due still follows the work most recently done. The status record 14 CFR 91.417(a)(2) requires, which must show when the next action on a recurring AD is required, is taken from the latest-dated entry, not from whichever line happens to be last.
- A due limit is moved only by a correction that changes which entry sets it. A person who set a limit by hand after the compliance keeps it when an older entry is fixed.
- Nothing is replayed. Work orders, close-outs and component records built on a corrected entry stay as recorded.

## Consequences

- An out-of-order history is normal. The list stays in recorded order, and "Sets next due" shows which entry the due comes from.
- More people can change what the due reads. Who they are is set by permission groups: an administrator who wants fewer gives fewer people maintenance on that aircraft.
- A correction may leave an entry whose counters disagree with its neighbours or with the aircraft's totals. The history shows both entries and the reason; nothing is checked against them again.
- **Existing data.** An AD whose entries were recorded out of date order before this change (possible through imports) reads its status, remaining time and stale-limit notices from the latest-dated entry from now on, instead of the last one recorded. Stored due limits are not rewritten: they change only when new compliance or a correction recomputes them. The demo workspace and the hosted sample program hold no AD compliance, so none of their ADs read differently; an install's own data cannot be counted from the source and is checked on that install.
- ADR-0005's "Corrections to AD compliance records are Flight Program administrator only" no longer holds; the rest of that decision stands.

## Considered options

- **Administrators only, as before:** rejected. The mechanic who found the error holds the logbook, and a wrong due date on a grounded aircraft should not wait for an administrator.
- **Keep the order checks for corrections:** rejected. They made a wrong entry unfixable until the entries around it were fixed in an order that fitted, and not at all where its true values did not lie between its neighbours.
- **The entry last in history sets the due, as before:** rejected. After an out-of-order correction it would take the due from an entry done earlier than another.
- **Recompute the due on every correction:** rejected. It would undo limits set by hand after the compliance whenever an older entry was fixed.
- **Refuse a correction that leaves any entry without counters:** rejected. Only the entry that sets the due needs them; an older entry may lack counters the interval never reads.
