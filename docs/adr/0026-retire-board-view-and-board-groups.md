---
status: accepted
date: 2026-12-10
---

# Retire the board view and board groups

The board view was a read-only fleet summary for a program's board members:
aircraft status, due items, discrepancy counts, spend against budget, the last
off-site backup and a PDF board summary, given by a permission group with the
board flag. No ADR introduced it. The owner decided to retire it, the PDF
included. This supersedes what ADR-0011, ADR-0013, ADR-0017, ADR-0019,
ADR-0021, ADR-0024 and ADR-0025 say about board views and board members; their
owner and workspace clauses stand.

## Decision

- **The board view, its route `/board`, its menu item, the board summary PDF
  and their domain code are removed.** The owner portal, costs and budgets,
  flight tracking and backups stay. The demo has no board member, no board
  group and no board preview.
- **A stored board group grants nothing.** Groups saved with `board: true`
  still load, because the schema keeps the optional field, but every
  read-access check goes through one predicate, `readsProgram` in
  `src/domain/model.ts`, which is false for them whatever permissions, owner
  flag or administrator flag they store. Such a group gives no program,
  aircraft, record, screen, file link, alert, flight tracking, Ask AI question
  or AI-tool read. A member whose only group it is has no Flight Program:
  program calls refuse them ("Flight Program permission denied."), and a file
  link answers "Flight Program changed. Reopen the form in the correct
  program.", as for a member with no group. Beside an owner group the member
  gets the owner portal alone, and beside an ordinary group exactly that
  group's access. That is strictly less than before, never more.
- **Nothing converts a board group.** No migration rewrites or deletes rows:
  turning board members into owners or observers would grant access nobody
  chose. `admin.saveGroup` refuses to create one ("Board groups are no longer
  available.") or edit one ("Board groups no longer grant access. Delete this
  group instead of editing it."). Administration lists each as **Retired board
  group: no access** with **Delete group** only, and deleting it is audited as
  any group deletion is.
- **A retired board group no longer counts as read access** when an
  administrator gives someone access to a Flight Program. Where Program users
  are managed, a choice of retired board groups alone is refused ("Select a
  group with read access."); where an account is created or changed, the
  program's Observers group is added instead, or the save is refused when the
  program has none.
- **The new-program defaults no longer include "Board (read-only)".** A
  program that already has one keeps it; the default-group backfill neither
  touches nor recreates it.
- **Change history is untouched.** Past `group.saved` entries that record a
  board flag stay as written.

## What a retired board member keeps

Exactly what an active account in no group has, and nothing more: sign-in, the
Settings page for their own account and device, the Glossary, About these
records, the install profile, the organization's name and logo, the privacy
notice and terms of use, and the install's branding. No Flight Program, so no
aircraft, record, file link, alert email, flight tracking, Ask AI question or
AI-tool token read. The shell still shows them the member menu a no-group
account gets, with empty screens; `REFACTOR_ROADMAP.md` records saying
something useful to a person with no Flight Program as a later item.

## How it is enforced

- **One predicate.** `readsProgram(group)` is true only for a group that is
  not a board group and lists `read`. `programIds`, the group lists behind
  `programPermission`, `canReadAircraft` and `can` in
  `src/domain/programs.ts` and `src/domain/model.ts`, `grantsRead` and
  `observersGroup` in `src/domain/accountRules.ts` and `convex/admin.ts`, the
  alert predicates, `aircraftAccess` in `src/domain/adminOverview.ts`,
  `groupDeletionPlan` and `fleetAircraftVisible` all call it. The group
  access review leaves a retired group out through the board flag itself
  (`coversAllThroughEmptyList`), because a retired group reaches no aircraft.
  `groupCoversAircraft` and every `programAdmin` and `owner` test sit behind
  `readsProgram`, so a stored flag cannot grant through them.
- **A structural test.** `scripts/readsProgramOnly.test.ts` fails when any
  other shipped file under `src/`, `convex/`, `scripts/` or `worker/` tests a
  permission for `"read"` in a spelling it knows (`includes`, `indexOf`,
  `lastIndexOf`, `Set.has`, `Object.is`, `==` and `===`, a `case`, an `as` or
  `satisfies` after it, extra parentheses, a block comment inside the call, a
  constant or object key bound to `"read"`, `permissionSchema.enum.read`, a
  template literal, two string literals joined with `+`, a call over
  several lines), and when a migration names a
  board group. Two input checks are listed, each with its reason: the group
  form's "a group that writes must also read" and the owner group's "no
  permission but read". A grant that never says `read` cannot be seen as one,
  so the test also pins which files read a group's `programAdmin`, `owner` or
  `board` flag (by property or bracket; by destructuring typed as a group, taken
  from a name ending in `group` or from a `.group` path, in the lone
  parameter of an arrow, in the parameter of a function expression or in the
  head of a `for ... of`; by `Reflect.get`, `in`, `hasOwn` or a comparison
  with the flag's name): a new reader has to be looked at and listed with
  its reason. It is a tripwire, not a proof: a
  spelling nobody has thought of passes it, and the behaviour suites below
  own correctness.
- **One oracle.** A member whose only group is a retired board group gets
  exactly what the same member with no group gets, the same value or the same
  refusal, from every exported Convex function
  (`convex/tenantIsolation.test.ts`) and every domain helper
  (`src/domain/retiredBoardGroups.test.ts`); beside an owner group the member
  equals the owner alone, and beside an ordinary group equals that group
  alone. Four stored shapes each try one way to still grant something: its
  own read permission, program administration with every permission, an owner
  flag naming an aircraft, and the name "Observers".
- **Each site flipped once.** Changing `readsProgram(g)` back to
  `g.permissions.includes("read")` at any one site turns a named test red.

## Consequences

- A Flight Program administrator still sees who holds a retired group of
  their program (name and status, no email), so the card and Program users can
  say who deletion affects; people in no group that reads a program are
  counted as having no group, and a program whose only members hold a retired
  group takes no share of the day's urgent emails and counts no one as
  assigned in Getting started.
- The records workbook and the user access form list a retired group as
  "Retired board group: no access", never with the permissions it stores.
- Administrators delete leftover board groups in Administration, where the
  card says what the group gives (nothing), and give anyone who still needs
  the fleet an ordinary or owner group
  ([Administration](../wiki/Administration.md#retired-board-groups)).
- The `board` field stays in `groups`, `Group`, `GroupInput` and the
  `saveGroup` arguments until no row holds it; dropping it then is an item in
  `REFACTOR_ROADMAP.md`, with the guard, its tests and the retired card.
- A person who signs in and belongs to no Flight Program, a retired board
  member included, sees the member menu with nothing in it. Saying something
  useful to them is also in `REFACTOR_ROADMAP.md`.
- The delete-group dialog tells an administrator that each member of a retired
  group "loses access to this Flight Program", though the group gave them
  none. The wording is an item in `REFACTOR_ROADMAP.md`.

## Considered options

- **Convert board groups into observer or owner groups.** Rejected: it grants
  records and screens the board view never showed, without anyone choosing it.
- **Delete board groups in a migration.** Rejected: destructive, and it hides
  from administrators which members lost access. Listing them as retired lets
  an administrator decide per person.
- **Keep the view and drop only the PDF.** Rejected by the owner.
