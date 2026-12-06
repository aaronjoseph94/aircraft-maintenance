/**
 * Responsibility: Pins when the Track flight button shows and where it
 *   leads.
 * Layer: Test. Vitest suite over server-rendered markup; never shipped.
 * Dependencies: src/components/TrackFlightLink.tsx, react-dom/server,
 *   src/data/demo.ts (seed), src/domain/model.ts (types).
 */
// @vitest-environment node
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { demoSnapshot } from "../data/demo";
import type { Snapshot } from "../domain/model";
import { TrackFlightLink } from "./TrackFlightLink";

const workspace = vi.hoisted(() => ({ snapshot: null as Snapshot | null }));
vi.mock("../data/store", () => ({
  useWorkspace: (select: (state: unknown) => unknown) => select(workspace),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: (props: { search: { aircraft: string }; children?: unknown }) =>
    h("a", { href: `/tracking?aircraft=${props.search.aircraft}` }, [
      props.children as never,
    ]),
}));

function render(snapshot: Snapshot) {
  workspace.snapshot = snapshot;
  const a = snapshot.aircraft[0];
  return renderToStaticMarkup(
    h(TrackFlightLink, { aircraftUuid: a.uuid, registration: a.registration }),
  );
}

it("shows nothing while the snapshot carries no tracking", () => {
  expect(render(demoSnapshot())).toBe("");
});

it("shows nothing to a member whose groups grant no tracking", () => {
  const s = demoSnapshot();
  const member = { ...s, user: s.members.find((m) => !m.isAdmin)! };
  expect(render({ ...member, tracking: { positions: [] } })).toBe("");
});

it("opens the screen on the aircraft once tracking is on", () => {
  const s: Snapshot = { ...demoSnapshot(), tracking: { positions: [] } };
  const html = render(s);
  expect(html).toContain(`/tracking?aircraft=${s.aircraft[0].registration}`);
  expect(html).toContain("Track flight");
});
