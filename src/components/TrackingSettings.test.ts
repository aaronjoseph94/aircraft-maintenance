/**
 * Responsibility: Pins Settings → System → Flight tracking: who sees it, its
 *   status pill and spend lines, the providers with their key buttons, and
 *   how the price table turns typed text into prices and refusals.
 * Layer: Test. Vitest suite over server-rendered markup; never shipped.
 * Dependencies: src/components/TrackingSettings.tsx, ./TrackingPrices,
 *   react-dom/server, src/data/demo.ts (seed), src/domain (tracking,
 *   trackingTypes).
 */
// @vitest-environment node
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { demoSnapshot } from "../data/demo";
import { DEFAULT_TRACKING_SETTINGS } from "../domain/tracking";
import type { TrackingStatus } from "../domain/trackingTypes";
import { priceDraftOf, priceProblem, pricesOf } from "./TrackingPrices";
import { TrackingSettings } from "./TrackingSettings";

const workspace = vi.hoisted(() => ({ state: {} as Record<string, unknown> }));
vi.mock("../data/store", () => ({
  useWorkspace: (select?: (state: unknown) => unknown) =>
    select ? select(workspace.state) : workspace.state,
}));

const PRICES = DEFAULT_TRACKING_SETTINGS.prices;

function status(over: Partial<TrackingStatus> = {}): TrackingStatus {
  return {
    ...DEFAULT_TRACKING_SETTINGS,
    configured: false,
    spent: 0,
    spentUsd: 0,
    nearCap: false,
    month: "2026-12",
    unit: "usd",
    ...over,
  };
}

function render(tracking?: { status?: TrackingStatus }, admin = true) {
  const s = demoSnapshot();
  const user = admin ? s.user : s.members.find((m) => !m.isAdmin)!;
  const snapshot = {
    ...s,
    user,
    tracking: tracking && { ...tracking, positions: [] },
  };
  workspace.state = { snapshot, online: true, connected: true, demo: false };
  return renderToStaticMarkup(h(TrackingSettings));
}

beforeEach(() => {
  workspace.state = {};
});

describe("the panel", () => {
  it("shows only a system administrator whose snapshot carries the status", () => {
    expect(render(undefined)).toBe("");
    expect(render({ status: status() }, false)).toBe("");
    expect(render({})).toBe("");
  });

  it("says off, needs a key, or on, and the month's spend against $50", () => {
    expect(render({ status: status() })).toContain(">Off<");
    expect(render({ status: status({ enabled: true }) })).toContain(
      ">Needs a key<",
    );
    const on = render({
      status: status({ enabled: true, configured: true, spentUsd: 12.5 }),
    });
    expect(on).toContain(">On<");
    expect(on).toContain("This month: $12.50 of $50.00");
  });

  it("warns at 80% of the budget", () => {
    expect(render({ status: status({ nearCap: true }) })).toContain(
      "80% of this month&#x27;s tracking budget is used.",
    );
  });

  it("offers each provider's key, never showing one", () => {
    const html = render({ status: status({ configured: true }) });
    expect(html).toContain('aria-label="Update FlightAware AeroAPI key"');
    expect(html).toContain('aria-label="Update AirNav Radar key"');
    expect(html).toContain("Key saved");
    expect(html).not.toMatch(/enc:v\d/);
  });
});

describe("the price table", () => {
  it("reads typed prices back as the saved table", () => {
    expect(pricesOf(priceDraftOf(PRICES), PRICES)).toEqual(PRICES);
  });

  it("refuses a price that is not a number above 0", () => {
    const draft = priceDraftOf(PRICES);
    expect(priceProblem(pricesOf(draft, PRICES))).toBe("");
    const typo = {
      ...draft,
      flightaware: { ...draft.flightaware, track: "x" },
    };
    expect(priceProblem(pricesOf(typo, PRICES))).toBe(
      "Enter each price and a credit's cost as a number above 0.",
    );
    const zero = { ...draft, airnav: { ...draft.airnav, usdPerCredit: "0" } };
    expect(priceProblem(pricesOf(zero, PRICES))).not.toBe("");
  });
});
