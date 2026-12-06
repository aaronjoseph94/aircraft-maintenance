/**
 * Responsibility: The only HTTP call to a flight-tracking provider: one
 *   request to a fixed provider host, with a timeout and a size limit.
 * Layer: Server. Network helper for actions only; no Convex functions.
 * Dependencies: src/domain/trackingProviders, src/domain/trackingTypes.
 *
 * Provider text and the key never reach an error. A failure before the
 * request leaves is a TrackingRequestRefused (refunded); every failure after
 * it, a broken or slow body included, is a TrackingUnavailable with a reason
 * for logs (kept unless the adapter knows it unbilled). Both carry the same
 * generic message. No address comes from a person or an answer, and a
 * redirect is refused, so no call can be steered elsewhere.
 */
import {
  TRACKING_TIMEOUT_MS,
  TrackingRequestRefused,
  TrackingUnavailable,
  providerRefused,
  trackingRequest,
  type TrackingParams,
} from "../src/domain/trackingProviders";
import type {
  TrackingCall,
  TrackingProvider,
} from "../src/domain/trackingTypes";

/** The hosts tracking may call; an adapter's URL elsewhere is refused. */
export const TRACKING_HOSTS: ReadonlySet<string> = new Set([
  "aeroapi.flightaware.com",
  "api.radarbox.com",
  "fr24api.flightradar24.com",
]);

/** The largest answer read: a 5,000-point track is well under 1 MB. */
export const MAX_ANSWER_BYTES = 4_000_000;

/**
 * Makes one provider call and reads its JSON answer.
 *
 * @param provider - The active provider.
 * @param call - The call to make.
 * @param params - Its inputs, checked by the adapter before any request.
 * @param key - The opened provider key; sent in one header only.
 * @returns The answer, unvalidated: the adapters' readers validate it.
 * @throws {TrackingRequestRefused} Before any request: the adapter's caller
 *   fault, or a URL off `TRACKING_HOSTS` ("Tracking may call only its
 *   providers' hosts." as its cause).
 * @throws {TrackingUnavailable} With reason "network" (no answer, a
 *   redirect, or a body that broke off), "timeout" once `TRACKING_TIMEOUT_MS`
 *   passes before the whole answer arrives, "HTTP <status>", "unreadable"
 *   (not JSON, or over `MAX_ANSWER_BYTES`) or "refused" (a success status
 *   that is a refusal).
 */
export async function fetchTracking(
  provider: TrackingProvider,
  call: TrackingCall,
  params: TrackingParams,
  key: string,
): Promise<unknown> {
  const request = checkedRequest(provider, call, params, key);
  const fail = (reason: TrackingUnavailable["reason"]) =>
    new TrackingUnavailable(provider, call, reason);
  const signal = AbortSignal.timeout(TRACKING_TIMEOUT_MS);
  const response = await send(request, signal, fail);
  if (!response.ok) {
    await response.body?.cancel();
    throw fail(`HTTP ${response.status}`);
  }
  const json = await readJson(response, signal, fail);
  if (providerRefused(provider, json)) throw fail("refused");
  return json;
}

// The adapter's request on an allowed host; anything refused here is
// raised before a byte leaves, so its reservation is refunded.
function checkedRequest(
  provider: TrackingProvider,
  call: TrackingCall,
  params: TrackingParams,
  key: string,
): ReturnType<typeof trackingRequest> {
  try {
    const request = trackingRequest(provider, call, params, key);
    assertProviderHost(request.url);
    return request;
  } catch (error) {
    throw new TrackingRequestRefused(provider, call, error);
  }
}

function assertProviderHost(url: string): void {
  const parsed = new URL(url);
  const fixed =
    parsed.protocol === "https:" &&
    TRACKING_HOSTS.has(parsed.hostname) &&
    !parsed.port &&
    !parsed.username &&
    !parsed.password;
  if (!fixed) throw new Error("Tracking may call only its providers' hosts.");
}

// A thrown fetch is a timeout when the signal fired, else no answer at all
// (a redirect refused counts here: the provider may still have billed).
async function send(
  request: ReturnType<typeof trackingRequest>,
  signal: AbortSignal,
  fail: (reason: TrackingUnavailable["reason"]) => TrackingUnavailable,
): Promise<Response> {
  try {
    return await fetch(request.url, {
      method: request.method,
      headers: request.headers,
      body: request.body,
      redirect: "error",
      signal,
    });
  } catch (error) {
    throw fail(timedOut(error, signal) ? "timeout" : "network");
  }
}

function timedOut(error: unknown, signal: AbortSignal): boolean {
  return (
    signal.aborted || (error instanceof Error && error.name === "TimeoutError")
  );
}

async function readJson(
  response: Response,
  signal: AbortSignal,
  fail: (reason: TrackingUnavailable["reason"]) => TrackingUnavailable,
): Promise<unknown> {
  let text: string | undefined;
  try {
    text = await readUpTo(response, MAX_ANSWER_BYTES);
  } catch (error) {
    // The provider answered with a success status, so it may have billed:
    // a body that breaks off or outlasts the timeout is kept, not refunded.
    throw fail(timedOut(error, signal) ? "timeout" : "network");
  }
  if (text === undefined) throw fail("unreadable");
  try {
    return JSON.parse(text);
  } catch {
    // The provider answered something that is not JSON: a failure that may
    // have been billed, reported without its text.
    throw fail("unreadable");
  }
}

// The body as text, or undefined once it passes `maxBytes`; the rest is
// cancelled unread.
async function readUpTo(
  response: Response,
  maxBytes: number,
): Promise<string | undefined> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) return text + decoder.decode();
    size += chunk.value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      return undefined;
    }
    text += decoder.decode(chunk.value, { stream: true });
  }
}
