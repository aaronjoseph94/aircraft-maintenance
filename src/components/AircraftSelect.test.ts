/**
 * Responsibility: Pins the aircraft picker: its label, the all choice, one
 *   option per aircraft in the snapshot's order, the chosen value, and what
 *   a choice reports.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/AircraftSelect.tsx, src/data/demo.ts,
 *   react-dom/server.
 */
// @vitest-environment node
import { createElement as h, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useId: () => "picker",
}));
import { demoSnapshot } from "../data/demo";
import { AircraftSelect } from "./AircraftSelect";

const S = demoSnapshot();
const [N206, N208] = S.aircraft;

function markup(value: string, onChange = vi.fn()) {
  return renderToStaticMarkup(
    h(AircraftSelect, { s: S, allLabel: "All aircraft", value, onChange }),
  );
}

describe("AircraftSelect", () => {
  it("offers the all choice, then each aircraft by registration in order", () => {
    const options = [...markup("").matchAll(/<option [^>]*>([^<]*)</g)];
    expect(options.map((m) => m[1])).toEqual([
      "All aircraft",
      ...S.aircraft.map((a) => a.registration),
    ]);
  });

  it("gives the all choice an empty value, selected while nothing is chosen", () => {
    expect(markup("")).toContain(
      '<option value="" selected="">All aircraft</option>',
    );
    expect(markup(N206.uuid)).toContain(
      '<option value="">All aircraft</option>',
    );
  });

  it("names the select Aircraft and selects the chosen aircraft", () => {
    const html = markup(N208.uuid);
    const id = /<label for="([^"]+)">Aircraft<\/label>/.exec(html)?.[1];
    expect(id).toBeTruthy();
    expect(html).toContain(`<select id="${id}"`);
    expect(html).toContain(`<option value="${N208.uuid}" selected="">`);
    expect(html).not.toContain(`<option value="${N206.uuid}" selected="">`);
  });

  it("reports the chosen uuid, and an empty string for the all choice", () => {
    const onChange = vi.fn();
    const select = findSelect(AircraftSelectTree(onChange));
    select.props.onChange({ target: { value: N206.uuid } });
    select.props.onChange({ target: { value: "" } });
    expect(onChange.mock.calls).toEqual([[N206.uuid], [""]]);
  });
});

type SelectProps = { onChange: (e: { target: { value: string } }) => void };

// The component's own element tree, read without rendering: it uses one hook,
// which the test replaces so the function can be called directly.
function AircraftSelectTree(onChange: (uuid: string) => void) {
  return AircraftSelect({
    s: S,
    allLabel: "All aircraft",
    value: "",
    onChange,
  });
}

function findSelect(node: ReactElement): ReactElement<SelectProps> {
  const children = (node.props as { children: ReactElement[] }).children;
  const select = children.find((child) => child.type === "select");
  if (!select) throw new Error("No select in the picker");
  return select as ReactElement<SelectProps>;
}
