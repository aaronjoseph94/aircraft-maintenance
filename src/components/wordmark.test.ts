/**
 * Responsibility: Pins the brand mark: the install's name as text, its logo
 *   as an image named by the name when one is set, and the name again when
 *   the logo fails to load, never a broken image.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/design.tsx, react-dom/server.
 *
 * Server rendering fires no load errors, so a react mock keeps the
 * component's state and the test calls the image's onError itself.
 */
// @vitest-environment node
import { isValidElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import { Wordmark } from "./design";

const hooks = vi.hoisted(() => ({ states: [] as unknown[], next: 0 }));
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

const LOGO = "/brand/logo?v=0123456789abcdef";

beforeEach(() => {
  hooks.states = [];
});

function render(props: Parameters<typeof Wordmark>[0]): ReactElement {
  hooks.next = 0;
  return Wordmark(props) as ReactElement;
}

function image(mark: ReactElement): ReactElement<{ onError: () => void }> {
  const child = (mark.props as { children: unknown }).children;
  if (!isValidElement(child)) throw new Error("No logo image rendered.");
  return child as ReactElement<{ onError: () => void }>;
}

it("shows the install's name as text when no logo is set", () => {
  expect(renderToStaticMarkup(render({ name: "Skyline Aviation" }))).toBe(
    '<span class="ds-wordmark ds-wordmark-md">Skyline Aviation</span>',
  );
});

it("shows the logo as an image named by the install's name", () => {
  const html = renderToStaticMarkup(
    render({ name: "Skyline Aviation", logo: LOGO, size: "sm" }),
  );
  // React 19's server rendering adds a preload <link> ahead of an <img>.
  expect(html).toContain(
    `<span class="ds-wordmark ds-wordmark-sm ds-wordmark-logo"><img src="${LOGO}" alt="Skyline Aviation"/></span>`,
  );
});

it("shows the name, never a broken image, when the logo fails to load", () => {
  image(render({ name: "Skyline Aviation", logo: LOGO })).props.onError();
  expect(
    renderToStaticMarkup(render({ name: "Skyline Aviation", logo: LOGO })),
  ).toBe('<span class="ds-wordmark ds-wordmark-md">Skyline Aviation</span>');
});

it("tries a new logo version again after an earlier one failed", () => {
  image(render({ name: "Skyline Aviation", logo: LOGO })).props.onError();
  const newer = "/brand/logo?v=fedcba9876543210";
  expect(
    renderToStaticMarkup(render({ name: "Skyline Aviation", logo: newer })),
  ).toContain(`<img src="${newer}"`);
});
