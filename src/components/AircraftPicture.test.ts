/**
 * Responsibility: Pins which picture an aircraft shows: the built-in one
 *   without a photo or a link, the uploaded one by its link, and the
 *   built-in one again when that link fails.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/AircraftPicture.tsx, react-dom/server.
 *
 * Server rendering keeps no state and runs no handlers, so the mocks keep
 * the component's state between renders and capture the image's onError.
 */
// @vitest-environment node
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import { AircraftPicture } from "./AircraftPicture";

const ui = vi.hoisted(() => ({
  url: "",
  slots: [] as unknown[],
  next: 0,
  onError: undefined as (() => void) | undefined,
}));
vi.mock("react", async (importOriginal) => {
  const react = await importOriginal<typeof import("react")>();
  return {
    ...react,
    useState: (initial: unknown) => {
      const slot = ui.next++;
      if (!(slot in ui.slots)) ui.slots[slot] = initial;
      return [ui.slots[slot], (value: unknown) => (ui.slots[slot] = value)];
    },
  };
});
// Vitest compiles JSX for development, so elements come from jsxDEV.
vi.mock("react/jsx-dev-runtime", async (importOriginal) => {
  const runtime =
    await importOriginal<typeof import("react/jsx-dev-runtime")>();
  const jsxDEV = (
    type: unknown,
    props: { onError?: () => void },
    ...rest: unknown[]
  ) => {
    if (props.onError) ui.onError = props.onError;
    return (runtime.jsxDEV as (...args: unknown[]) => unknown)(
      type,
      props,
      ...rest,
    );
  };
  return { ...runtime, jsxDEV };
});
vi.mock("./FileLink", () => ({ useFileLink: () => ({ url: ui.url }) }));
vi.mock("./design", () => ({
  AircraftArt: ({ aircraft }: { aircraft: { model: string } }) =>
    h("img", { src: "built-in", alt: "", "data-model": aircraft.model }),
}));

const N1 = {
  uuid: "a1",
  registration: "N1",
  hasPhoto: true,
  make: "Cessna",
  model: "182T",
};

function render(aircraft = N1) {
  ui.next = 0;
  return renderToStaticMarkup(h(AircraftPicture, { aircraft, width: 64 }));
}

beforeEach(() => {
  Object.assign(ui, { url: "", slots: [], onError: undefined });
});

it("shows the built-in picture without a photo or before its link", () => {
  ui.url = "blob:a1";
  expect(render({ ...N1, hasPhoto: false })).toContain('src="built-in"');
  ui.url = "";
  expect(render()).toContain('src="built-in"');
});

it("gives the built-in picture the aircraft, to pick its type's picture", () => {
  expect(render({ ...N1, hasPhoto: false })).toContain('data-model="182T"');
});

it("shows the uploaded photo by its link, named for the aircraft, in the box", () => {
  ui.url = "blob:a1";
  expect(render()).toContain(
    'src="blob:a1" alt="N1 aircraft" decoding="async" width="64" height="25"',
  );
});

it("falls back to the built-in picture when the link fails, until a new one", () => {
  ui.url = "blob:a1";
  render();
  ui.onError?.();
  expect(render()).toContain('src="built-in"');
  ui.url = "blob:a1-new";
  expect(render()).toContain('src="blob:a1-new"');
});
