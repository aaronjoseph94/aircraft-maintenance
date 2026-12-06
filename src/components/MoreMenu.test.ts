/**
 * Responsibility: Pins the More menu's markup: a closed ⋯ button named by
 *   its label that targets its own menu, and a named popover menu holding
 *   the actions while closed.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/MoreMenu.tsx, react-dom/server.
 */
// @vitest-environment node
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { MENU_ITEM, MoreMenu } from "./MoreMenu";

const LABEL = "More actions for KPAE → KBFI";
const html = renderToStaticMarkup(
  h(MoreMenu, {
    label: LABEL,
    children: [
      h("button", { key: "copy", type: "button", ...MENU_ITEM }, "Copy plan"),
      h(
        "button",
        { key: "remove", type: "button", ...MENU_ITEM, disabled: true },
        "Remove",
      ),
    ],
  }),
);

it("is a closed menu button named by its label", () => {
  expect(html).toMatch(
    /<button type="button" class="button small more-menu-button" popoverTarget="[^"]+" aria-haspopup="menu" aria-expanded="false" aria-label="More actions for KPAE → KBFI" title="More actions">/,
  );
  expect(html).not.toContain("aria-controls");
});

it("points its button at its own named menu", () => {
  const target = /popoverTarget="([^"]+)"/.exec(html)?.[1];
  expect(target).toBeTruthy();
  expect(html).toContain(
    `<div id="${target}" popover="auto" role="menu" aria-label="${LABEL}" tabindex="-1" class="more-menu">`,
  );
});

// Mounted while closed, so a dialog an item opened outlives the menu.
it("keeps its actions in the menu while it is closed", () => {
  expect(html).toContain(
    '<button type="button" role="menuitem" class="more-menu-item">Copy plan</button>',
  );
  expect(html).toContain(
    '<button type="button" role="menuitem" class="more-menu-item" disabled="">Remove</button>',
  );
});
