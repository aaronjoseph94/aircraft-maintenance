/**
 * Responsibility: Pins a vendor's order history dialog: its orders newest
 *   first, ten a page and kept on its page when older orders load, sorting
 *   by date and number, the ordered total over every order listed, and that
 *   it offers no way to change anything.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/VendorOrders.tsx, react-dom/server,
 *   src/data/historyPages (NO_HISTORY), src/domain (purchaseOrders,
 *   management types).
 *
 * Server rendering keeps no state and calls no handlers, so mocks keep each
 * component's useState values by name and key and capture buttons: a test
 * renders, acts, and renders again. Older orders stand in for Load older.
 */
// @vitest-environment node
import {
  createElement as h,
  type FunctionComponent,
  type ReactNode,
} from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Vendor } from "../domain/management";
import type { PurchaseOrder } from "../domain/purchaseOrders";
import { VendorOrders } from "./VendorOrders";

type Props = Record<string, unknown>;

const ui = vi.hoisted(() => ({
  states: new Map<string, unknown[]>(),
  frames: [] as { key: string; next: number }[],
  rendered: new Set<string>(),
  wrappers: new Map<unknown, Map<unknown, unknown>>(),
  buttons: [] as { text: string; props: Props }[],
  current: [] as unknown[],
  older: [] as unknown[],
}));
vi.mock("react", async (importOriginal) => {
  const react = await importOriginal<typeof import("react")>();
  return {
    ...react,
    useState: (initial: unknown) => {
      const frame = ui.frames[ui.frames.length - 1];
      const slots = ui.states.get(frame.key) ?? [];
      ui.states.set(frame.key, slots);
      const slot = frame.next++;
      if (!(slot in slots))
        slots[slot] = typeof initial === "function" ? initial() : initial;
      const set = (update: unknown) => {
        slots[slot] =
          typeof update === "function" ? update(slots[slot]) : update;
      };
      return [slots[slot], set];
    },
  };
});
vi.mock("react/jsx-dev-runtime", async (importOriginal) => {
  const runtime =
    await importOriginal<typeof import("react/jsx-dev-runtime")>();
  const tracked = (type: FunctionComponent, key: unknown) => {
    const byKey = ui.wrappers.get(type) ?? new Map<unknown, unknown>();
    ui.wrappers.set(type, byKey);
    if (!byKey.has(key))
      byKey.set(key, (props: object) => {
        const id = `${type.name}:${String(key)}`;
        ui.rendered.add(id);
        ui.frames.push({ key: id, next: 0 });
        try {
          return type(props);
        } finally {
          ui.frames.pop();
        }
      });
    return byKey.get(key);
  };
  return {
    ...runtime,
    jsxDEV: (...args: Parameters<typeof runtime.jsxDEV>) => {
      const [type, props] = args;
      if (type === "button") {
        const p = props as Props;
        const text = (p["aria-label"] as string) ?? textOf(p.children);
        ui.buttons.push({ text: text.trim(), props: p });
      }
      if (typeof type === "function")
        args[0] = tracked(type as FunctionComponent, args[2]) as never;
      return runtime.jsxDEV(...args);
    },
  };
  function textOf(node: unknown): string {
    if (typeof node === "string") return node;
    if (Array.isArray(node)) return node.map(textOf).join("");
    return "";
  }
});
// Modal is a plain element: the real dialog's effects need a DOM.
vi.mock("./ui", async () => {
  const { createElement } = await import("react");
  return {
    Modal: (props: { title: string; children: ReactNode }) =>
      createElement("dialog", { "aria-label": props.title }, props.children),
  };
});
vi.mock("./HistoryPager", () => ({
  HistoryPager: () => "[Load older]",
  windowSummary: () => "",
}));
vi.mock("../data/store", () => ({
  useWorkspace: () => ({ snapshot: { purchaseOrders: ui.current } }),
}));
vi.mock("../data/historyPages", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../data/historyPages")>();
  return {
    ...actual,
    useHistoryPages: () => ({
      ...actual.NO_HISTORY,
      records: {
        ...actual.NO_HISTORY.records,
        purchaseOrders: ui.older,
      },
    }),
  };
});

const VENDOR = { uuid: "v", kind: "vendor", name: "Acme" } as Vendor;
const DAY = 86_400_000;
const START = Date.parse("2026-01-01T00:00:00Z");

beforeEach(() => {
  ui.states.clear();
  ui.current = [];
  ui.older = [];
});

function render() {
  ui.buttons = [];
  ui.rendered.clear();
  ui.frames = [{ key: "root", next: 0 }];
  const html = renderToStaticMarkup(
    h(VendorOrders, { vendor: VENDOR, onClose: () => undefined }),
  );
  for (const key of ui.states.keys())
    if (key !== "root" && !ui.rendered.has(key)) ui.states.delete(key);
  return html;
}

function click(text: string) {
  const found = ui.buttons.find((b) => b.text === text);
  if (!found) throw Error(`No button "${text}"`);
  (found.props.onClick as () => void)();
  return render();
}

// Order n is created on day n, totals n dollars plus `shippingCents`, and
// is issued unless a phase is given.
function order(n: number, fields: Partial<PurchaseOrder> = {}): PurchaseOrder {
  return {
    uuid: `po-${n}`,
    number: `PO-${String(n).padStart(5, "0")}`,
    vendor: "Acme",
    phase: "issued",
    currency: "USD",
    createdAt: START + n * DAY,
    shippingCents: 0,
    lines: [{ uuid: `l-${n}`, quantity: 1, unitCents: n * 100, cancelled: 0 }],
    receipts: [],
    shipments: [],
    ...fields,
  } as PurchaseOrder;
}

const numbers = (html: string) =>
  [...html.matchAll(/<tr><td>(PO-\d+)</g)].map((m) => m[1]);

describe("vendor orders", () => {
  it("lists only this vendor's orders, newest first", () => {
    ui.current = [order(1), order(3), order(2, { vendor: "Other" })];
    const html = render();
    expect(html).toContain('aria-label="Orders · Acme"');
    expect(numbers(html)).toEqual(["PO-00003", "PO-00001"]);
  });

  it("says when no orders are listed yet", () => {
    expect(render()).toContain("No orders listed");
  });

  it("sorts by date up, then down, then back to newest first", () => {
    ui.current = [order(2), order(1), order(3)];
    const newest = ["PO-00003", "PO-00002", "PO-00001"];
    expect(numbers(render())).toEqual(newest);
    expect(numbers(click("Created"))).toEqual(newest.toReversed());
    expect(numbers(click("Created"))).toEqual(newest);
    expect(numbers(click("Created"))).toEqual(newest);
    expect(numbers(click("PO number"))).toEqual(newest.toReversed());
  });

  it("sorts totals as numbers", () => {
    ui.current = [order(1), order(2, { shippingCents: 100_000 }), order(3)];
    expect(numbers(render())).toEqual(["PO-00003", "PO-00002", "PO-00001"]);
    expect(numbers(click("Total"))).toEqual([
      "PO-00001",
      "PO-00003",
      "PO-00002",
    ]);
  });

  it("shows ten a page, and stays on its page when older orders load", () => {
    ui.current = Array.from({ length: 12 }, (_, i) => order(30 - i));
    expect(render()).toContain("Showing 1–10 of 12");
    expect(click("Page 2")).toContain("Showing 11–12 of 12");
    ui.older = Array.from({ length: 10 }, (_, i) => order(10 - i));
    const html = render();
    expect(html).toContain("Showing 11–20 of 22");
    expect(numbers(html)[0]).toBe("PO-00020");
  });

  it("totals what was ordered on every order listed, not only the page", () => {
    ui.current = Array.from({ length: 11 }, (_, i) => order(i + 1));
    ui.older = [
      order(20, { phase: "draft" }),
      order(21, { phase: "cancelled" }),
    ];
    // Issued orders 1 to 11 at n dollars: 66; drafts and cancelled count 0.
    expect(render()).toContain("Ordered on the orders listed: USD 66.00");
  });

  it("offers only sorting, pages and Load older: nothing that changes data", () => {
    ui.current = Array.from({ length: 12 }, (_, i) => order(i + 1));
    const html = render();
    expect(html).toContain("[Load older]");
    expect(ui.buttons.map((b) => b.text)).toEqual([
      "PO number",
      "Status",
      "Created",
      "Total",
      ...ui.buttons.slice(4).map((b) => b.text),
    ]);
    expect(ui.buttons.length).toBeGreaterThan(4);
    for (const b of ui.buttons.slice(4))
      expect(b.props.className).toMatch(/^dt-(page|step)$/);
  });
});
