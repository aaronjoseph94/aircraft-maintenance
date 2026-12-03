/**
 * Responsibility: Pins the change summary CSV: its per-actor rows, then the
 *   records time zone notes. The screen itself needs a browser.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: vitest, src/components/AuditSummary.tsx, src/data/demo.ts,
 *   src/domain (auditSummary, recordsSettings), tests/fixtures.
 */
// @vitest-environment node
import { expect, it, vi } from "vitest";
import { demoSnapshot } from "../data/demo";
import { summarizeAudit } from "../domain/auditSummary";
import { timeZoneCsvNoteLines } from "../domain/recordsSettings";
import { MAX_RECORDS, withRecords } from "../../tests/fixtures/recordsSettings";
import { changeSummaryCsv } from "./AuditSummary";

vi.mock("../data/store", () => ({ useWorkspace: () => ({}) }));

const PERIOD = { from: "2026-11-01", to: "2026-11-30" };
const AT = Date.parse("2026-11-15T12:00:00Z");

it("lists each actor, then a blank row and every zone note under Actor", () => {
  const s = withRecords(demoSnapshot(), MAX_RECORDS);
  const entry = {
    uuid: "e1",
    actorId: s.user.id,
    at: AT,
    action: "flight.logged",
    entityUuid: "f1",
  };
  const csv = changeSummaryCsv(s, summarizeAudit([entry], PERIOD));
  const lines = csv.replace("﻿", "").split("\r\n");
  const notes = timeZoneCsvNoteLines(MAX_RECORDS);
  expect(lines[0]).toMatch(/^"Actor",/);
  expect(lines[1]).toMatch(new RegExp(`^"${s.user.name}",`));
  expect(lines[2]).toMatch(/^"",/);
  expect(lines.slice(3).map(firstCell)).toEqual(notes);
});

function firstCell(line: string): string {
  return /^"((?:[^"]|"")*)"/.exec(line)![1].replaceAll('""', '"');
}
