/**
 * Responsibility: Pins the one provider HTTP call: its fixed hosts, the
 *   redirect refusal, the timeout, the size limit, that each failure is
 *   reported by reason with the same generic message, and which failures
 *   came before the request.
 * Layer: Test. Vitest suite with fetch stubbed; never shipped.
 * Dependencies: convex/trackingFetch.ts, src/domain/trackingProviders.ts.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  MAX_ANSWER_BYTES,
  TRACKING_HOSTS,
  fetchTracking,
} from "./trackingFetch";
import {
  TRACKING_UNAVAILABLE_MESSAGE,
  TrackingRequestRefused,
  TrackingUnavailable,
} from "../src/domain/trackingProviders";

const KEY = "placeholder-key-0123456789";
const PARAMS = { registration: "N206DF" };

afterEach(() => vi.unstubAllGlobals());

function stubFetch(answer: () => Promise<Response>) {
  const request = vi.fn<typeof fetch>().mockImplementation(answer);
  vi.stubGlobal("fetch", request);
  return request;
}

async function failure(): Promise<TrackingUnavailable> {
  const error = await fetchTracking(
    "flightaware",
    "position",
    PARAMS,
    KEY,
  ).catch((e: unknown) => e);
  if (!(error instanceof TrackingUnavailable)) throw error;
  return error;
}

describe("fetchTracking", () => {
  it("calls only the providers' fixed hosts, refusing redirects, with a timeout", async () => {
    const request = stubFetch(async () => new Response("{}"));
    await expect(
      fetchTracking("flightaware", "position", PARAMS, KEY),
    ).resolves.toEqual({});
    const [url, init] = request.mock.calls[0];
    expect(TRACKING_HOSTS.has(new URL(String(url)).hostname)).toBe(true);
    expect(init?.redirect).toBe("error");
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it("names each failure's reason, with the same message for all", async () => {
    stubFetch(async () => new Response("secret detail", { status: 503 }));
    expect((await failure()).reason).toBe("HTTP 503");
    stubFetch(async () => {
      throw new TypeError("redirect");
    });
    expect((await failure()).reason).toBe("network");
    stubFetch(async () => {
      throw new DOMException("late", "TimeoutError");
    });
    expect((await failure()).reason).toBe("timeout");
    stubFetch(async () => new Response("<html>"));
    const unreadable = await failure();
    expect(unreadable.reason).toBe("unreadable");
    expect(unreadable.message).toBe(TRACKING_UNAVAILABLE_MESSAGE);
  });

  it("reads a body that breaks off or times out after a 200 as billed", async () => {
    const brokenBody = (error: Error) => async () =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('{"flights":'));
            controller.error(error);
          },
        }),
      );
    stubFetch(brokenBody(new TypeError("connection reset")));
    expect((await failure()).reason).toBe("network");
    stubFetch(brokenBody(new DOMException("late", "TimeoutError")));
    expect((await failure()).reason).toBe("timeout");
  });

  it("stops reading an answer over the size limit", async () => {
    const big = "x".repeat(MAX_ANSWER_BYTES + 1);
    stubFetch(async () => new Response(`"${big}"`));
    expect((await failure()).reason).toBe("unreadable");
  });

  it("treats AirNav's success: false as a refusal", async () => {
    stubFetch(async () => new Response(JSON.stringify({ success: false })));
    const error = await fetchTracking("airnav", "position", PARAMS, KEY).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(TrackingUnavailable);
    expect((error as TrackingUnavailable).reason).toBe("refused");
  });

  it("refuses a bad registration before any request", async () => {
    const request = stubFetch(async () => new Response("{}"));
    const error = await fetchTracking(
      "flightaware",
      "position",
      { registration: "N1/x" },
      KEY,
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(TrackingRequestRefused);
    expect(String((error as Error).cause)).toContain(
      "Tracking needs a registration",
    );
    expect(request).not.toHaveBeenCalled();
  });

  it("refuses a provider flight id that would move the path, before any request", async () => {
    const request = stubFetch(async () => new Response("{}"));
    const error = await fetchTracking(
      "flightaware",
      "track",
      { providerFlightId: ".." },
      KEY,
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(TrackingRequestRefused);
    expect(request).not.toHaveBeenCalled();
  });
});
