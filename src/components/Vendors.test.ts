/**
 * Responsibility: Pins new vendor records, who sees the Vendors screen and
 *   what it offers each of them, and when the vendor picker offers to add a
 *   name. Adding and editing need a browser: tests/e2e/vendors.spec.ts
 *   covers them.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/Vendors.tsx, src/data/demo.ts (demoSnapshot),
 *   react-dom/server.
 */
// @vitest-environment node
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { demoSnapshot } from "../data/demo";
import type { Vendor } from "../domain/management";
import type { Permission, Snapshot } from "../domain/model";
import { VendorPicker, Vendors, newVendor } from "./Vendors";

const workspace = { snapshot: null as Snapshot | null, online: true };
vi.mock("../data/store", () => ({ useWorkspace: () => workspace }));
vi.mock("@tanstack/react-router", () => ({ Link: () => null }));
// Keeps the props of each field's input so a test can call its handlers.
const inputs: { onBlur?: () => void }[] = [];
vi.mock("./ui", async (original) => {
  const ui = await original<typeof import("./ui")>();
  const Field = (props: Parameters<typeof ui.Field>[0]) => {
    inputs.push((props.children as { props: object }).props);
    return ui.Field(props);
  };
  return { ...ui, Field };
});

const acme = { ...newVendor("Acme Aero"), version: 1 };
const picker = (value: string, extra = {}) => {
  const changes: unknown[][] = [];
  const html = renderToStaticMarkup(
    createElement(VendorPicker, {
      value,
      options: [acme],
      onChange: (...args: unknown[]) => changes.push(args),
      onAdd: async () => {},
      ...extra,
    }),
  );
  return { html, changes };
};

describe("newVendor", () => {
  it("is an unsaved record named New vendor unless named", () => {
    expect(newVendor()).toMatchObject({ version: 0, name: "New vendor" });
    expect(newVendor("Acme").name).toBe("Acme");
    expect(newVendor().uuid).not.toBe(newVendor().uuid);
  });
});

describe("Vendors", () => {
  const render = () => renderToStaticMarkup(createElement(Vendors));

  // A demo snapshot read by a non-administrator whose one group has `permissions`.
  const memberWith = (permissions: Permission[], programAdmin = false) => {
    const base = demoSnapshot();
    const group = {
      id: "g",
      name: "Group",
      programUuid: "demo-program",
      aircraftIds: [],
      permissions,
      programAdmin,
    };
    return {
      ...base,
      groups: [group],
      management: [acme],
      user: { ...base.user, isAdmin: false, groupIds: ["g"] },
    };
  };

  it("is for members who manage the inventory only", () => {
    workspace.snapshot = memberWith(["read", "flight"]);
    expect(render()).toContain("Maintenance access required");
    expect(render()).not.toContain("Acme Aero");
    workspace.snapshot = memberWith(["read"]);
    expect(render()).toContain("Maintenance access required");
  });

  it("tells a refused member what to do next, and a mechanic with no vendors where to add one", () => {
    workspace.snapshot = memberWith(["read"]);
    expect(render()).toContain("Ask a Flight Program administrator");
    workspace.snapshot = {
      ...memberWith(["read", "maintenance"]),
      management: [],
    };
    expect(render()).toContain("Add a vendor here.");
    expect(render()).not.toContain("purchase order");
    workspace.snapshot = { ...memberWith(["read"], true), management: [] };
    expect(render()).toContain("quick add one from a purchase order");
  });

  it("shows a member with maintenance permission the vendors, without purchasing", () => {
    workspace.snapshot = memberWith(["read", "maintenance"]);
    const html = render();
    expect(html).toContain("Acme Aero");
    expect(html).not.toContain("Maintenance access required");
    // Orders and the purchase-order and settings links are administrators'.
    expect(html).not.toContain(">Orders<");
    expect(html).not.toContain("Link Aircraft Spruce in Settings");
    workspace.snapshot = memberWith(["read"], true);
    expect(render()).toContain(">Orders<");
    expect(render()).toContain("Link Aircraft Spruce in Settings");
  });

  // The workspace keeps only open and recent orders (H5), so a count would
  // be short: each vendor's orders open with their history instead.
  it("lists vendors with an Orders button, not a count of the orders kept", () => {
    workspace.snapshot = {
      ...demoSnapshot(),
      management: [acme],
      purchaseOrders: [{ vendor: " acme aero " }] as Snapshot["purchaseOrders"],
    };
    expect(render()).toContain("Acme Aero");
    expect(render()).toContain(">Orders<");
    expect(render()).not.toContain("1 order");
  });

  it("sorts by vendor and account, ten vendors a page", () => {
    const many = Array.from({ length: 11 }, (_, i) => ({
      ...acme,
      uuid: `v${i}`,
      name: `Vendor ${String(i).padStart(2, "0")}`,
    }));
    workspace.snapshot = { ...demoSnapshot(), management: many };
    const html = render();
    expect(html.match(/aria-sort="none"/g)).toHaveLength(2);
    expect(html.match(/>Orders</g)).toHaveLength(10);
    expect(html).toContain("Showing 1–10 of 11");
  });
});

describe("VendorPicker", () => {
  it("offers to add a name that matches no vendor", () => {
    const { html } = picker(" New Co ");
    expect(html).toContain("Vendor not found. Add “New Co”?");
    expect(html).toContain("Quick add");
    expect(html).toContain("Add vendor");
  });

  it("matches vendors ignoring case and surrounding spaces", () => {
    expect(picker(" ACME AERO ").html).not.toContain("Vendor not found");
  });

  it("offers only the custom label for a name-only picker", () => {
    const { html } = picker("New Co", {
      nameOnly: true,
      customLabel: "Use it",
    });
    expect(html).toContain(">Use it<");
    expect(html).not.toContain("Quick add");
    expect(html).not.toContain(">Add vendor<");
  });

  it("corrects a matching name to the vendor's spelling on blur", () => {
    inputs.length = 0;
    const { changes } = picker("acme aero");
    inputs[0].onBlur!();
    expect(changes).toEqual([["Acme Aero", acme as Vendor]]);
  });
});
