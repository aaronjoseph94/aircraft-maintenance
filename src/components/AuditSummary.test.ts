/**
 * Responsibility: Pins the change summary CSV: its per-actor rows, then the
 *   records time zone notes. The screen itself needs a browser.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: vitest, src/components/AuditSummary.tsx, src/data/demo.ts,
 *   src/domain (auditSummary, recordsSettings), tests/fixtures.
 */
// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { demoSnapshot } from "../data/demo";
import { summarizeAudit } from "../domain/auditSummary";
import {
  recordsSettingsOf,
  timeZoneCsvNoteLines,
} from "../domain/recordsSettings";
import { MAX_RECORDS, withRecords } from "../../tests/fixtures/recordsSettings";
import { changeSummaryCsv, summaryRequest } from "./AuditSummary";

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

it("keeps its header when no one made a change in the period", () => {
  const s = demoSnapshot();
  const entry = {
    uuid: "e1",
    actorId: s.user.id,
    at: AT,
    action: "flight.logged",
    entityUuid: "f1",
  };
  const header = (entries: (typeof entry)[]) =>
    changeSummaryCsv(s, summarizeAudit(entries, PERIOD)).split("\r\n")[0];
  expect(header([])).toBe(header([entry]));
});

describe("summaryRequest", () => {
  const deviceZone = process.env.TZ;
  afterEach(() => {
    process.env.TZ = deviceZone;
  });
  const chicago = recordsSettingsOf(
    {
      recordsTimeZone: [
        {
          version: 1,
          savedAt: Date.parse("2026-11-01T12:00:00Z"),
          savedBy: "u",
          payload: JSON.stringify({
            timeZone: "America/Chicago",
            confirmed: true,
          }),
        },
      ],
    },
    {},
  );
  const CUSTOM = { from: "2026-11-02", to: "2026-11-02" };

  it("ends the last 7 days on the records date, either side of its midnight", () => {
    process.env.TZ = "UTC";
    const s = withRecords(demoSnapshot(), chicago);
    // 21:00 on 30 Nov in Chicago, already 1 Dec on the device.
    expect(
      summaryRequest(s, "7d", CUSTOM, Date.parse("2026-12-01T03:00:00Z")),
    ).toEqual({
      from: "2026-11-24",
      to: "2026-11-30",
      fromMs: Date.parse("2026-11-24T06:00:00Z"),
      toMs: Date.parse("2026-12-01T06:00:00Z"),
    });
    // 01:00 on 1 Dec in Chicago.
    expect(
      summaryRequest(s, "7d", CUSTOM, Date.parse("2026-12-01T07:00:00Z")),
    ).toMatchObject({ to: "2026-12-01" });
  });

  it("bounds a custom period by the records zone's midnights", () => {
    process.env.TZ = "UTC";
    const s = withRecords(demoSnapshot(), chicago);
    expect(summaryRequest(s, "custom", CUSTOM, 0)).toEqual({
      ...CUSTOM,
      fromMs: Date.parse("2026-11-02T06:00:00Z"),
      toMs: Date.parse("2026-11-03T06:00:00Z"),
    });
  });

  it("counts on this device's days when the records zone is not known", () => {
    process.env.TZ = "UTC";
    expect(summaryRequest(demoSnapshot(), "custom", CUSTOM, 0)).toEqual({
      ...CUSTOM,
      fromMs: Date.parse("2026-11-02T00:00:00Z"),
      toMs: Date.parse("2026-11-03T00:00:00Z"),
    });
  });
});

function firstCell(line: string): string {
  return /^"((?:[^"]|"")*)"/.exec(line)![1].replaceAll('""', '"');
}
