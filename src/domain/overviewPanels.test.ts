/**
 * Responsibility: Pins the page size the Overview's outlook and AD cards
 *   share, and how a card's page is cut.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/domain/overviewPanels.ts (with adStatus mocked).
 */
import { describe, expect, it, vi } from "vitest";
import type { AD } from "./airworthiness";
import type { Snapshot } from "./model";
import { adAlertRecords, pairedPageSize, panelPage } from "./overviewPanels";

// Each test record carries the status it should read as, so the order rule
// is pinned without building the limits that produce each status.
vi.mock("./airworthiness", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./airworthiness")>()),
  adStatus: (_s: Snapshot, r: AD & { shown: string }) => r.shown,
}));

describe("adAlertRecords", () => {
  it("lists unsettled ADs overdue first, then due soon, then the rest, each in recorded order", () => {
    const records = [
      ["a", "Needs review"],
      ["b", "Due soon"],
      ["c", "Complied"],
      ["d", "Overdue"],
      ["e", "Due soon"],
      ["f", "Overdue"],
    ].map(([uuid, shown]) => ({ uuid, shown }));
    const s = { airworthiness: records } as unknown as Snapshot;
    expect(adAlertRecords(s).map((r) => r.uuid)).toEqual([
      "d",
      "f",
      "b",
      "e",
      "a",
    ]);
  });
});

describe("pairedPageSize", () => {
  it("takes the shorter list's length, so the shorter card fits one page", () => {
    expect(pairedPageSize(3, 8)).toBe(3);
    expect(pairedPageSize(8, 4)).toBe(4);
  });
  it("pages at six once both lists run longer", () => {
    expect(pairedPageSize(8, 12)).toBe(6);
  });
  it("pages at six beside an empty card, either way round", () => {
    expect(pairedPageSize(0, 9)).toBe(6);
    expect(pairedPageSize(9, 0)).toBe(6);
  });
  it("keeps at least three rows beside a list of one or two", () => {
    expect(pairedPageSize(1, 9)).toBe(3);
  });
});

describe("panelPage", () => {
  const rows = Array.from({ length: 8 }, (_, n) => n + 1);

  it("cuts the page asked for and words its range", () => {
    expect(panelPage(rows, 2, 3)).toEqual({
      page: 2,
      pageCount: 3,
      rows: [4, 5, 6],
      rangeText: "Showing 4–6 of 8",
    });
  });
  it("clamps a page past the end to the last one", () => {
    expect(panelPage(rows, 9, 3).rows).toEqual([7, 8]);
    expect(panelPage(rows, 9, 3).rangeText).toBe("Showing 7–8 of 8");
  });
});
