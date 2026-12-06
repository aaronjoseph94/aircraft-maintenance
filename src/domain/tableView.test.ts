/**
 * Responsibility: Pins table sorting (per column type, blanks last, stable)
 *   and the 10-per-page rule: clamping, range text, page numbers, resets.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/domain/tableView.ts.
 */
import { describe, expect, it } from "vitest";
import {
  PAGE_GAP,
  PAGE_SIZE,
  nextSort,
  pageNumbers,
  paginate,
  pageMemoryFor,
  sortRows,
  viewSignature,
  type ColumnSort,
  type SortState,
} from "./tableView";

interface Part {
  id: string;
  name: string | null;
  quantity: number | null;
  received: string | null;
}

const PARTS: Part[] = [
  { id: "a", name: "Filter 10", quantity: 4, received: "2026-03-01" },
  { id: "b", name: null, quantity: null, received: null },
  { id: "c", name: "filter 2", quantity: 12, received: "2025-12-24" },
  { id: "d", name: "Brake pad", quantity: 4, received: "2026-03-01" },
  { id: "e", name: " ", quantity: Number.NaN, received: "not a date" },
];

const BY_NAME: ColumnSort<Part> = { type: "text", value: (p) => p.name };
const BY_QUANTITY: ColumnSort<Part> = {
  type: "number",
  value: (p) => p.quantity,
};
const BY_RECEIVED: ColumnSort<Part> = {
  type: "date",
  value: (p) => p.received,
};

describe("sortRows", () => {
  it("sorts text without regard to case, reading digits as numbers", () => {
    expect(ids(sortRows(PARTS, BY_NAME, "asc"))).toBe("dcabe");
    expect(ids(sortRows(PARTS, BY_NAME, "desc"))).toBe("acdbe");
  });

  it("treats text differing only in case as equal, keeping the caller's order", () => {
    const rows = [
      { id: "x", name: "Apple" },
      { id: "y", name: "apple" },
    ];
    const byName: ColumnSort<{ id: string; name: string }> = {
      type: "text",
      value: (r) => r.name,
    };
    expect(ids(sortRows(rows, byName, "asc"))).toBe("xy");
    expect(ids(sortRows(rows.toReversed(), byName, "asc"))).toBe("yx");
  });

  it("sorts numbers by value, not by their digits", () => {
    expect(ids(sortRows(PARTS, BY_QUANTITY, "asc"))).toBe("adcbe");
    expect(ids(sortRows(PARTS, BY_QUANTITY, "desc"))).toBe("cadbe");
  });

  it("sorts dates oldest first, from ISO text, a timestamp or a Date", () => {
    expect(ids(sortRows(PARTS, BY_RECEIVED, "asc"))).toBe("cadbe");
    const mixed = [
      { id: "x", at: new Date("2026-02-01") },
      { id: "y", at: "2026-01-15" },
      { id: "z", at: Date.parse("2026-01-20") },
    ];
    const rule: ColumnSort<(typeof mixed)[number]> = {
      type: "date",
      value: (row) => row.at,
    };
    expect(ids(sortRows(mixed, rule, "asc"))).toBe("yzx");
  });

  it("keeps blank, unreadable and missing values last in both directions", () => {
    for (const rule of [BY_NAME, BY_QUANTITY, BY_RECEIVED]) {
      expect(ids(sortRows(PARTS, rule, "asc")).slice(-2)).toBe("be");
      expect(ids(sortRows(PARTS, rule, "desc")).slice(-2)).toBe("be");
    }
  });

  it("keeps equal rows in the caller's order in both directions", () => {
    expect(ids(sortRows(PARTS, BY_QUANTITY, "asc")).slice(0, 2)).toBe("ad");
    expect(ids(sortRows(PARTS, BY_QUANTITY, "desc")).slice(1, 3)).toBe("ad");
  });

  it("uses a custom comparator, with its own blank test", () => {
    const byIdBackwards: ColumnSort<Part> = {
      type: "custom",
      compare: (a, b) => b.id.localeCompare(a.id),
      isBlank: (p) => p.id === "e",
    };
    expect(ids(sortRows(PARTS, byIdBackwards, "asc"))).toBe("dcbae");
    expect(ids(sortRows(PARTS, byIdBackwards, "desc"))).toBe("abcde");
  });

  it("returns the caller's order when no column is sorted, as a new array", () => {
    const sorted = sortRows(PARTS, undefined, "asc");
    expect(sorted).toEqual(PARTS);
    expect(sorted).not.toBe(PARTS);
    sortRows(PARTS, BY_NAME, "asc");
    expect(ids(PARTS)).toBe("abcde");
  });
});

describe("nextSort", () => {
  it("starts a column ascending, then descending, then clears the sort", () => {
    const first = nextSort(null, "name");
    expect(first).toEqual({ key: "name", direction: "asc" });
    const second = nextSort(first, "name");
    expect(second).toEqual({ key: "name", direction: "desc" });
    expect(nextSort(second, "name")).toBeNull();
  });

  it("starts another column ascending whatever the last direction was", () => {
    expect(nextSort({ key: "name", direction: "desc" }, "quantity")).toEqual({
      key: "quantity",
      direction: "asc",
    });
  });

  it("returns to the screen's own sort, not to no sort, when it has one", () => {
    const home: SortState = { key: "received", direction: "desc" };
    const first = nextSort(home, "name", home);
    const second = nextSort(first, "name", home);
    expect(first).toEqual({ key: "name", direction: "asc" });
    expect(second).toEqual({ key: "name", direction: "desc" });
    expect(nextSort(second, "name", home)).toEqual(home);
  });

  it("cycles the column the screen opens sorted by between its two directions", () => {
    const home: SortState = { key: "received", direction: "asc" };
    const flipped = nextSort(home, "received", home);
    expect(flipped).toEqual({ key: "received", direction: "desc" });
    expect(nextSort(flipped, "received", home)).toEqual(home);
  });

  it("reverses a column the screen opens sorted descending, then returns to it", () => {
    const home: SortState = { key: "received", direction: "desc" };
    const flipped = nextSort(home, "received", home);
    expect(flipped).toEqual({ key: "received", direction: "asc" });
    expect(nextSort(flipped, "received", home)).toEqual(home);
  });

  it("never answers a click with the sort it already has", () => {
    const homes: (SortState | null)[] = [
      null,
      { key: "name", direction: "asc" },
      { key: "name", direction: "desc" },
      { key: "quantity", direction: "desc" },
    ];
    for (const home of homes) {
      let current = home;
      for (let click = 0; click < 5; click++) {
        const next = nextSort(current, "name", home);
        expect(next).not.toEqual(current);
        current = next;
      }
    }
  });
});

describe("paginate", () => {
  const rows = Array.from({ length: 37 }, (_, i) => i + 1);

  it("shows 10 rows a page and words the range", () => {
    expect(PAGE_SIZE).toBe(10);
    const second = paginate(rows, 2);
    expect(second.rows).toEqual([11, 12, 13, 14, 15, 16, 17, 18, 19, 20]);
    expect(second.rangeText).toBe("Showing 11–20 of 37");
    expect(second.pageCount).toBe(4);
    expect(paginate(rows, 4).rows).toEqual([31, 32, 33, 34, 35, 36, 37]);
    expect(paginate(rows, 4).rangeText).toBe("Showing 31–37 of 37");
  });

  it("clamps a page outside the list to the nearest real page", () => {
    expect(paginate(rows, 99).page).toBe(4);
    expect(paginate(rows, 0).page).toBe(1);
    expect(paginate(rows, -3).rangeText).toBe("Showing 1–10 of 37");
    expect(paginate(rows, 2.7).page).toBe(2);
    expect(paginate(rows, Number.NaN).page).toBe(1);
  });

  it("is one page at exactly 10 rows and two at 11", () => {
    expect(paginate(rows.slice(0, 10), 1).pageCount).toBe(1);
    const eleven = paginate(rows.slice(0, 11), 2);
    expect(eleven.pageCount).toBe(2);
    expect(eleven.rangeText).toBe("Showing 11 of 11");
  });

  it("is one empty page for an empty list", () => {
    expect(paginate([], 3)).toEqual({
      page: 1,
      pageCount: 1,
      total: 0,
      rows: [],
      rangeText: "Showing 0 of 0",
    });
  });
});

describe("pageNumbers", () => {
  it("lists every page up to seven", () => {
    expect(pageNumbers(1, 1)).toEqual([1]);
    expect(pageNumbers(3, 7)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it("keeps the first, last and current pages with a neighbour each side", () => {
    expect(pageNumbers(10, 20)).toEqual([1, PAGE_GAP, 9, 10, 11, PAGE_GAP, 20]);
    expect(pageNumbers(1, 20)).toEqual([1, 2, PAGE_GAP, 20]);
    expect(pageNumbers(20, 20)).toEqual([1, PAGE_GAP, 19, 20]);
  });

  it("shows a lone hidden page instead of a gap", () => {
    expect(pageNumbers(4, 20)).toEqual([1, 2, 3, 4, 5, PAGE_GAP, 20]);
    expect(pageNumbers(17, 20)).toEqual([1, PAGE_GAP, 16, 17, 18, 19, 20]);
  });

  it("starts leaving pages out at the eighth", () => {
    expect(pageNumbers(1, 8)).toEqual([1, 2, PAGE_GAP, 8]);
    expect(pageNumbers(4, 8)).toEqual([1, 2, 3, 4, 5, PAGE_GAP, 8]);
  });
});

describe("pageMemoryFor", () => {
  const sorted = viewSignature({ key: "name", direction: "asc" }, "q");
  const unsorted = viewSignature(null, "q");

  it("keeps the memory itself while the sort and reset key hold", () => {
    const memory = { page: 3, signature: sorted };
    expect(pageMemoryFor(memory, sorted, 50)).toBe(memory);
  });

  it("keeps the page when rows are added, as older history loads", () => {
    const memory = { page: 2, signature: sorted };
    expect(pageMemoryFor(memory, sorted, 25)).toBe(memory);
    expect(pageMemoryFor(memory, sorted, 31)).toBe(memory);
  });

  it("returns to page 1 when the sort or reset key changes", () => {
    const memory = { page: 3, signature: sorted };
    const changed = [
      viewSignature({ key: "name", direction: "desc" }, "q"),
      viewSignature({ key: "quantity", direction: "asc" }, "q"),
      viewSignature(null, "q"),
      viewSignature({ key: "name", direction: "asc" }, "other"),
      viewSignature({ key: "name", direction: "asc" }, undefined),
    ];
    for (const signature of changed) {
      expect(pageMemoryFor(memory, signature, 50)).toEqual({
        page: 1,
        signature,
      });
    }
  });

  it("does not bring a page back when the view returns to the one it was chosen in", () => {
    const chosen = { page: 3, signature: sorted };
    const elsewhere = pageMemoryFor(chosen, unsorted, 50);
    const back = pageMemoryFor(elsewhere, sorted, 50);
    expect(back).toEqual({ page: 1, signature: sorted });
  });

  it("moves to the last page for good when the list shrinks below the page", () => {
    const chosen = { page: 3, signature: sorted };
    const shrunk = pageMemoryFor(chosen, sorted, 12);
    expect(shrunk).toEqual({ page: 2, signature: sorted });
    expect(pageMemoryFor(shrunk, sorted, 50)).toBe(shrunk);
    expect(pageMemoryFor(chosen, sorted, 0)).toEqual({
      page: 1,
      signature: sorted,
    });
  });
});

function ids(rows: readonly { id: string }[]) {
  return rows.map((row) => row.id).join("");
}
