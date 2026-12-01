# Refactor roadmap

The engineering work still open in this codebase: refactors toward [CONSTRAINTS.md](CONSTRAINTS.md), known gaps and follow-ups.
Read [CONTEXT.md](CONTEXT.md) and [CLAUDE.md](CLAUDE.md) first, then take items from the top.

## Format

- One item per line: what to change, where (file paths and names), and why, in a sentence or two.
- No dates, people, commit hashes or links to reviews; git history holds those.
- A refactor keeps behaviour and exported names (CONSTRAINTS.md §8); an item that changes behaviour says so.
- Delete an item when its change lands. Add what you find near your own change at the end of "Open".

## Open

- Move the remaining stale-record checks onto `StaleRecordRejection` and their forms onto `useStaleSave`: `src/domain/taskCards.ts`, `partsRequests.ts`, `savedAddresses.ts`, `flightPlans.ts`, `checklists.ts`, `requiredParts.ts`, `workOrderComponentWork.ts`, `deleteInspectionTemplates.ts` and `convex/groupDeletion.ts`.
- One shared CSV file field (size check against `CSV_MAX_BYTES`, read as text, error beside the field) for `ComponentTemplates.tsx`, `AircraftSetupHistory.tsx`, `MaintenanceCsvImport.tsx` and `TaskCsvImport.tsx`; today each screen reads the file its own way.
- One data-layer module that reads a stored file's bytes (demo `data:` URLs and storage URLs) and saves a Blob, used by `InventoryAttachments.tsx`, `src/data/recordsPackage.ts` and `download` in `src/components/ui.tsx`.
- Move the first-bytes check (`assertFileContents`, `matchesFileType`, `FILE_SIGNATURE_LENGTH`) and `MAX_ACTION_FILE_BYTES` from `src/domain/inventoryAttachments.ts` into `src/domain/attachments.ts`.
- Decide whether `deleteRemovedCards` (`convex/workOrders.ts`) keeps or deletes a removed job card's `taskEvidence` rows and files; today they outlive the card, while `deleteTemplates` removes both.
- Server check in `submit` (`convex/operations.ts`, `src/domain/flightSubmission.ts`): accept a version change only when every change since the leg's base version is the same author's earlier accepted flight leading to this leg (behaviour change).
- Move `src/data/paperCheckReport.ts` onto the shared `src/data/tablePdf.ts` and delete its own table writer (`writeTable`, `wrapCells`, `drawPageHeader`, `writeFooters`, `toPrintable`).
- Move the tone-to-icon map of `ShopPill` into `StatusPill` (`src/components/design.tsx`) and delete `ShopPill`; move the `.job-card-*` and `.work-order-*` rules from `src/styles.css` to `src/styles/screens/shop.css`.
- Rename `readFavorites` and `saveFavorites` (`src/data/local.ts`) to `readSettingList` and `saveSettingList`, with their callers in `store.ts`, `alerts.ts` and `demoBackend.ts`: they hold every per-user list in device settings.
- Move `src/data/adReport.ts` and `aircraftStatusReport.ts` onto `tablePdf` only with sign-off: it changes the AD worksheet's PDF layout.
- Type `runCommand`'s applier parameter as `Pick<Snapshot, …>` with `undefined` for collections not loaded (`convex/runCommand.ts`, `src/domain/model.ts`); a behaviour change that needs its own ADR.
- Optional cosmetic splits of files over 500 lines: `scripts/backup/exportFixture.ts` (`fixtureExport`), `convex/schema.ts`, `convex/admin.ts`, `convex/sampleProgram.ts`, `src/data/backend.ts`, `src/domain/workOrders.ts`, `airworthiness.ts`, `taskCards.ts`, `partsRequests.ts`, `purchaseOrders.ts`, and the screens `design.tsx`, `ChecklistEditor.tsx`, `PurchaseOrders.tsx`, `AppShell.tsx`, `Checklists.tsx`, `PartsRequests.tsx`, `Manuals.tsx`, `TaskCards.tsx`, `WorkOrders.tsx`, `Components.tsx`, `Management.tsx`, `Records.tsx`, `Airworthiness.tsx`, `Settings.tsx`, `Dashboard.tsx`.
- Split the dialog (`Dialog`, `DialogFrame`, `markFormFilled`, `setDialogHistory` and their hooks) out of `src/components/design.tsx` into `dialog.tsx`, re-exported so imports stay as they are.
- Remove `--navy`, `--brand-blue`, the `--on-navy-*` tokens and `RoundButton`'s `onNavy` once `dashboard.css`, `operations.css` and `checklists.css` no longer use them; move `Empty`'s callers (`src/components/ui.tsx`) to `EmptyState` and delete `.empty`.
- Break the runtime import cycles around `src/domain/programs.ts` (`partsRequests.ts`, `reducedViews.ts`): a small work-order status module holding `isOpenWorkOrder` and the closed statuses (also copied as `CLOSED_WORK_STATUSES`) would let the cost appliers stop loading `workOrders.ts`.
- Run the real-Convex browser tests (`tests/e2e/live.spec.ts`) in CI, and add logging a flight and closing a work order to them; today they skip unless `npm run test:local` provisioned an administrator.
- Check that `convex/validators.ts` agrees with the domain's zod schemas (`src/domain/model.ts` and others); nothing checks it today.
- Keep `addressFromForm` (`FormData` shaping) with the components that use it (`Fleet.tsx`, `Management.tsx`), not in `src/domain/addresses.ts`; drop the street length limit the combined cap already enforces.
- Logbook PDFs (`src/data/logbookPdf.ts`) still join two words at a lone carriage return; fixing it changes signed text.
- Use `errorText` in the remaining screens that show Convex's wrapper text (`Components.tsx`, `Management.tsx`).
- Add a convex-test for copying a flight plan whose source is on another aircraft; the demo likely accepts what the server refuses.
- Move the store and download logic out of `KeepOnDevice.tsx` into `src/data`, and the photo resize rules out of `AircraftPhoto.tsx` into `src/domain/aircraftPhotos.ts`.
- Show a readable message, not zod's "Too big" text, when more than two oil readings are entered.
- Shorten the long functions in `src/data/store.ts` (the store literal, `initialize`, `enqueue`; `flushPass` nests 3 deep).
- Fix the `@throws {Error}` TSDoc that should name `Rejection` (`validateComponent`, `work-order-closeout/closeout.ts`, `readings.ts`), and the old `set-state-in-effect` lint warning in `InventoryAttachments.tsx`.
- Remove the `openStoredSecret` pass-through, the second DRS client `faaCredentials.verifyWithFaa`, `resolveExplicitEvents` in `src/domain/flights.ts` (dead on fresh data) and the unused `credentialMigrations` table once it is empty on every deployment.
- Duplicated rules and values to give one definition each: the price cap, on-order arithmetic, the default "Performed" phrase, the job-card reset (`convex/workOrderCopies.ts`, `src/domain/workOrderCards.ts`), the "AD no longer applies" list, meter start and end readings, the FAA 400-document cap and batch size, the CSV size limit, PR numbering, the component lookup in `airworthiness` and `adOwnership`, status strings in `alerts`, `ownerDue` and `aircraftStatus`, `patchStock` and `patchRequests`, the 5,000-character limit, the email and name rules in `convex/admin.ts` and `convex/programUsers.ts`, `useTask` in `FaaSearchImport.tsx`, the UTC formatter in `statusSheet` and `aircraftStatusReport`, the "Applicable / PCW" list, the component label formula, the file-to-data-URL conversion in `demoBackend.ts`, `SECONDS_PER_HOUR` and `SERVICEABLE_CONDITIONS` copies, and `assertWritable` and `workItemCompletionIssue` restating `isPreparingJobCards`.
- Read total time through the `readings.ts` helpers in `Fleet.tsx`, `FlightSession.tsx`, `Components.tsx`, `LogbookSample.tsx`, `WorkOrders.tsx` and `adReport.ts`, and give the damaged-data paths one `model.ts` helper for "total time, or undefined without a reading".
- The records workbook casts aircraft, flights, discrepancies, inspections and groups without validation, and some damaged exports still stop it with TypeErrors; add failing tests, then decode leniently.
- Change-log rows written through `access.audit()` (accounts, attachments, manuals, FAA) carry no program, and `inspection.*` rows' `before` still holds Convex system fields.
- `Field` passes its label's `id` to its child through `cloneElement`, so a wrapped control silently loses its label.
- Decide whether parts requests and purchase orders should join `commandRequests` for idempotency.
- Test gaps: `model.ts` (date limits, offline window, `can`), `flights.ts` (`version + 1`, chronology boundaries), `rateLimits.consume`, `sampleDocuments.upload` clean-up, `secretsMigration` partial re-seal, `dropboxUpload.test.ts` (retries, session resume, refusals); no browser spec covers `/planning`, the work-order costs panel, the inventory scanner or the close-out correction.
- Test clean-up: `flightTimeLog.test.ts` and `helicopter.test.ts` are near copies; specs repeat the demo sign-in, the manual upload and the jsPDF builder; `aircraft-status-export.spec.ts` writes a PDF nothing reads; `inventory-printing.spec.ts` writes a PNG outside `test-results`; `tests/fixtures/componentMovement.ts` has an unreachable guard.
- `convex/manuals.test.ts` and the records-workbook command-line test (5 s timeout) are flaky when the CPUs are saturated.
- Snapshot reads that grow with inventory: `inventoryAttachments` (`convex/operations.ts`) looks files up once per stock or component record; `filesByRecord` re-reads files stored without an aircraft (remove once `attachments:backfillAircraft` has run everywhere); `adAircraftUuid` and `partsInventory` scan managed records per item.
- The client's change-log visibility rule for cost rows (`src/domain/programs.ts`) reads the workspace's cost records, while the server reads them by uuid.
- `convex/historyWindow.ts` reads job cards changed in the window twice; a page of older work orders carries every job card of each order (about 3.4 MiB for 50 orders), so a smaller page would halve it.
- ADs keep their whole compliance history and component movements stay complete; a compliance-history page would stop them growing the snapshot about 0.1 MiB a year.
- History's program-wide pages (`auditHistory.page`) read every readable aircraft's index beside the program's and re-read rows; the Weekly summary's `PeriodMerge` would serve them.
- Accepting a held flight replays every flight of its aircraft and passes Convex's one-second limit at about 20 years of history.
- A repair or restock settled by receipts never gets `settledAt`, so the snapshot reads it for good; a `suppliedAt` column written by the order's receipt would settle it.
- The parts-request and purchase-order saves still load stock, components with movements and inspections whole; the recurring-parts lookup in `convex/recurringParts.ts` reads every request on its records; and which records each purchasing rule reads is stated twice (domain rule and Convex loader), where a domain "needs" function would state it once.
- Offline, History drops entries about older purchase orders and requests, and vendor names typed only on older orders drop out of the suggestions until saved as vendors.
- The logbook photo picker (`LogbookPhotoControl`, `accept="image/*"`) hides PDFs the upload rule accepts; choose a fix after testing on a phone.
- A reviewed internal function to reset one account's password from the Convex CLI, for when nobody can sign in to any account; today no supported path exists.
- Standards tooling (`.claude/hooks/`, human-only edits): `check-standards.mjs` nests three levels in one function and diffs `--changed-since` against the ref's tip instead of the merge base; the suppression check has no rule for `shellcheck disable`; the hook reminder still lists `improve-codebase-architecture`; `enforce-robust-standards.sh` passes the hook input in an environment variable, so a large Write fails with "Argument list too long" before any check runs.
- The off-site backup freshness alarm (26 hours, `.github/workflows/backup.yml` and the digest warning) fires constantly while backups run only by hand; revisit when the multi-install pipeline schedules them.
- Sign-out does not clear the inventory print setting `mr-inventory-print` (`src/components/InventoryPrinting.tsx`); pre-existing.
- Give "replace a member's groups in one Flight Program" one domain function: `updateAccess` (`convex/programUsers.ts`), `updateProgramAccess` (`src/data/demoBackend.ts`) and the self-lockout warning's `endsOwnAccess` (`src/components/ProgramUsers.tsx`) each rebuild the same group list.
- Match group names by one helper: `missingDefaultGroups` (`src/domain/defaultPermissionGroups.ts`) and `assertGroupNameFree` (`src/domain/accountRules.ts`) each trim and lower-case a group name their own way.
- The Change summary's notable events (`src/components/AuditSummary.tsx`) still title account rows without the account's name; use `auditEntryTitle` there too, with a test (behaviour change). A program administrator's History also cannot name a member removed from the program, since the snapshot no longer lists them.
- Tests that build "now" at module load or in `beforeAll` (at least 23 suites, such as the sessions in `convex/tenantIsolation.test.ts`, `FOUND_ON` in `src/domain/deferrals.test.ts` and `SIGNED_IN_AT` in `src/main.test.ts`) can fail once when a run crosses local midnight, and fail by the hundred when a reviewer fakes `Date` only in `beforeEach`; build such values inside the test, or pin the suite with `tests/fixtures/pinnedClock.ts`.
- Cap calendar intervals counted in years: a component requirement's `calendarIntervalValue` (`src/domain/components/records.ts`) and a template's `calendarValue` (`src/domain/inspectionTemplates.ts`) take up to 1,000,000 of any unit, past the four-digit due year `MAX_INTERVAL_MONTHS` protects, and a template over 1,200 months saves but is refused when activated as an inspection (behaviour change).
- After the flight replay change lands, update the comment above `refuseAs` in `src/domain/flightReview.ts` (about lines 334-337): "Other errors, such as a ZodError, stay faults" is stale now that `reviewFlight` shows a ZodError's plain message.
