/**
 * Responsibility: Reaches screens and account controls through the app
 *   shell in browser tests, whatever the viewport: the menu panels and the
 *   account panel from 760px, the tab bar and open "All sections" sheet on
 *   phones, and the shell's Log flight button.
 * Layer: Test. Playwright helpers; never shipped in the build.
 * Dependencies: @playwright/test, src/domain/navigation.ts (menu layout).
 */
import { expect, type Locator, type Page } from "@playwright/test";
import {
  MENU_COLUMNS,
  MENU_SCREENS,
  MENU_SECTIONS,
} from "../../src/domain/navigation";

/** A menu group's button on the desktop top bar. */
export type MenuGroupName = "Fly" | "Maintain" | "Manage";

/**
 * Opens a menu screen by its name as a person would: from 760px through its
 * group's panel (Overview is on the bar itself), on a phone by the link
 * already on the page (the tab bar or the open "All sections" sheet).
 *
 * @param page - A page showing the signed-in app.
 * @param name - The screen's menu label, such as "Flight log".
 * @throws If no menu screen has that label.
 */
export async function openScreen(page: Page, name: string): Promise<void> {
  const group = groupOf(name);
  await shellReady(page);
  const onDesktop = !!group && (await menuButton(page, group).isVisible());
  const scope = onDesktop ? await openMenuGroup(page, group) : page;
  await menuLink(scope, name).click();
}

/**
 * Opens a group's panel on the top bar, unless it is already open. On a
 * phone there is no such button and nothing happens.
 *
 * @param page - A page showing the signed-in app.
 * @param group - The group's label.
 * @returns The panel, which exists only while it is open.
 */
export async function openMenuGroup(
  page: Page,
  group: MenuGroupName,
): Promise<Locator> {
  const button = menuButton(page, group);
  await shellReady(page);
  if (await isCollapsed(button)) await button.click();
  return page.getByRole("group", { name: group, exact: true });
}

/**
 * A group's button on the top bar (760px and wider).
 *
 * @param page - A page showing the signed-in app.
 * @param group - The group's label.
 */
export function menuButton(page: Page, group: MenuGroupName): Locator {
  return page
    .getByRole("navigation", { name: "Main" })
    .getByRole("button", { name: group, exact: true });
}

/**
 * The link to a menu screen, named by the screen and, on Alerts and Sync
 * center, the count shown beside it.
 *
 * @param scope - The page, or a part of it such as an open panel.
 * @param name - The screen's menu label.
 */
export function menuLink(scope: Page | Locator, name: string): Locator {
  const label = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return scope.getByRole("link", {
    name: new RegExp(`^${label}( \\d+\\+?)?$`),
  });
}

/**
 * Opens the account panel on the top bar (who is signed in, the Flight
 * Program, My certifications, Settings, the demo's previews and Sign out),
 * unless it is already open. On a phone those controls are in the "All
 * sections" sheet, and nothing happens.
 *
 * @param page - A page showing the signed-in app.
 * @returns The panel, which exists only while it is open.
 */
export async function openAccount(page: Page): Promise<Locator> {
  const button = page.getByRole("button", { name: "Account", exact: true });
  await shellReady(page);
  if (await isCollapsed(button)) await button.click();
  return page.getByRole("group", { name: "Account", exact: true });
}

/**
 * Lists the screens the top bar's menu panels offer, opening each group in
 * turn, then closes the last panel.
 *
 * @param page - A page showing the signed-in app at 760px or wider.
 * @returns The screens' labels, without counts, in panel order.
 */
export async function menuScreenNames(page: Page): Promise<string[]> {
  const names: string[] = [];
  const menu = page.getByRole("navigation", { name: "Main" });
  await expect(menu.getByRole("button").first()).toBeVisible();
  for (const section of MENU_SECTIONS) {
    const group = section.label as MenuGroupName;
    if (!(await menuButton(page, group).isVisible())) continue;
    const panel = await openMenuGroup(page, group);
    await expect(panel).toBeVisible();
    names.push(...(await panel.locator(".menu-link-name").allInnerTexts()));
  }
  await page.keyboard.press("Escape");
  return names;
}

/**
 * The app shell's Log flight button, which opens the flight form for any
 * aircraft the person may log: on the top bar from 760px, on the bottom tab
 * bar below. Aircraft cards carry buttons of the same name, so the search
 * stays inside the shell.
 *
 * @param page - A page showing the signed-in app.
 */
export function logFlightButton(page: Page): Locator {
  return page
    .getByRole("banner")
    .or(page.getByRole("navigation", { name: "Primary" }))
    .getByRole("button", { name: "Log flight", exact: true });
}

// The top bar is part of the shell at every width. Found by its class, as an
// open "All sections" sheet takes it out of the accessibility tree.
async function shellReady(page: Page) {
  await expect(page.locator(".topbar")).toBeVisible();
}

async function isCollapsed(button: Locator) {
  if (!(await button.isVisible())) return false;
  return (await button.getAttribute("aria-expanded")) === "false";
}

function groupOf(name: string): MenuGroupName | undefined {
  const screen = MENU_SCREENS.find((candidate) => candidate.label === name);
  if (!screen) throw new Error(`No menu screen is named "${name}".`);
  const column = MENU_COLUMNS.find((c) => c.paths.includes(screen.path));
  const section = MENU_SECTIONS.find((s) => s.key === column?.section);
  return section?.label as MenuGroupName | undefined;
}
