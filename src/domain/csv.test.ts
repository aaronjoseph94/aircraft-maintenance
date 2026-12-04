/**
 * Responsibility: Pins the CSV layout, the spreadsheet-formula guard and the
 *   note rows that follow an export's data.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/domain/csv.ts.
 */
import { describe, expect, it } from "vitest";
import { appendNoteRows, toCsv } from "./csv";

const BOM = "\uFEFF";

describe("toCsv", () => {
  it("writes a header of every key in first-seen order, one CRLF line per record", () => {
    expect(
      toCsv([
        { a: 1, b: 2 },
        { c: 3, a: 4 },
      ]),
    ).toBe(`${BOM}"a","b","c"\r\n"1","2",""\r\n"4","","3"`);
    expect(toCsv([])).toBe(BOM);
  });
  it("leads the header with the columns given, so no rows still show them", () => {
    expect(toCsv([], ["a", "b"])).toBe(`${BOM}"a","b"`);
    expect(toCsv([{ c: 1, a: 2 }], ["a", "b"])).toBe(
      `${BOM}"a","b","c"\r\n"2","","1"`,
    );
  });
  it("writes null and undefined as empty, objects as JSON, and doubles quotes", () => {
    expect(
      toCsv([{ none: null, missing: undefined, list: [1, "x"], quote: 'a"b' }]),
    ).toBe(`${BOM}"none","missing","list","quote"\r\n"","","[1,""x""]","a""b"`);
  });
  it.each(["=1+1", "+1", "-1", "@SUM(A1)", "\t1", "\r1"])(
    "keeps text %j from running as a formula",
    (text) => {
      expect(toCsv([{ text }])).toBe(`${BOM}"text"\r\n"'${text}"`);
    },
  );
  it("leaves numbers and other text as they are", () => {
    expect(toCsv([{ delta: -5, note: "1=1" }])).toBe(
      `${BOM}"delta","note"\r\n"-5","1=1"`,
    );
  });
});

describe("appendNoteRows", () => {
  const rows = [
    { "Work order": "WO-1", Total: 5 },
    { "Work order": "Total", Total: 5, "Flight hours": 2 },
  ];

  it("adds a blank row, then each line in the first column, under the same header", () => {
    const lines = toCsv(appendNoteRows(rows, "Work order", ["a", "b"])).split(
      "\r\n",
    );
    expect(lines[0]).toBe(toCsv(rows).split("\r\n")[0]);
    expect(lines.slice(3)).toEqual(['"","",""', '"a","",""', '"b","",""']);
  });

  it("leaves the rows as they are when there are no lines", () => {
    expect(appendNoteRows(rows, "Work order", [])).toEqual(rows);
  });

  it("returns new rows and leaves the caller's array alone", () => {
    const before = structuredClone(rows);
    expect(appendNoteRows(rows, "Work order", ["a"])).not.toBe(rows);
    expect(appendNoteRows(rows, "Work order", [])).not.toBe(rows);
    expect(rows).toEqual(before);
  });

  it("refuses any column but the header's first, which would move the notes", () => {
    expect(() => appendNoteRows(rows, "Total", ["a"])).toThrow(
      new RangeError(
        'Note rows go under the first column, "Work order", not "Total".',
      ),
    );
  });

  it("refuses a column the rows do not have, which would add a column", () => {
    // Loosely typed rows: the compiler cannot catch the misspelling.
    const loose: Record<string, unknown>[] = rows;
    expect(() => appendNoteRows(loose, "Work Order", ["a"])).toThrow(
      new RangeError(
        'Note rows go under the first column, "Work order", not "Work Order".',
      ),
    );
  });

  it("writes the notes alone under the first column when there is no data", () => {
    expect(toCsv(appendNoteRows([], "Work order", ["a"]))).toBe(
      `${BOM}"Work order"\r\n""\r\n"a"`,
    );
  });
});
