/**
 * Responsibility: One guarded read from the install's Convex site: a time
 *   limit, no redirect, a 200 of an accepted type, and a body size cap.
 * Layer: Config. Worker code, never wrangler's main module; reads only the
 *   URL its caller built from the validated CONVEX_SITE_URL.
 * Dependencies: none.
 *
 * Whatever Convex answers is untrusted here: the Worker serves it under the
 * app's own origin, so only what passes these checks goes on, and a failure
 * is named by a fixed reason that never quotes a body or URL.
 */

/** Fetch as the Worker's dependencies give it. */
export type UpstreamFetch = (
  url: string,
  init: RequestInit,
) => Promise<Response>;

/** What a read accepts. */
export interface UpstreamLimits {
  /** Media types accepted, lower case, without parameters. */
  types: readonly string[];
  /** The largest body accepted, in bytes. */
  maxBytes: number;
  /** How long the answer and its whole body may take. */
  timeoutMs: number;
}

/** An accepted answer: its media type, one of the limits', and its body. */
export interface UpstreamBody {
  type: string;
  bytes: Uint8Array<ArrayBuffer>;
}

/** A refused or failed read, named by a reason safe to log. */
export class UpstreamError extends Error {
  /**
   * @param reason - Fixed text, never a value from the answer.
   * @param status - The answer's status, when one came that was not 200.
   */
  constructor(
    reason: string,
    readonly status?: number,
  ) {
    super(reason);
  }
}

/**
 * Reads one answer from the install's Convex site.
 *
 * @param url - The site origin plus a path the caller built.
 * @param limits - The accepted types, the size cap and the time limit.
 * @param fetch - The runtime's fetch, or a fake.
 * @returns The answer's media type and body.
 * @throws {UpstreamError} For a network error, a redirect or any status but
 *   200 (`status` set), another media type, a body over `maxBytes` (by its
 *   Content-Length or as it streams), or no whole answer within
 *   `timeoutMs`, which also aborts the request.
 */
export async function readUpstream(
  url: string,
  limits: UpstreamLimits,
  fetch: UpstreamFetch,
): Promise<UpstreamBody> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new UpstreamError("no answer in time"));
    }, limits.timeoutMs);
  });
  try {
    const read = fetchChecked(url, limits, controller.signal, fetch);
    return await Promise.race([read, timeout]);
  } catch (error) {
    if (error instanceof UpstreamError) throw error;
    throw new UpstreamError(reasonOf(error));
  } finally {
    clearTimeout(timer);
  }
}

/**
 * A failure's reason, safe to log.
 *
 * @param error - Anything a read threw.
 * @returns An {@link UpstreamError}'s fixed reason, else the error's class
 *   name: other messages can quote a body or URL.
 */
export function reasonOf(error: unknown): string {
  if (error instanceof UpstreamError) return error.message;
  return error instanceof Error ? error.name : "unknown error";
}

async function fetchChecked(
  url: string,
  limits: UpstreamLimits,
  signal: AbortSignal,
  fetch: UpstreamFetch,
): Promise<UpstreamBody> {
  const response = await fetch(url, {
    signal,
    // A redirect would send the read, and trust, to another host.
    redirect: "manual",
    headers: { Accept: limits.types.join(", ") },
  });
  if (response.status !== 200) {
    await response.body?.cancel();
    throw new UpstreamError(`status ${response.status}`, response.status);
  }
  const type = mediaTypeOf(response);
  if (!limits.types.includes(type)) {
    await response.body?.cancel();
    throw new UpstreamError("type not accepted");
  }
  return { type, bytes: await readCapped(response, limits.maxBytes) };
}

function mediaTypeOf(response: Response): string {
  const type = response.headers.get("Content-Type") ?? "";
  return type.split(";")[0].trim().toLowerCase();
}

// Counts bytes as they stream, so an oversized body is refused before it is
// all in memory, whatever Content-Length claims.
async function readCapped(
  response: Response,
  maxBytes: number,
): Promise<Uint8Array<ArrayBuffer>> {
  const declared = Number(response.headers.get("Content-Length") ?? 0);
  if (declared > maxBytes) {
    await response.body?.cancel();
    throw new UpstreamError("body too large");
  }
  if (response.body === null) return new Uint8Array(0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (let next = await reader.read(); !next.done; next = await reader.read()) {
    size += next.value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      throw new UpstreamError("body too large");
    }
    chunks.push(next.value);
  }
  return concatBytes(chunks, size);
}

function concatBytes(
  chunks: Uint8Array[],
  size: number,
): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}
