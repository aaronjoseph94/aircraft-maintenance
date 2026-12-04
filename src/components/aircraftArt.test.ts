/**
 * Responsibility: Pins the aircraft picture's source: the install's default
 *   aircraft photo when one is set, and the bundled photo when none is set
 *   or the install's fails to load, never a broken image.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/design.tsx (with ./brandingImages mocked),
 *   react-dom/server.
 *
 * Server rendering fires no load errors, so a react mock keeps the
 * component's state and the test calls the image's onError itself.
 */
// @vitest-environment node
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import { AircraftArt } from "./design";

const BUNDLED = "/branding/aircraft.webp";
const PHOTO = "/brand/aircraft?v=00112233445566ff";
const hooks = vi.hoisted(() => ({
  states: [] as unknown[],
  next: 0,
  photo: undefined as string | undefined,
}));
vi.mock("react", async (importOriginal) => {
  const react = await importOriginal<typeof import("react")>();
  return {
    ...react,
    useState: (initial: unknown) => {
      const slot = hooks.next++;
      if (!(slot in hooks.states)) hooks.states[slot] = initial;
      const set = (value: unknown) => void (hooks.states[slot] = value);
      return [hooks.states[slot], set];
    },
  };
});
vi.mock("./brandingImages", () => ({
  useBrandingImageSrc: (kind: string) =>
    kind === "aircraftPhoto" ? hooks.photo : undefined,
}));

beforeEach(() => {
  hooks.states = [];
  hooks.photo = PHOTO;
});

type ArtProps = { src: string; onError: () => void; alt: string };

function render(alt?: string): ReactElement<ArtProps> {
  hooks.next = 0;
  return AircraftArt({ alt }) as ReactElement<ArtProps>;
}

it("shows the bundled photo when the install has none", () => {
  hooks.photo = undefined;
  expect(render().props.src).toBe(BUNDLED);
});

it("shows the install's default aircraft photo when one is set", () => {
  expect(renderToStaticMarkup(render())).toContain(`src="${PHOTO}"`);
});

it("shows the bundled photo, never a broken image, when the install's fails to load", () => {
  render().props.onError();
  expect(render().props.src).toBe(BUNDLED);
});

it("tries a new photo version again after an earlier one failed", () => {
  render().props.onError();
  hooks.photo = "/brand/aircraft?v=ffffffffffffffff";
  expect(render().props.src).toBe(hooks.photo);
});

it("is hidden from screen readers unless it is the content, then named", () => {
  expect(renderToStaticMarkup(render())).toContain('alt="" aria-hidden="true"');
  const named = renderToStaticMarkup(render("The current photo"));
  expect(named).toContain('alt="The current photo"');
  expect(named).not.toContain("aria-hidden");
});
