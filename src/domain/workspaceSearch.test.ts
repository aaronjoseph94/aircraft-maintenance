/**
 * Responsibility: Pins the workspace search: what it finds by registration,
 *   work-order number and part number, that every word must match in any
 *   case, the shortest search, title matches first, the kind filter, the
 *   result limit and each result's link.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/domain/workspaceSearch.ts, src/domain/workOrders.ts,
 *   tests/fixtures (requiredParts, dueFleet, workOrders).
 */
import { describe, expect, it } from "vitest";
import { dueFleet } from "../../tests/fixtures/dueFleet";
import { partsFixture } from "../../tests/fixtures/requiredParts";
import { workOrderCommand } from "../../tests/fixtures/workOrders";
import type { Snapshot } from "./model";
import { saveWorkOrder } from "./workOrders";
import {
  DEFAULT_SEARCH_LIMIT,
  MIN_SEARCH_LENGTH,
  searchWorkspace,
} from "./workspaceSearch";

const EXTRA_STOCK_ROWS = 5;

function withWorkOrder(number: string): Snapshot {
  const s = partsFixture();
  const command = workOrderCommand();
  command.fields.number = number;
  s.workOrders = [saveWorkOrder(s, command)];
  return s;
}

function withManyFilters(count: number): Snapshot {
  const s = partsFixture();
  const stock = s.management!.find((r) => r.kind === "stock")!;
  s.management = Array.from({ length: count }, (_, i) => ({
    ...stock,
    uuid: `stock-${i}`,
  }));
  return s;
}

describe("searchWorkspace", () => {
  it("finds nothing for an empty search or one shorter than the minimum", () => {
    const s = partsFixture();
    expect(MIN_SEARCH_LENGTH).toBe(2);
    expect(searchWorkspace(s, "")).toEqual([]);
    expect(searchWorkspace(s, "   ")).toEqual([]);
    expect(searchWorkspace(s, " f ")).toEqual([]);
  });

  it("runs a search of exactly the minimum length", () => {
    const hits = searchWorkspace(partsFixture(), " fi ", ["stock"]);
    expect(hits.map((h) => h.title)).toEqual([
      "FILTER-1 Oil filter",
      "REMOTE-1 Remote filter",
    ]);
  });

  it("finds an aircraft by registration, in any case", () => {
    const { s } = dueFleet();
    const hits = searchWorkspace(s, "n206DF", ["aircraft"]);
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({
      kind: "aircraft",
      title: "N206DF",
      link: { to: "/aircraft" },
    });
  });

  it("finds a work order by its number, in any case", () => {
    const s = withWorkOrder("WO-T-1");
    const hits = searchWorkspace(s, "wo-T-1");
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({
      kind: "workOrder",
      title: "WO-T-1 Annual maintenance",
      detail: "N206DF · Open",
      link: { to: "/work-orders" },
    });
  });

  it("finds stock by part number, and needs every word in any case", () => {
    const s = partsFixture();
    const byPart = searchWorkspace(s, "FILTER-1");
    expect(byPart.map((h) => h.title)).toEqual(["FILTER-1 Oil filter"]);
    const byWords = searchWorkspace(s, "FILTER oil");
    expect(byWords).toEqual(byPart);
    expect(byWords[0]).toMatchObject({
      kind: "stock",
      detail: "Quantity 2",
      link: { to: "/inventory", item: "parts-stock" },
    });
    expect(searchWorkspace(s, "filter hydraulic")).toEqual([]);
  });

  it("lists title matches before matches in other text", () => {
    const s = partsFixture();
    s.discrepancies[0].resolution = "Fitted FILTER-1";
    const hits = searchWorkspace(s, "filter-1");
    expect(hits.map((h) => h.kind)).toEqual(["stock", "discrepancy"]);
    expect(hits[1]).toMatchObject({
      title: "Replace cabin filter",
      detail: "N206DF · Open",
      link: { to: "/discrepancies" },
    });
  });

  it("keeps to the kinds asked for", () => {
    const s = partsFixture();
    expect(searchWorkspace(s, "filter", ["discrepancy"])).toHaveLength(1);
    expect(searchWorkspace(s, "filter", ["aircraft"])).toEqual([]);
  });

  it("stops at the default limit unless another is given", () => {
    const s = withManyFilters(DEFAULT_SEARCH_LIMIT + EXTRA_STOCK_ROWS);
    expect(searchWorkspace(s, "filter-1")).toHaveLength(DEFAULT_SEARCH_LIMIT);
    expect(searchWorkspace(s, "filter-1", undefined, 3)).toHaveLength(3);
    expect(searchWorkspace(s, "filter-1", undefined, Infinity)).toHaveLength(
      DEFAULT_SEARCH_LIMIT + EXTRA_STOCK_ROWS,
    );
  });

  it("finds an inspection by reference and leaves archived ones out", () => {
    const { s } = dueFleet();
    expect(searchWorkspace(s, "i-late")[0].kind).toBe("inspection");
    expect(searchWorkspace(s, "i-archived")).toEqual([]);
  });

  it("links a component to its row", () => {
    const { s } = dueFleet();
    const pump = searchWorkspace(s, "pump", ["component"])[0];
    expect(pump.link).toEqual({ to: "/components", item: pump.uuid });
  });
});
