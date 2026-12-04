/**
 * Responsibility: Pins that the owner portal's AD report button waits for
 *   the report, so a failure to load the PDF font shows as the button's
 *   alert instead of an unhandled rejection.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/OwnerPortal.tsx, src/data/demo.ts
 *   (demoSnapshot, withDemoRole), react-dom/server.
 *
 * Server rendering keeps no state, so a react mock keeps useState values in
 * call order and the JSX runtime mock collects each button by its text: the
 * test renders, clicks, waits for the click's work and renders again.
 */
// @vitest-environment node
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { demoSnapshot, withDemoRole } from "../data/demo";
import { OwnerPortal } from "./OwnerPortal";

type ButtonProps = { onClick?: () => unknown; children?: ReactNode };

const hooks = vi.hoisted(() => ({
  states: [] as unknown[],
  next: 0,
  buttons: new Map<string, ButtonProps>(),
}));
vi.mock("react", async (importOriginal) => {
  const react = await importOriginal<typeof import("react")>();
  return {
    ...react,
    useState: (initial: unknown) => {
      const slot = hooks.next++;
      if (!(slot in hooks.states)) hooks.states[slot] = initial;
      const set = (value: unknown) => {
        hooks.states[slot] = value;
      };
      return [hooks.states[slot], set];
    },
  };
});
vi.mock("react/jsx-dev-runtime", async (original) => {
  const runtime = await original<typeof import("react/jsx-dev-runtime")>();
  const jsxDEV = (type: unknown, props: ButtonProps, ...rest: unknown[]) => {
    if (type === "button" && typeof props.children === "string")
      hooks.buttons.set(props.children, props);
    return (runtime.jsxDEV as (...args: unknown[]) => unknown)(
      type,
      props,
      ...rest,
    );
  };
  return { ...runtime, jsxDEV };
});
// One aircraft, so the portal shows one AD report button.
const workspace = vi.hoisted(() => ({
  demo: false,
  snapshot: undefined as unknown,
}));
vi.mock("../data/store", () => ({
  useWorkspace: Object.assign(
    (select?: (state: typeof workspace) => unknown) =>
      select ? select(workspace) : workspace,
    { getState: () => workspace },
  ),
  previewDemoOwner: async () => {},
}));

afterEach(() => {
  vi.unstubAllGlobals();
});

it("shows the font error when the AD report cannot load its font", async () => {
  const s = withDemoRole(demoSnapshot(), "owner");
  workspace.snapshot = { ...s, aircraft: s.aircraft.slice(0, 1) };
  vi.stubGlobal("fetch", async () => new Response(null, { status: 503 }));
  render();
  await hooks.buttons.get("AD compliance report")?.onClick?.();
  expect(render()).toContain(
    "Unable to load the PDF font. Reconnect and try again.",
  );
});

function render(): string {
  hooks.next = 0;
  hooks.buttons.clear();
  return renderToStaticMarkup(createElement(OwnerPortal));
}
