/**
 * Responsibility: Pins which aircraft the Overview's AD alerts name: a
 *   component AD names the aircraft the component is installed on.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/ADAlerts.tsx, src/data/demo.ts,
 *   src/domain/airworthiness.ts, react-dom/server.
 */
// @vitest-environment node
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { demoWorkspace } from "../data/demo";
import { blankAD } from "../domain/airworthiness";
import { ADAlerts } from "./ADAlerts";

const snapshot = demoWorkspace();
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
