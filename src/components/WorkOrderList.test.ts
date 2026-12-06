/**
 * Responsibility: Pins the work orders table: what each row says about
 *   progress, status and tasks, and its paging.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/WorkOrderList.tsx, react-dom/server,
 *   src/domain/workOrders.ts, src/data/demo.ts, tests/fixtures/workOrders.ts.
 */
// @vitest-environment node
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { demoSnapshot } from "../data/demo";
import {
  newWorkTask,
  saveWorkOrder,
  type WorkOrder,
} from "../domain/workOrders";
import { workOrderCommand } from "../../tests/fixtures/workOrders";
import { WorkOrderCards, WorkOrderStatusPill } from "./WorkOrderList";

const s = demoSnapshot();

function order(tasks: string[], patch: Partial<WorkOrder> = {}): WorkOrder {
  const command = workOrderCommand();
  command.tasks = tasks.map((description) =>
    newWorkTask({ kind: "manual", uuid: crypto.randomUUID() }, description),
  );
  return Object.assign(saveWorkOrder(s, command), patch);
}

const HEADER_ROWS = 1;

const text = (html: string) =>
  html.replace(/<svg.*?<\/svg>/g, "").replace(/<[^>]+>/g, "|");

describe("WorkOrderCards", () => {
  it("counts finished tasks and lists each task with its status", () => {
    const w = order(["Drain oil", "Fit filter"], { status: "in-progress" });
    w.tasks[0].status = "completed";
    w.tasks[1].status = "parts-delay";
    w.tasks[1].partsDelay = "Filter on back order";
    const html = renderToStaticMarkup(
      h(WorkOrderCards, { s, list: [w], onSelect: vi.fn() }),
    );
    expect(text(html)).toContain("|1 of 2 tasks|");
    expect(text(html)).toContain("|In progress|");
    // The priority reads as a label; "routine" stays the stored value.
    expect(text(html)).toContain("|Supervisor||Routine|");
    // The count folds the task list into the row until it is pressed.
    expect(html).toMatch(
      /<button type="button" class="wo-tasks-toggle" aria-expanded="false" aria-controls="([^"]+)">.*?<\/button>.*<ul id="\1" hidden="">/,
    );
    expect(text(html)).toContain("|Requested work: ||1 of 2 tasks|");
    expect(html).toContain('<li class="done">');
    expect(text(html)).toContain("|Drain oil||Completed|");
    expect(text(html)).toContain(
      "|Fit filter||Parts delay: Filter on back order|",
    );
    // One parts delay, from the task; no discrepancy is on the order.
    expect(html).toContain(
      '<td data-label="Parts delays"><span class="ds-pill ds-tone-warn">' +
        '<span class="ds-pill-dot" aria-hidden="true"></span>1</span>',
    );
    expect(html).toContain(
      '<td data-label="Open discrepancies"><span class="wo-zero">0</span>',
    );
  });

  it("says one task in the singular and leaves out an empty task list", () => {
    const one = renderToStaticMarkup(
      h(WorkOrderCards, { s, list: [order(["Only"])], onSelect: vi.fn() }),
    );
    expect(text(one)).toContain("|0 of 1 task|");
    const none = renderToStaticMarkup(
      h(WorkOrderCards, { s, list: [order([])], onSelect: vi.fn() }),
    );
    expect(text(none)).toContain("|0 of 0 tasks|");
    expect(none).toContain('<td class="wo-tasks"></td>');
    expect(none).not.toContain("wo-tasks-toggle");
  });

  it("gives each order one row with a Details button", () => {
    const html = renderToStaticMarkup(
      h(WorkOrderCards, {
        s,
        list: [order([]), order([])],
        onSelect: vi.fn(),
      }),
    );
    expect(html.match(/<tr>/g)).toHaveLength(HEADER_ROWS + 2);
    expect(
      html.match(/<button class="button small">Details<\/button>/g),
    ).toHaveLength(2);
  });

  it("shows 10 orders a page, in the order given, under sortable headers", () => {
    const list = Array.from({ length: 11 }, (_, i) =>
      order([], { number: `WO-${i}` }),
    );
    const html = renderToStaticMarkup(
      h(WorkOrderCards, { s, list, onSelect: vi.fn() }),
    );
    expect(html.match(/<tr>/g)).toHaveLength(HEADER_ROWS + 10);
    expect(text(html)).toContain("|Showing 1–10 of 11|");
    expect(html.indexOf("WO-0")).toBeLessThan(html.indexOf("WO-9"));
    expect(html).not.toContain("WO-10");
    expect(html.match(/aria-sort="none"/g)).toHaveLength(7);
  });
});

describe("WorkOrderStatusPill", () => {
  it("words the status: gold waits on parts, violet on an approval", () => {
    const pill = (status: WorkOrder["status"]) =>
      renderToStaticMarkup(h(WorkOrderStatusPill, { status }));
    expect(pill("parts-delay")).toMatch(
      /^<span class="ds-pill ds-tone-warn"><svg.*<\/svg>Parts delay<\/span>$/,
    );
    expect(pill("awaiting-approval")).toContain("ds-tone-review");
    expect(pill("in-progress")).toContain("ds-tone-blue");
    expect(pill("completed")).toContain("ds-tone-good");
    expect(pill("open")).toContain("ds-tone-neutral");
    expect(pill("cancelled")).toContain("ds-tone-neutral");
  });
});
