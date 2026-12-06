/**
 * Responsibility: Pins how byte-range headers are read and written.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/domain/byteRanges.ts.
 */
import { describe, expect, it } from "vitest";
import {
  contentRangeHeader,
  parseContentRange,
  parseRangeRequest,
  rangeRequestHeader,
} from "./byteRanges";

describe("parseRangeRequest", () => {
  it("reads a closed, an open-ended and a suffix range", () => {
    expect(parseRangeRequest("bytes=0-99", 1000)).toEqual({
      start: 0,
      end: 99,
    });
    expect(parseRangeRequest("bytes=900-", 1000)).toEqual({
      start: 900,
      end: 999,
    });
    expect(parseRangeRequest("bytes=-100", 1000)).toEqual({
      start: 900,
      end: 999,
    });
  });

  it("clamps a range that runs past the end to the file", () => {
    expect(parseRangeRequest("bytes=900-5000", 1000)).toEqual({
      start: 900,
      end: 999,
    });
    expect(parseRangeRequest("bytes=-5000", 1000)).toEqual({
      start: 0,
      end: 999,
    });
  });

  it("serves the whole file for no header or one it may ignore", () => {
    for (const header of [
      null,
      "",
      "bytes=-",
      "bytes=0-1,5-9",
      "items=0-9",
      "bytes=9-0",
      "bytes=a-b",
    ])
      expect(parseRangeRequest(header, 1000), String(header)).toBe("whole");
  });

  it("refuses a range that starts past the end, or an empty suffix", () => {
    expect(parseRangeRequest("bytes=1000-", 1000)).toBe("unsatisfiable");
    expect(parseRangeRequest("bytes=-0", 1000)).toBe("unsatisfiable");
    expect(parseRangeRequest("bytes=0-", 0)).toBe("unsatisfiable");
    expect(parseRangeRequest("bytes=-5", 0)).toBe("unsatisfiable");
  });

  it("reads the first and last single bytes", () => {
    expect(parseRangeRequest("bytes=0-0", 1000)).toEqual({ start: 0, end: 0 });
    expect(parseRangeRequest("bytes=999-999", 1000)).toEqual({
      start: 999,
      end: 999,
    });
  });

  it("keeps numbers too large for a safe integer inside the file", () => {
    const huge = "9".repeat(400);
    expect(parseRangeRequest(`bytes=${huge}-`, 1000)).toBe("unsatisfiable");
    expect(parseRangeRequest(`bytes=0-${huge}`, 1000)).toEqual({
      start: 0,
      end: 999,
    });
    expect(parseRangeRequest(`bytes=-${huge}`, 1000)).toEqual({
      start: 0,
      end: 999,
    });
  });

  it("serves the whole file for signs, spaces and fractions", () => {
    for (const header of [
      "bytes=-1-5",
      "bytes=+1-5",
      "bytes= 0-5",
      "bytes=1.5-9",
    ])
      expect(parseRangeRequest(header, 1000), header).toBe("whole");
  });
});

describe("range headers", () => {
  it("writes the request and the response forms", () => {
    expect(rangeRequestHeader({ start: 0, end: 99 })).toBe("bytes=0-99");
    expect(contentRangeHeader({ start: 0, end: 99 }, 1000)).toBe(
      "bytes 0-99/1000",
    );
  });

  it("reads a Content-Range back, refusing one outside its file", () => {
    expect(parseContentRange("bytes 100-199/1000")).toEqual({
      start: 100,
      end: 199,
      size: 1000,
    });
    for (const header of [
      null,
      "bytes 0-99/*",
      "bytes */1000",
      "bytes 5-4/1000",
      "bytes 0-1000/1000",
    ])
      expect(parseContentRange(header), String(header)).toBeUndefined();
  });
});
