/**
 * Responsibility: Pins when the jobs CSV import button is offered and its
 *   label, and the open dialog's two titled steps and the hints that follow
 *   its destination and manual. Choosing, preview and import need a browser:
 *   tests/e2e/task-csv.spec.ts covers them.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/TaskCsvImport.tsx, src/data/demo.ts
 *   (demoSnapshot), react-dom/server.
 */
// @vitest-environment node
import { createElement, type ComponentProps, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { demoSnapshot } from "../data/demo";
import type { Manual } from "../domain/manuals";
import { TaskCsvImportButton } from "./TaskCsvImport";

// The button's own state is its first: seeded `true`, the dialog renders.
const hooks = vi.hoisted(() => ({ seeds: [] as unknown[] }));
vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  const useState = (init: unknown) =>
    hooks.seeds.length ? [hooks.seeds.shift(), () => {}] : react.useState(init);
  return { ...react, useState };
});
vi.mock("react-dom", async (original) => ({
  ...(await original<typeof import("react-dom")>()),
  createPortal: (node: ReactNode) => node,
}));
vi.stubGlobal("document", { body: null });
const workspace = { snapshot: demoSnapshot(), online: true, connected: true };
vi.mock("../data/store", () => ({
  useWorkspace: Object.assign(() => workspace, { getState: () => workspace }),
}));
beforeEach(() => {
  workspace.snapshot = demoSnapshot();
  workspace.online = true;
  workspace.connected = true;
  hooks.seeds = [];
});

const render = (props: ComponentProps<typeof TaskCsvImportButton> = {}) =>
  renderToStaticMarkup(createElement(TaskCsvImportButton, props));

describe("TaskCsvImportButton", () => {
  it("offers the import to a maintainer who is online", () => {
    expect(render()).toBe(
      '<button type="button" class="button">Import Jobs CSV</button>',
    );
  });

  it("uses the label given", () => {
    expect(render({ label: "Import tasks" })).toContain(">Import tasks<");
  });

  it("is disabled offline or while disconnected", () => {
    workspace.online = false;
    expect(render()).toContain("disabled");
    workspace.online = true;
    workspace.connected = false;
    expect(render()).toContain("disabled");
  });

  it("is disabled without maintenance permission", () => {
    workspace.snapshot.user.active = false;
    expect(render()).toContain("disabled");
  });
});

describe("the open import dialog", () => {
  const open = (props: ComponentProps<typeof TaskCsvImportButton> = {}) => {
    hooks.seeds = [true];
    return render(props);
  };
  const FOR_TEMPLATE =
    "Reusable tasks for future inspections only. For an existing one, pick Existing inspection.";
  const FOR_INSPECTION = "Each row becomes an unsigned draft job card.";
  const AS_TEXT = "References stay as text, with no PDF link.";
  const LINKED = "PDF pages are checked and linked to the manual.";

  it("reads as a lead line and two titled steps, in order", () => {
    const html = open();
    const order = [
      "One destination per file.",
      "1. Destination",
      "Attach whole file to",
      "2. File",
      "Download CSV format",
    ].map((text) => html.indexOf(text));
    expect(order.every((at) => at >= 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it("hints what a row becomes for the chosen destination only", () => {
    const template = open({ initialKind: "template" });
    expect(template).toContain(FOR_TEMPLATE);
    expect(template).not.toContain(FOR_INSPECTION);
    const inspection = open({ initialKind: "inspection" });
    expect(inspection).toContain(FOR_INSPECTION);
    expect(inspection).not.toContain(FOR_TEMPLATE);
  });

  it("hints whether PDF pages are linked, by whether a manual is chosen", () => {
    workspace.snapshot = {
      ...demoSnapshot(),
      manuals: [
        {
          uuid: "m1",
          title: "Manual",
          revision: "1",
          aircraftUuid: "demo-206",
        },
      ] as unknown as Manual[],
    };
    const none = open();
    expect(none).toContain(AS_TEXT);
    expect(none).not.toContain(LINKED);
    const chosen = open({ initialManual: "m1" });
    expect(chosen).toContain(LINKED);
    expect(chosen).not.toContain(AS_TEXT);
  });
});
