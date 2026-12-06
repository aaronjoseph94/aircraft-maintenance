/**
 * Responsibility: Pins who sees which parts of a work order's costs panel and
 *   when it offers changes. Adding and removing need a browser.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/WorkOrderCosts.tsx, src/data/demo.ts
 *   (demoSnapshot), src/domain/costs.ts (mocked totals), react-dom/server.
 */
// @vitest-environment node
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { demoSnapshot } from "../data/demo";
import type { Snapshot } from "../domain/model";
import type { WorkOrder } from "../domain/workOrders";
import {
  LABOR_SORTS,
  OTHER_SORTS,
  PART_SORTS,
  WorkOrderCosts,
} from "./WorkOrderCosts";
import { sortRows } from "../domain/tableView";

const base = demoSnapshot();
const workspace = { snapshot: base as Snapshot, online: true, connected: true };
vi.mock("../data/store", () => ({
  useWorkspace: Object.assign(() => workspace, { getState: () => workspace }),
}));
const labor = (uuid: string, technician: string, createdBy: string) => ({
  uuid,
  date: "2026-11-01",
  technician,
  seconds: 3600,
  createdBy,
});
vi.mock("../domain/costs", async (original) => ({
  ...(await original<typeof import("../domain/costs")>()),
  workOrderCosts: () => ({
    labor: [labor("a", "Mine", base.user.id), labor("b", "Theirs", "other")],
    parts: [],
    other: [],
    laborCents: 0,
    partsCents: 0,
    otherCents: 0,
    totalCents: 0,
    laborSeconds: 7200,
  }),
}));

const maintainer = {
  ...base,
  user: { ...base.user, isAdmin: false, groupIds: ["maint"] },
  groups: [
    { ...base.groups[0], id: "maint", permissions: ["read", "maintenance"] },
  ],
} as Snapshot;
const pilot = {
  ...base,
  user: { ...base.user, isAdmin: false, groupIds: ["demo-pilots"] },
} as Snapshot;
const order = (status: string) =>
  ({ uuid: "wo", aircraftUuid: "demo-206", status }) as WorkOrder;
const render = (snapshot: Snapshot, status = "open") => {
  workspace.snapshot = snapshot;
  return renderToStaticMarkup(
    createElement(WorkOrderCosts, { order: order(status) }),
  );
};

// The Rate column's sortable header, up to its sort arrow.
const RATE_HEADER = 'class="dt-sort">Rate<';

describe("WorkOrderCosts", () => {
  it("shows administrators amounts, parts and other costs", () => {
    const html = render(base);
    for (const text of ["Total", RATE_HEADER, "Parts issued", "Other costs"])
      expect(html).toContain(text);
  });

  it("shows maintainers labor only", () => {
    const html = render(maintainer);
    expect(html).toContain("Add labor");
    for (const text of ["Total", RATE_HEADER, "Parts issued", "Other costs"])
      expect(html).not.toContain(text);
  });

  it("lets a maintainer remove only labor they recorded", () => {
    const html = render(maintainer);
    expect(html).toContain("Remove labor for Mine");
    expect(html).not.toContain("Remove labor for Theirs");
  });

  it("offers no changes on a closed order or without a connection", () => {
    expect(render(base, "completed")).not.toContain("Add labor");
    workspace.connected = false;
    expect(render(base)).not.toContain("Add labor");
    workspace.connected = true;
  });

  it("renders nothing for a user without maintenance permission", () => {
    expect(render(pilot)).toBe("");
  });
});

describe("cost table sorts", () => {
  it("orders labor by technician, parts by amount and other costs by date", () => {
    type Labor = Parameters<typeof LABOR_SORTS.technician.value>[0];
    type Part = Parameters<typeof PART_SORTS.amount.value>[0];
    type Other = Parameters<typeof OTHER_SORTS.date.value>[0];
    const labor = ["Maya", "Ali", "Kim"].map(
      (technician) => ({ technician }) as Labor,
    );
    const parts = [300, 100, 200].map((totalCents) => ({ totalCents }) as Part);
    const other = ["2026-03-01", "2026-01-01", "2026-02-01"].map(
      (date) => ({ date }) as Other,
    );
    expect(
      sortRows(labor, LABOR_SORTS.technician, "asc").map((e) => e.technician),
    ).toEqual(["Ali", "Kim", "Maya"]);
    expect(
      sortRows(parts, PART_SORTS.amount, "desc").map((p) => p.totalCents),
    ).toEqual([300, 200, 100]);
    expect(sortRows(other, OTHER_SORTS.date, "asc").map((e) => e.date)).toEqual(
      ["2026-01-01", "2026-02-01", "2026-03-01"],
    );
  });
});
