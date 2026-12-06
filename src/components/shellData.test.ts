/**
 * Responsibility: Pins that every menu screen has an icon, and that a path
 *   without one is refused by name.
 * Layer: Test. Vitest unit tests for src/components/shellData.ts.
 * Dependencies: vitest, src/components/shellData.ts,
 *   src/domain/navigation.ts.
 */
import { describe, expect, it } from "vitest";
import { MENU_SCREENS } from "../domain/navigation";
import { menuIcon } from "./shellData";

describe("menuIcon", () => {
  it("gives every menu screen an icon", () => {
    for (const screen of MENU_SCREENS)
      expect(menuIcon(screen.path), screen.path).toBeTruthy();
  });

  it("refuses a screen with no icon, naming its path", () => {
    expect(() => menuIcon("/no-such-screen")).toThrow(
      "Menu screen /no-such-screen has no icon.",
    );
  });
});
