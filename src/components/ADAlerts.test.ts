/**
 * Responsibility: Pins the Overview's AD alerts: unsettled ADs only, for
 *   one aircraft or all, no links in pilot view, and a component AD named
 *   for the aircraft the component is installed on.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/ADAlerts.tsx, src/data/demo.ts,
 *   src/domain/airworthiness.ts, react-dom/server.
 */
// @vitest-environment node
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { demoWorkspace } from "../data/demo";
import { blankAD, type AD } from "../domain/airworthiness";
import { ADAlerts } from "./ADAlerts";

const snapshot = demoWorkspace();
const demoUser = snapshot.user;
vi.mock("../data/store", () => {
  const state = () => ({ snapshot });
  const useWorkspace = (select?: (s: ReturnType<typeof state>) => unknown) =>
    select ? select(state()) : state();
  return { useWorkspace };
});
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children?: unknown }) =>
    createElement("a", null, children as never),
}));

it("names the aircraft a component AD's component is installed on", () => {
  const engine = (snapshot.management ?? []).find(
    (r) => r.kind === "component" && r.aircraftUuid === "demo-206",
  );
  if (!engine) throw new Error("The demo has no component on N206DF.");
  // Stored against the component alone, with no aircraft of its own.
  const ad = blankAD("");
  ad.componentUuid = engine.uuid;
  ad.source.number = "2030-01-01";
  snapshot.airworthiness = [ad];
  const html = renderToStaticMarkup(createElement(ADAlerts));
  expect(html).toContain("AD 2030-01-01");
  expect(html).toContain('dash-reg-chip">N206DF<');
});

afterEach(() => {
  snapshot.user = demoUser;
});

it("alerts on unsettled ADs, for one aircraft or all", () => {
  snapshot.airworthiness = [
    needingReview("demo-206", "2031-01-01"),
    needingReview("demo-208", "2031-02-02"),
    {
      ...needingReview("demo-206", "2031-03-03"),
      reviewRequired: false,
      applicability: "Superseded",
    },
  ];
  const all = renderToStaticMarkup(createElement(ADAlerts));
  expect(all).toContain("AD 2031-01-01");
  expect(all).toContain("AD 2031-02-02");
  expect(all).not.toContain("AD 2031-03-03");
  const one = renderToStaticMarkup(
    createElement(ADAlerts, { aircraftUuid: "demo-206" }),
  );
  expect(one).toContain("AD 2031-01-01");
  expect(one).not.toContain("AD 2031-02-02");
});

it("gives pilot view the ADs as plain text, with no links", () => {
  snapshot.airworthiness = [needingReview("demo-206", "2031-01-01")];
  snapshot.user = { ...demoUser, isAdmin: false, groupIds: ["demo-pilots"] };
  const html = renderToStaticMarkup(createElement(ADAlerts));
  expect(html).toContain("AD 2031-01-01");
  expect(html).not.toContain("<a>");
});

// An AD flagged for review is unsettled whatever its tasks say.
function needingReview(aircraftUuid: string, number: string): AD {
  const ad = blankAD(aircraftUuid);
  ad.uuid = number;
  ad.source.number = number;
  ad.reviewRequired = true;
  return ad;
}
