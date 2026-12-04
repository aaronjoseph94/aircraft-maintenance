/**
 * Responsibility: Compares two texts line by line, for a reader reviewing a
 *   change.
 * Layer: Domain. Pure functions shared by the browser and Convex; no I/O,
 *   no React.
 * Dependencies: none.
 */

/** One line of a comparison: in both texts, or in only one of them. */
export interface DiffLine {
  kind: "same" | "removed" | "added";
  text: string;
}

// The matching table holds one count per pair of differing lines, a million
// at most (a 1,000-line change each way), so a browser compares in well
// under a second. Past it the middle is listed whole: true, only coarser.
const MAX_TABLE_CELLS = 1_000_000;

/**
 * Lists the lines two texts share and the lines only one of them holds.
 *
 * @param before - The older text.
 * @param after - The newer text.
 * @returns Every line of both texts once, in reading order: "same" for a
 *   line both keep, "removed" for one only in `before`, "added" for one only
 *   in `after`. The fewest lines are marked changed, except that a differing
 *   middle of more than a million line pairs is all removed, then all added.
 */
export function diffLines(before: string, after: string): DiffLine[] {
  const a = before.split(/\r?\n/);
  const b = after.split(/\r?\n/);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (
    end < a.length - start &&
    end < b.length - start &&
    a[a.length - 1 - end] === b[b.length - 1 - end]
  )
    end++;
  return [
    ...linesOf(a.slice(0, start), "same"),
    ...diffMiddle(
      a.slice(start, a.length - end),
      b.slice(start, b.length - end),
    ),
    ...linesOf(a.slice(a.length - end), "same"),
  ];
}

function diffMiddle(a: string[], b: string[]): DiffLine[] {
  if (a.length * b.length > MAX_TABLE_CELLS)
    return [...linesOf(a, "removed"), ...linesOf(b, "added")];
  const common = commonLengths(a, b);
  const lines: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      lines.push({ kind: "same", text: a[i] });
      i++;
      j++;
    } else if (common[i + 1][j] >= common[i][j + 1])
      lines.push({ kind: "removed", text: a[i++] });
    else lines.push({ kind: "added", text: b[j++] });
  }
  return [
    ...lines,
    ...linesOf(a.slice(i), "removed"),
    ...linesOf(b.slice(j), "added"),
  ];
}

// common[i][j] is how many lines a[i..] and b[j..] can keep in common.
function commonLengths(a: string[], b: string[]): Uint32Array[] {
  const common = Array.from(
    { length: a.length + 1 },
    () => new Uint32Array(b.length + 1),
  );
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      common[i][j] =
        a[i] === b[j]
          ? common[i + 1][j + 1] + 1
          : Math.max(common[i + 1][j], common[i][j + 1]);
  return common;
}

function linesOf(texts: string[], kind: DiffLine["kind"]): DiffLine[] {
  return texts.map((text) => ({ kind, text }));
}
