/**
 * Responsibility: Downloads a reference manual's bytes through its file link,
 *   in ranged parts, and says plainly why a download failed.
 * Layer: Data. Browser fetch and streams; no React, nothing stored.
 * Dependencies: src/domain/byteRanges.ts.
 *
 * A Convex HTTP action sends at most 100 MiB and drops the rest, which the
 * browser reports only as "Failed to fetch" (convex/fileTokens.ts). Manuals
 * run past 170 MB, so each part is a separate request well under that cap.
 */
import {
  parseContentRange,
  rangeRequestHeader,
  type ReceivedRange,
} from "../domain/byteRanges";

/**
 * The bytes asked for per request. Under the 20 MiB an HTTP action may send
 * on the pinned local backend (`npm run dev:local`) as well as production's
 * 100 MiB, so development and production download alike.
 */
export const MANUAL_PART_BYTES = 16 * 1024 * 1024;

const CONNECTION_LOST =
  "The manual could not be downloaded because the connection to the file server was lost. Check the connection and try again.";
const LINK_EXPIRED =
  "The link to this manual expired before it finished downloading. Open the manual again.";
const FILE_GONE =
  "This manual's file is no longer stored. Ask a Flight Program administrator to upload it again.";
const BAD_REPLY =
  "The file server sent an unexpected reply, so the manual was not downloaded. Try again; if it keeps happening, tell a system administrator.";
const ACCESS_ENDED =
  "You no longer have access to this manual, so the download stopped.";
const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;

// What a fetch body yields; a Blob takes only bytes over a plain ArrayBuffer.
type Bytes = Uint8Array<ArrayBuffer>;

/** A manual download that failed, with a message to show the user as is. */
export class ManualDownloadError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "ManualDownloadError";
  }
}

/** Issues a fresh file link to the manual (Backend.openManual). */
export type OpenManualLink = () => Promise<string>;

/**
 * Streams a manual's bytes, asking for {@link MANUAL_PART_BYTES} at a time
 * until the size the server reports has arrived. A server that sends the
 * whole file at once (a `blob:` link, as the demo issues, or a link signed
 * before ranges) is read as is.
 *
 * @param openLink - Issues a link; called once, and again when the link
 *   expires part-way, at most once per part. A `blob:` link is released once
 *   read.
 * @param signal - Stops the download; the stream then errors with the
 *   signal's reason.
 * @returns A stream that errors with {@link ManualDownloadError}: "The
 *   manual could not be downloaded because the connection to the file server
 *   was lost…" for a network failure, "This manual's file is no longer
 *   stored…" for a 404, "The link to this manual expired…" for a 403 after a
 *   fresh link, "You no longer have access to this manual, so the download
 *   stopped." when a fresh link is refused, "The file server sent an
 *   unexpected reply…" for a wrong, short or surplus part, and a message
 *   naming the HTTP status otherwise.
 */
export function streamManualFile(
  openLink: OpenManualLink,
  signal?: AbortSignal,
): ReadableStream<Uint8Array> {
  const parts = readParts(openLink, signal);
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const { done, value } = await parts.next();
      if (done) controller.close();
      else controller.enqueue(value);
    },
    async cancel() {
      await parts.return(undefined);
    },
  });
}

/**
 * Downloads a whole manual, as {@link streamManualFile} does.
 *
 * @returns The file as a PDF blob.
 * @throws {ManualDownloadError} As streamManualFile; the signal's reason
 *   when it is aborted.
 */
export async function downloadManualFile(
  openLink: OpenManualLink,
  signal?: AbortSignal,
): Promise<Blob> {
  const parts: Bytes[] = [];
  for await (const part of readParts(openLink, signal)) parts.push(part);
  return new Blob(parts, { type: "application/pdf" });
}

async function* readParts(openLink: OpenManualLink, signal?: AbortSignal) {
  const link = { url: await openLink(), renewed: false };
  try {
    let next = 0;
    let size = Infinity;
    for (let parts = 0; next < size; parts++) {
      // Every accepted part starts at `next` and holds at least one byte, so
      // a file never takes more requests than it has bytes; this bound only
      // stops a loop should that start check ever be broken.
      if (parts > size) throw new ManualDownloadError(BAD_REPLY);
      const response = await fetchPart(openLink, link, next, signal);
      if (response.status === 200 && next === 0) {
        yield* readBody(response, signal);
        return;
      }
      const part = assertPart(response, next, size);
      const received = yield* readBody(response, signal);
      if (received !== part.end - part.start + 1)
        throw new ManualDownloadError(BAD_REPLY);
      next = part.end + 1;
      size = part.size;
      link.renewed = false;
    }
  } finally {
    // The demo makes a blob URL for each open; it is ours to free.
    if (link.url.startsWith("blob:")) URL.revokeObjectURL(link.url);
  }
}

// One part, asking for a fresh link once when the current one has expired: a
// slow connection can outlast its five minutes, even more than once.
async function fetchPart(
  openLink: OpenManualLink,
  link: { url: string; renewed: boolean },
  start: number,
  signal?: AbortSignal,
) {
  const response = await requestPart(link.url, start, signal);
  if (response.status !== HTTP_FORBIDDEN || link.renewed) return response;
  await response.body?.cancel();
  link.url = await renewLink(openLink, signal);
  link.renewed = true;
  return requestPart(link.url, start, signal);
}

// A renewal runs the reader's access check again (fileLinks.links), so a
// refusal there means their access ended mid-download, not a lost connection.
async function renewLink(openLink: OpenManualLink, signal?: AbortSignal) {
  try {
    return await openLink();
  } catch (error) {
    if (signal?.aborted) throw signal.reason;
    throw new ManualDownloadError(ACCESS_ENDED, { cause: error });
  }
}

// A blob: URL is read whole: not every browser serves a range of one.
async function requestPart(url: string, start: number, signal?: AbortSignal) {
  const end = start + MANUAL_PART_BYTES - 1;
  const headers: HeadersInit = url.startsWith("blob:")
    ? {}
    : { Range: rangeRequestHeader({ start, end }) };
  try {
    return await fetch(url, { headers, signal });
  } catch (error) {
    throw networkFailure(error, signal);
  }
}

// A part must start where the last ended and describe the same file, so a
// file replaced mid-download is never stitched from two versions.
function assertPart(
  response: Response,
  start: number,
  size: number,
): ReceivedRange {
  if (response.status === HTTP_NOT_FOUND)
    throw new ManualDownloadError(FILE_GONE);
  if (response.status === HTTP_FORBIDDEN)
    throw new ManualDownloadError(LINK_EXPIRED);
  if (!response.ok)
    throw new ManualDownloadError(
      `The manual could not be downloaded (the file server answered ${response.status}). Try again; if it keeps happening, tell a system administrator.`,
    );
  const part = parseContentRange(response.headers.get("Content-Range"));
  const sameFile = size === Infinity || part?.size === size;
  if (response.status !== 206 || part?.start !== start || !sameFile)
    throw new ManualDownloadError(BAD_REPLY);
  return part;
}

// Yields the body's chunks and returns how many bytes they held; stopped
// early, it cancels the rest of the body so the download stops too.
async function* readBody(response: Response, signal?: AbortSignal) {
  if (!response.body) throw new ManualDownloadError(BAD_REPLY);
  const reader = response.body.getReader();
  let received = 0;
  let finished = false;
  try {
    let chunk = await readChunk(reader, signal);
    for (; !chunk.done; chunk = await readChunk(reader, signal)) {
      received += chunk.value.byteLength;
      yield chunk.value;
    }
    finished = true;
  } finally {
    if (!finished) await stopBody(reader);
  }
  return received;
}

async function stopBody(reader: ReadableStreamDefaultReader<Bytes>) {
  try {
    await reader.cancel();
  } catch {
    // A body that already failed has nothing left to stop.
  }
}

async function readChunk(
  reader: ReadableStreamDefaultReader<Bytes>,
  signal?: AbortSignal,
) {
  try {
    return await reader.read();
  } catch (error) {
    throw networkFailure(error, signal);
  }
}

// The browser's own TypeError ("Failed to fetch", "network error") tells the
// user nothing; an abort stays an abort, so callers can tell a cancel.
function networkFailure(error: unknown, signal?: AbortSignal): unknown {
  if (signal?.aborted) return signal.reason;
  return new ManualDownloadError(CONNECTION_LOST, { cause: error });
}
