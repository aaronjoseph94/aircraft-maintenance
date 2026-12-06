/**
 * Responsibility: Reads and writes the HTTP byte-range headers that let a
 *   large stored file travel in parts.
 * Layer: Domain. Pure functions shared by the browser and Convex; no I/O.
 * Dependencies: none.
 *
 * A Convex HTTP action sends at most 100 MiB, so a manual larger than that
 * reaches the browser as several ranged responses (RFC 9110 §14).
 */

/** A run of a file's bytes, both ends inclusive, as HTTP ranges count them. */
export interface ByteRange {
  start: number;
  end: number;
}

/** A part of a file as a 206 response describes it, with the file's size. */
export interface ReceivedRange extends ByteRange {
  size: number;
}

/**
 * The Range request header value asking for one run of bytes.
 *
 * @returns For example `bytes=0-99` for the first 100 bytes.
 */
export function rangeRequestHeader({ start, end }: ByteRange): string {
  return `bytes=${start}-${end}`;
}

/**
 * Reads a Range request header against a file of `size` bytes: `bytes=a-b`,
 * `bytes=a-` and the suffix form `bytes=-n`.
 *
 * @param header - The request's Range header, or null when it has none.
 * @param size - The file's size in bytes.
 * @returns The range, its end clamped to the file's last byte; `"whole"`
 *   when there is no header or it is not one byte range (several ranges,
 *   another unit, or a malformed one, which RFC 9110 lets a server ignore);
 *   `"unsatisfiable"` when it starts at or past the end, or is an empty
 *   suffix.
 */
export function parseRangeRequest(
  header: string | null,
  size: number,
): ByteRange | "whole" | "unsatisfiable" {
  const match = header?.trim().match(/^bytes=(\d*)-(\d*)$/);
  if (!match || (!match[1] && !match[2])) return "whole";
  const last = size - 1;
  if (!match[1]) return suffixRange(Number(match[2]), size);
  const start = Number(match[1]);
  const end = match[2] ? Number(match[2]) : last;
  if (start > last) return "unsatisfiable";
  if (end < start) return "whole";
  return { start, end: Math.min(end, last) };
}

/**
 * The Content-Range response header value for a part of a file.
 *
 * @returns For example `bytes 0-99/1000`.
 */
export function contentRangeHeader(
  { start, end }: ByteRange,
  size: number,
): string {
  return `bytes ${start}-${end}/${size}`;
}

/**
 * Reads the Content-Range header of a 206 response.
 *
 * @returns The part and the whole file's size, or undefined when the header
 *   is missing, malformed, names an unknown size (`*`) or does not fit
 *   inside the file.
 */
export function parseContentRange(
  header: string | null,
): ReceivedRange | undefined {
  const match = header?.trim().match(/^bytes (\d+)-(\d+)\/(\d+)$/);
  if (!match) return undefined;
  const [start, end, size] = match.slice(1).map(Number);
  if (end < start || end >= size) return undefined;
  return { start, end, size };
}

function suffixRange(
  length: number,
  size: number,
): ByteRange | "unsatisfiable" {
  if (length === 0 || size === 0) return "unsatisfiable";
  return { start: Math.max(0, size - length), end: size - 1 };
}
