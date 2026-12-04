/**
 * Responsibility: Pins the line-by-line comparison of two texts.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/domain/lineDiff.ts.
 */
import { describe, expect, it } from "vitest";
import { diffLines } from "./lineDiff";

const marked = (before: string, after: string) =>
  diffLines(before, after).map(
    (line) =>
      `${{ same: " ", removed: "-", added: "+" }[line.kind]}${line.text}`,
  );

describe("diffLines", () => {
  it("marks every line the same when nothing changed", () => {
    expect(marked("a\nb", "a\nb")).toEqual([" a", " b"]);
  });

  it("lists a changed line as removed, then added, between the same lines", () => {
    expect(marked("a\nb\nc", "a\nB\nc")).toEqual([" a", "-b", "+B", " c"]);
  });

  it("matches the lines both texts keep, however far apart", () => {
    expect(marked("x\na\nb\nc\ny", "x\nb\nnew\nc\ny")).toEqual([
      " x",
      "-a",
      " b",
      "+new",
      " c",
      " y",
    ]);
  });

  it("lists added and removed lines at either end", () => {
    expect(marked("a\nb", "z\na\nb\nc")).toEqual(["+z", " a", " b", "+c"]);
    expect(marked("z\na\nb\nc", "a\nb")).toEqual(["-z", " a", " b", "-c"]);
  });

  it("treats a Windows line break as a line break", () => {
    expect(marked("a\r\nb", "a\nb")).toEqual([" a", " b"]);
  });

  it("lists a differing middle too large to match as removed, then added", () => {
    const before = Array.from({ length: 1001 }, (_, n) => `old ${n}`);
    const after = Array.from({ length: 1001 }, (_, n) => `new ${n}`);
    after[500] = before[500];
    const lines = diffLines(before.join("\n"), after.join("\n"));
    expect(lines.filter((line) => line.kind === "same")).toEqual([]);
    expect(lines.slice(0, 1001).every((line) => line.kind === "removed")).toBe(
      true,
    );
    expect(lines).toHaveLength(2002);
  });

  it("still matches a middle at the table's limit", () => {
    const before = Array.from({ length: 1000 }, (_, n) => `old ${n}`);
    const after = Array.from({ length: 1000 }, (_, n) => `new ${n}`);
    after[500] = before[500];
    const lines = diffLines(before.join("\n"), after.join("\n"));
    expect(lines.filter((line) => line.kind === "same")).toEqual([
      { kind: "same", text: "old 500" },
    ]);
  });
});
