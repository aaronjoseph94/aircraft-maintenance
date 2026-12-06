/**
 * Responsibility: Pins the host allow-list of the provider call: an adapter
 *   URL off `TRACKING_HOSTS` is refused before any request.
 * Layer: Test. Vitest suite with the adapter's request and fetch stubbed.
 * Dependencies: convex/trackingFetch.ts, src/domain/trackingProviders.ts.
 *
 * Every adapter builds its URL from a constant today, so the allow-list is
 * defence in depth; this suite replaces the adapter's request to reach it.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchTracking } from "./trackingFetch";
import {
  TrackingRequestRefused,
  trackingRequest,
} from "../src/domain/trackingProviders";

vi.mock("../src/domain/trackingProviders", async (original) => ({
  ...(await original<typeof import("../src/domain/trackingProviders")>()),
  trackingRequest: vi.fn(),
}));

const KEY = "placeholder-key-0123456789";
const OFF_LIST = [
  "http://aeroapi.flightaware.com/aeroapi/flights/N1",
  "https://example.test/aeroapi/flights/N1",
  "https://aeroapi.flightaware.com:8443/aeroapi/flights/N1",
  "https://user:pass@aeroapi.flightaware.com/aeroapi/flights/N1",
  "https://aeroapi.flightaware.com.example.test/flights/N1",
];

afterEach(() => vi.unstubAllGlobals());

describe("the provider host allow-list", () => {
  it.each(OFF_LIST)("refuses %s before any request", async (url) => {
    vi.mocked(trackingRequest).mockReturnValue({
      url,
      method: "GET",
      headers: {},
    });
    const request = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", request);
    const error = await fetchTracking(
      "flightaware",
      "position",
      { registration: "N1" },
      KEY,
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(TrackingRequestRefused);
    expect(String((error as Error).cause)).toContain(
      "Tracking may call only its providers' hosts.",
    );
    expect(request).not.toHaveBeenCalled();
  });

  it("lets a fixed host through", async () => {
    vi.mocked(trackingRequest).mockReturnValue({
      url: "https://aeroapi.flightaware.com/aeroapi/flights/N1",
      method: "GET",
      headers: {},
    });
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", request);
    await expect(
      fetchTracking("flightaware", "position", { registration: "N1" }, KEY),
    ).resolves.toEqual({});
    expect(request).toHaveBeenCalledTimes(1);
  });
});
