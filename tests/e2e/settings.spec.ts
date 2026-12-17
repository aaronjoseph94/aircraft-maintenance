/**
 * Responsibility: Pins Settings: the sections each role sees, the panels moved
 *   out of Administration, Costs and Vendors working from Settings, deep
 *   links, the sticky section list and its chosen fill, the theme and alert
 *   digest, the demo's AI tool connection notice, reaching it on a phone, and
 *   the line owners get in its place, and a retired board group's member
 *   seeing what a member with no group sees.
 * Layer: Test. Playwright spec against the demo in a production build.
 * Dependencies: @playwright/test.
 *
 * Settings changes how the app behaves; Administration decides who can do
 * what.
 */
import { test, expect, type Page } from "@playwright/test";
import {
  menuLink,
  openAccount,
  openMenuGroup,
  openScreen,
} from "../fixtures/shell";

const SECTIONS = [
  "My account",
  "Alerts",
  "This device",
  "AI",
  "Flight Program",
  "Organization",
  "System",
];
// The sticky top bar's height (settings.css), which a deep link clears.
const TOP_BAR_PX = 64;
const PHONE = { width: 390, height: 844 };
// Longer than the scroll a link causes takes to reach the section observer.
const SPY_SETTLE_MS = 600;
const DEMO_KEYS_UNAVAILABLE =
  "Not available in the demo: keys and accounts are saved only on a live deployment.";
const REDUCED_VIEW_NOTE =
  "Theme: the sun and moon button. Other changes: ask an administrator.";
const PROGRAM_ADMIN: MemberGroup = {
  id: "program-admin",
  name: "Program administrators",
  permissions: ["read"],
  programAdmin: true,
};
const MECHANIC: MemberGroup = {
  id: "mechanic-only",
  name: "Mechanics",
  permissions: ["read", "maintenance"],
};
const PILOT: MemberGroup = {
  id: "pilot-only",
  name: "Pilots",
  permissions: ["read", "flight", "discrepancy"],
};
// Stored before board groups were retired; it grants nothing (ADR-0026).
const RETIRED_BOARD: MemberGroup = {
  id: "retired-board-only",
  name: "Board (read-only)",
  permissions: ["read"],
  board: true,
};

test("system administrators see all seven sections with the moved panels", async ({
  page,
}) => {
  await openDemo(page);
  await expectSettings(page);
  await expectSections(page, SECTIONS);
  for (const heading of [
    "Certifications",
    "Alert email",
    "Theme",
    "Offline data",
    "Program details",
    "Default labor rate",
    "Aircraft Spruce account",
    "FAA API key and renewal",
    "Address verification",
    "Flight types",
    "Off-site backups",
    "Download this demo's data",
  ])
    await expect(
      page.getByRole("heading", { level: 3, name: heading, exact: true }),
    ).toBeVisible();
  // Both CSV extracts say they are partial and not a backup.
  for (const section of ["#program", "#system"]) {
    const extract = page
      .locator(section)
      .getByRole("region", { name: "CSV extract (partial)", exact: true });
    await expect(extract).toContainText("It is not a backup");
  }
  // The demo turns none of the deployment's optional features on, and says so.
  await expect(
    page
      .locator("#system")
      .getByText(
        "The demo sends no email or device alerts and reports no errors.",
      ),
  ).toBeVisible();
  // Off-site backups are recorded only by the production job.
  await expect(
    page
      .locator("#system")
      .getByText("Off-site backups run only on the production deployment.", {
        exact: true,
      }),
  ).toBeVisible();
  const download = page.waitForEvent("download");
  await page
    .locator("#system")
    .getByRole("button", { name: "Download aircraft.csv", exact: true })
    .click();
  expect((await download).suggestedFilename()).toMatch(/^aircraft-.+\.csv$/);
  // Settings is the last Manage link, and the account panel links it
  // beside My certifications.
  const manage = await openMenuGroup(page, "Manage");
  await expect(manage.getByRole("link").last()).toHaveAccessibleName(
    "Settings",
  );
  await expect(menuLink(manage, "Administration")).toBeVisible();
  const account = await openAccount(page);
  await expect(
    account.getByRole("link", { name: "Settings", exact: true }),
  ).toBeVisible();
  await account
    .getByRole("button", { name: "My certifications", exact: true })
    .click();
  await expect(
    page.getByRole("dialog", { name: "My certifications" }),
  ).toBeVisible();
  // Administration keeps users, groups and aircraft only.
  await page.getByRole("button", { name: "Close dialog" }).click();
  await openScreen(page, "Administration");
  for (const heading of [
    "CSV extract (partial)",
    "FAA API key and renewal",
    "Address verification",
  ])
    await expect(
      page.getByRole("heading", { name: heading, exact: true }),
    ).toHaveCount(0);
});

test("AI holds an Ask AI row that says it needs a live deployment, with no form", async ({
  page,
}) => {
  await openDemo(page);
  await expectSettings(page);
  const row = page.locator("#ai").getByRole("region", {
    name: "Ask AI",
    exact: true,
  });
  await expect(
    row.getByRole("heading", { level: 3, name: "Ask AI", exact: true }),
  ).toBeVisible();
  await expect(row.getByText("Off", { exact: true })).toBeVisible();
  await expect(row.getByText("Not set up in the demo.")).toBeVisible();
  await expect(row.getByText(DEMO_KEYS_UNAVAILABLE)).toHaveCount(1);
  // The demo has no provider to ask, so there is nothing to set.
  for (const control of [
    row.getByLabel("Provider"),
    row.getByLabel("Monthly cap (US dollars)"),
    row.getByRole("button", { name: "Update Ask AI key" }),
    row.getByLabel("New API key"),
  ])
    await expect(control).toHaveCount(0);
});

test("the Ask AI row fits a phone, in Larger text too", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.addInitScript(() => localStorage.setItem("mr-large-text", "on"));
  await openDemo(page, "/settings#ai");
  await expectSettings(page);
  const row = page.locator("#ai").getByRole("region", {
    name: "Ask AI",
    exact: true,
  });
  await row.scrollIntoViewIfNeeded();
  await expect(row).toBeVisible();
  const box = (await row.boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(PHONE.width);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(PHONE.width);
});

test("AI tool connections explain the demo has none, and the MCP switch stays off", async ({
  page,
}) => {
  await openDemo(page);
  await expectSettings(page);
  const ai = page.locator("#ai");
  await expect(
    ai.getByRole("heading", {
      level: 3,
      name: "AI tool connections (MCP)",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    ai.getByText(
      "AI tool connections need a real account on a live deployment; the demo has none.",
    ),
  ).toBeVisible();
  await expect(ai.getByRole("button", { name: "Create token" })).toHaveCount(0);
  const allow = page
    .locator("#ai")
    .getByRole("switch", { name: "Allow MCP connections" });
  await expect(allow).toBeDisabled();
  await expect(allow).not.toBeChecked();
});

test("a pilot has the connections block in AI and never the MCP switch", async ({
  page,
}) => {
  await openDemo(page);
  await expectSettings(page);
  await becomeMember(page, PILOT);
  await expectSettings(page);
  await expect(
    page
      .locator("#ai")
      .getByRole("heading", { name: "AI tool connections (MCP)" }),
  ).toBeVisible();
  await expect(
    page.getByRole("switch", { name: "Allow MCP connections" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "MCP connections", exact: true }),
  ).toHaveCount(0);
});

test("the AI tool connections block fits a phone without sideways scroll", async ({
  page,
}) => {
  await page.setViewportSize(PHONE);
  await openDemo(page);
  await expectSettings(page);
  await page
    .locator("#ai")
    .getByRole("heading", { name: "AI tool connections (MCP)" })
    .scrollIntoViewIfNeeded();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(PHONE.width);
});

for (const anchor of ["ask-ai", "mcp-connections", "ai-tool-connections"])
  test(`the address /settings#${anchor} opens the AI section`, async ({
    page,
  }) => {
    await openDemo(page, `/settings#${anchor}`);
    await expectSettings(page);
    const jump = page.getByRole("navigation", { name: "Settings sections" });
    await expect(
      jump.getByRole("link", { name: "AI", exact: true }),
    ).toHaveAttribute("aria-current", "location");
    await expect(page.locator(`#${anchor}`)).toBeInViewport();
  });

// A member's page is short and the AI section is its last card, so the
// reading band alone would name the section above it.
const VIEWPORTS = [
  { name: "1440", width: 1440, height: 900 },
  { name: "768", width: 768, height: 1024 },
  { name: "390", width: 390, height: 844 },
];
for (const view of VIEWPORTS)
  for (const anchor of ["ai", "ask-ai", "mcp-connections"])
    test(`a pilot's /settings#${anchor} marks AI current at ${view.name}`, async ({
      page,
    }) => {
      await page.setViewportSize(view);
      await openDemo(page);
      await expectSettings(page);
      await becomeMember(page, PILOT);
      await page.goto(`/settings#${anchor}`);
      await expectSettings(page);
      const link = page
        .getByRole("navigation", { name: "Settings sections" })
        .getByRole("link", { name: "AI", exact: true });
      await expect(link).toHaveAttribute("aria-current", "location");
      await expect(page.locator("#ai")).toBeInViewport();
      // Still current after the scroll the link caused has settled.
      await page.waitForTimeout(SPY_SETTLE_MS);
      await expect(link).toHaveAttribute("aria-current", "location");
    });

// The top bar is 64 px and the reading band starts at 88 px (settings.css,
// SECTION_SPY_TOP_PX): the section marked current must be one the reader can
// see below it, however the page was reached and wherever it is scrolled.
const BAND_TOP_PX = 88;
const ROLES: { name: string; group?: MemberGroup }[] = [
  { name: "system administrator" },
  { name: "program administrator", group: PROGRAM_ADMIN },
  { name: "mechanic", group: MECHANIC },
  { name: "pilot", group: PILOT },
];
const AI_ADDRESSES = ["ai", "ask-ai", "mcp-connections", "ai-tool-connections"];

async function currentSection(page: Page) {
  return page.evaluate(() => {
    const links = [
      ...document.querySelectorAll<HTMLAnchorElement>(
        'nav[aria-label="Settings sections"] a[aria-current="location"]',
      ),
    ];
    const id = links[0]?.getAttribute("href")?.slice(1) ?? "";
    const box = document.getElementById(id)?.getBoundingClientRect();
    return {
      count: links.length,
      id,
      bottom: box?.bottom ?? Number.NEGATIVE_INFINITY,
      top: box?.top ?? Number.POSITIVE_INFINITY,
      height: window.innerHeight,
    };
  });
}

for (const view of VIEWPORTS)
  for (const role of ROLES)
    for (const anchor of AI_ADDRESSES)
      test(`${role.name} at ${view.name}: /settings#${anchor} marks a section that is on screen, at once and at the end of the page`, async ({
        page,
      }) => {
        await page.setViewportSize(view);
        await openDemo(page);
        await expectSettings(page);
        if (role.group) await becomeMember(page, role.group);
        await page.goto(`/settings#${anchor}`);
        await expectSettings(page);
        await page.waitForTimeout(SPY_SETTLE_MS);
        const start = await currentSection(page);
        expect(start.count).toBe(1);
        expect(start.id).toBe("ai");
        await page.evaluate(() =>
          window.scrollTo(0, document.documentElement.scrollHeight),
        );
        await page.waitForTimeout(SPY_SETTLE_MS);
        const end = await currentSection(page);
        expect(end.count).toBe(1);
        expect(end.bottom).toBeGreaterThan(BAND_TOP_PX);
        expect(end.top).toBeLessThan(end.height);
      });

test("a pilot pressing AI in the section list marks AI current", async ({
  page,
}) => {
  await openDemo(page);
  await expectSettings(page);
  await becomeMember(page, PILOT);
  await expectSettings(page);
  const link = page
    .getByRole("navigation", { name: "Settings sections" })
    .getByRole("link", { name: "AI", exact: true });
  await link.click();
  await expect(link).toHaveAttribute("aria-current", "location");
  await page.waitForTimeout(SPY_SETTLE_MS);
  await expect(link).toHaveAttribute("aria-current", "location");
});

test("program administrators get Flight Program settings but not System", async ({
  page,
}) => {
  await openDemo(page);
  await expectSettings(page);
  await becomeMember(page, PROGRAM_ADMIN);
  await expectSettings(page);
  await expectSections(page, [
    "My account",
    "Alerts",
    "This device",
    "AI",
    "Flight Program",
  ]);
  for (const heading of [
    "FAA API key and renewal",
    "Address verification",
    "Off-site backups",
  ])
    await expect(
      page.getByRole("heading", { name: heading, exact: true }),
    ).toHaveCount(0);
  await expect(
    page.locator("#account dd").getByText("Flight Program administrator"),
  ).toBeVisible();
  // The Flight Programs edit form, opened from Settings.
  await page
    .getByRole("button", { name: "Edit Flight Program details", exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Edit Flight Program details",
  });
  await dialog
    .getByLabel("Flight Program name", { exact: true })
    .fill("Demo Flight Operations west");
  await dialog
    .getByRole("button", { name: "Save Flight Program", exact: true })
    .click();
  await expect(dialog).not.toBeVisible();
  await expect(page.locator("#program")).toContainText(
    "Demo Flight Operations west",
  );
  const download = page.waitForEvent("download");
  await page
    .locator("#program")
    .getByRole("button", { name: "Download flights.csv", exact: true })
    .click();
  expect((await download).suggestedFilename()).toBe("demo-program-flights.csv");
  // The page has no list of links to other screens: the menu reaches them.
  for (const name of ["Users and access", "Manuals", "Saved addresses"])
    await expect(
      page.locator("#program").getByRole("link", { name }),
    ).toHaveCount(0);
  await expect(page.getByText("Related pages")).toHaveCount(0);
});

test("pilots see only My account, Alerts, This device and AI", async ({
  page,
}) => {
  await openDemo(page);
  await expectSettings(page);
  await becomeMember(page, PILOT);
  await expectSettings(page);
  await expectSections(page, ["My account", "Alerts", "This device", "AI"]);
  for (const heading of ["Default labor rate", "Aircraft Spruce account"])
    await expect(
      page.getByRole("heading", { name: heading, exact: true }),
    ).toHaveCount(0);
  await expect(page.locator("#account")).toContainText("Pilot");
  const manage = await openMenuGroup(page, "Manage");
  await expect(menuLink(manage, "Administration")).toHaveCount(0);
  await expect(manage.getByRole("link").last()).toHaveAccessibleName(
    "Settings",
  );
  // The open panel and its scrim cover the page until it closes.
  await page.keyboard.press("Escape");
  await page
    .getByRole("button", { name: "Edit my certifications", exact: true })
    .click();
  await expect(
    page.getByRole("dialog", { name: "My certifications" }),
  ).toBeVisible();
});

test("a member whose only group is a retired board group sees what a member with no group sees", async ({
  page,
}) => {
  await openDemo(page);
  await expectSettings(page);
  await becomeMember(page, RETIRED_BOARD);
  await expectSettings(page);
  await expectSections(page, ["My account", "Alerts", "This device", "AI"]);
  const manage = await openMenuGroup(page, "Manage");
  await expect(menuLink(manage, "Administration")).toHaveCount(0);
  await expect(manage.getByRole("link").last()).toHaveAccessibleName(
    "Settings",
  );
});

test("the owner view has no Settings link and keeps its portal", async ({
  page,
}) => {
  await openDemo(page, "/");
  await (
    await openAccount(page)
  )
    .getByRole("button", { name: "Preview owner portal", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Your aircraft", exact: true }),
  ).toBeVisible();
  const manage = await openMenuGroup(page, "Manage");
  await expect(menuLink(manage, "Glossary")).toBeVisible();
  await expect(menuLink(manage, "Settings")).toHaveCount(0);
  const account = await openAccount(page);
  await expect(
    account.getByRole("button", { name: "Sign out", exact: true }),
  ).toBeVisible();
  await expect(
    account.getByRole("link", { name: "Settings", exact: true }),
  ).toHaveCount(0);
  await page.goto("/settings");
  await expect(
    page.getByRole("heading", { name: "Your aircraft", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { level: 1, name: "Settings", exact: true }),
  ).toHaveCount(0);
  await page
    .getByRole("button", { name: "Exit owner preview", exact: true })
    .click();
  await expect(
    menuLink(await openMenuGroup(page, "Manage"), "Settings"),
  ).toBeVisible();
});

test("the theme chosen in Settings persists across reload", async ({
  page,
}) => {
  await page.addInitScript(() => {
    sessionStorage.setItem("mr-demo", "true");
    if (!sessionStorage.getItem("theme-seeded")) {
      localStorage.setItem("mr-theme", "light");
      sessionStorage.setItem("theme-seeded", "true");
    }
  });
  await page.goto("/settings#device");
  await expectSettings(page);
  const theme = page.getByRole("group", { name: "Theme", exact: true });
  await expect(
    theme.getByRole("button", { name: "Light", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await theme.getByRole("button", { name: "Dark", exact: true }).click();
  await expect(page.locator("html")).toHaveClass(/\bdark\b/);
  await page.reload();
  await expectSettings(page);
  await expect(page.locator("html")).toHaveClass(/\bdark\b/);
  await expect(
    theme.getByRole("button", { name: "Dark", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  // The top-bar toggle stays and drives the same setting.
  await page
    .getByRole("button", { name: "Switch to light theme", exact: true })
    .click();
  await expect(page.locator("html")).not.toHaveClass(/\bdark\b/);
  await expect(
    theme.getByRole("button", { name: "Light", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
});

test("Match this device follows the device's light or dark setting live (B9)", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.addInitScript(() => {
    sessionStorage.setItem("mr-demo", "true");
    if (!sessionStorage.getItem("theme-seeded")) {
      localStorage.setItem("mr-theme", "dark");
      sessionStorage.setItem("theme-seeded", "true");
    }
  });
  await page.goto("/settings#device");
  await expectSettings(page);
  const html = page.locator("html");
  const theme = page.getByRole("group", { name: "Theme", exact: true });
  const matchDevice = theme.getByRole("button", {
    name: "Match this device",
    exact: true,
  });
  await expect(html).toHaveClass(/\bdark\b/);
  await matchDevice.click();
  await expect(matchDevice).toHaveAttribute("aria-pressed", "true");
  await expect(html).not.toHaveClass(/\bdark\b/);
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(html).toHaveClass(/\bdark\b/);
  expect(await page.evaluate(() => localStorage.getItem("mr-theme"))).toBe(
    "system",
  );
  await page.reload();
  await expectSettings(page);
  await expect(matchDevice).toHaveAttribute("aria-pressed", "true");
  await expect(html).toHaveClass(/\bdark\b/);
  await page.emulateMedia({ colorScheme: "light" });
  await expect(html).not.toHaveClass(/\bdark\b/);
  // A chosen theme stays put when the device changes.
  await theme.getByRole("button", { name: "Dark", exact: true }).click();
  await page.emulateMedia({ colorScheme: "dark" });
  await page.emulateMedia({ colorScheme: "light" });
  await expect(html).toHaveClass(/\bdark\b/);
});

test("a labor rate saved in Settings shows on Costs", async ({ page }) => {
  await openDemo(page, "/settings#program");
  await expectSettings(page);
  const program = page.locator("#program");
  const labor = program.getByRole("region", { name: "Default labor rate" });
  await labor.getByRole("button", { name: "Change rate", exact: true }).click();
  const rate = labor.getByLabel("Rate per hour (USD)", { exact: true });
  await expect(rate).toBeFocused();
  await rate.fill("95.50");
  await labor.getByRole("button", { name: "Save", exact: true }).click();
  await expect(labor.getByText("$95.50", { exact: true })).toBeVisible();
  await expect(rate).toHaveCount(0);
  await expect(
    labor.getByRole("button", { name: "Change rate", exact: true }),
  ).toBeFocused();
  await page.goto("/costs");
  await expect(
    page.getByRole("heading", { name: "Costs", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Default rate $95.50 per hour.")).toBeVisible();
  await expect(page.getByLabel("Rate per hour (USD)")).toHaveCount(0);
});

test("closing the labor rate form discards what was typed and returns focus to Change rate", async ({
  page,
}) => {
  await openDemo(page, "/settings#program");
  await expectSettings(page);
  const labor = page
    .locator("#program")
    .getByRole("region", { name: "Default labor rate" });
  const change = labor.getByRole("button", {
    name: "Change rate",
    exact: true,
  });
  const rate = labor.getByLabel("Rate per hour (USD)", { exact: true });
  await change.click();
  await expect(rate).toBeFocused();
  await rate.fill("123.45");
  await labor.getByRole("button", { name: "Close", exact: true }).click();
  await expect(rate).toHaveCount(0);
  await expect(change).toBeFocused();
  await expect(labor.getByText("123.45")).toHaveCount(0);
  await change.click();
  await expect(rate).not.toHaveValue("123.45");
});

test("the labor rate's Save and Close keep their words whole with Larger text on a phone", async ({
  page,
}) => {
  await page.setViewportSize(PHONE);
  await page.addInitScript(() => localStorage.setItem("mr-large-text", "on"));
  await openDemo(page, "/settings#program");
  await expectSettings(page);
  const labor = page
    .locator("#program")
    .getByRole("region", { name: "Default labor rate" });
  await labor.getByRole("button", { name: "Change rate", exact: true }).click();
  const names = ["Save", "Close"];
  for (const name of names)
    await expect(
      labor.getByRole("button", { name, exact: true }),
    ).toBeVisible();
  // One evaluate reads both buttons and the page together: each word sits on
  // one line, and nothing makes the page scroll sideways.
  const lines = await page.evaluate((labels) => {
    const buttons = [
      ...document.querySelectorAll<HTMLButtonElement>(
        ".set-inline-form .form-footer .button",
      ),
    ].filter((b) => labels.includes(b.textContent?.trim() ?? ""));
    return {
      lines: buttons.map((b) => {
        const range = document.createRange();
        range.selectNodeContents(b);
        return new Set(
          [...range.getClientRects()].map((r) => Math.round(r.top)),
        ).size;
      }),
      wide: document.documentElement.scrollWidth > window.innerWidth,
    };
  }, names);
  expect(lines.lines).toEqual([1, 1]);
  expect(lines.wide).toBe(false);
});

test("alert email is chosen only under Alerts, and needs a connection", async ({
  page,
  context,
}) => {
  await openDemo(page);
  await expectSettings(page);
  const digest = page.getByRole("switch", {
    name: "Email me a daily alert digest",
  });
  await expect(digest).not.toBeChecked();
  await digest.check();
  await expect(digest).toBeChecked();
  // The switch shows the choice at once and stays disabled until it is
  // saved; a reload before then can discard a save still in flight.
  await expect(digest).toBeEnabled();
  await page.reload();
  await expect(digest).toBeChecked();
  await page
    .getByRole("button", { name: "Edit my certifications", exact: true })
    .click();
  const dialog = page.getByRole("dialog", { name: "My certifications" });
  await expect(
    dialog.getByText("Alert email is chosen under Settings → Alerts."),
  ).toBeVisible();
  await expect(dialog.getByRole("checkbox", { name: /alert/i })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Close dialog" }).click();
  await context.setOffline(true);
  await expect(digest).toBeDisabled();
  await expect(
    page.getByText("Reconnect to change alert email."),
  ).toBeVisible();
  await context.setOffline(false);
  await expect(digest).toBeEnabled();
});

test("moved-panel notices and deep links open the right Settings section", async ({
  page,
}) => {
  // Administration has no notice for Settings → System; the menu reaches it.
  await openDemo(page, "/settings#system");
  await expect(
    page.getByRole("heading", { level: 2, name: "System", exact: true }),
  ).toBeInViewport();

  await page.goto("/costs");
  await expect(
    page.getByText("Change it in Settings → Flight Program."),
  ).toBeVisible();
  await page
    .getByRole("link", { name: "Open Flight Program settings" })
    .click();
  await expect(page).toHaveURL(/\/settings#program$/);
  await expect(
    page.getByRole("heading", {
      level: 2,
      name: "Flight Program",
      exact: true,
    }),
  ).toBeInViewport();

  await page.goto("/vendors");
  await expect(
    page.getByText("Link Aircraft Spruce in Settings → Flight Program."),
  ).toBeVisible();
  await page
    .getByRole("link", { name: "Open Flight Program settings" })
    .click();
  await expect(page).toHaveURL(/\/settings#program$/);
  await expect(
    page.getByRole("heading", { name: "Aircraft Spruce account", exact: true }),
  ).toBeVisible();

  // Deep link straight into a section (a fresh page load, not a hash change
  // on the open page), then jump with the section list.
  await page.goto("/sync");
  await page.goto("/settings#system");
  await expect(
    page.getByRole("heading", { level: 2, name: "System", exact: true }),
  ).toBeInViewport();
  const jump = page.getByRole("navigation", { name: "Settings sections" });
  await expect(
    jump.getByRole("link", { name: "System", exact: true }),
  ).toHaveAttribute("aria-current", "location");
  // A link to one block opens its section current, clear of the top bar.
  await page.goto("/sync");
  await page.goto("/settings#organization-flight-types");
  const flightTypes = page.getByRole("heading", {
    level: 3,
    name: "Flight types",
    exact: true,
  });
  await expect(flightTypes).toBeInViewport();
  expect((await flightTypes.boundingBox())!.y).toBeGreaterThan(TOP_BAR_PX);
  await expect(
    jump.getByRole("link", { name: "Organization", exact: true }),
  ).toHaveAttribute("aria-current", "location");
  await jump.getByRole("link", { name: "This device", exact: true }).click();
  await expect(page).toHaveURL(/\/settings#device$/);
  await expect(
    jump.getByRole("link", { name: "This device", exact: true }),
  ).toHaveAttribute("aria-current", "location");
  await expect(
    page.getByRole("heading", { level: 2, name: "This device", exact: true }),
  ).toBeInViewport();

  // Program administrators reach the same section from their Administration.
  await page.goto("/admin");
  await becomeMember(page, PROGRAM_ADMIN);
  await expect(
    page.getByText(
      "Program settings and exports moved to Settings → Flight Program.",
    ),
  ).toBeVisible();
  await page
    .getByRole("link", { name: "Open Flight Program settings" })
    .click();
  await expect(page).toHaveURL(/\/settings#program$/);
  await expect(
    page.getByRole("heading", {
      level: 2,
      name: "Flight Program",
      exact: true,
    }),
  ).toBeInViewport();
});

test("the side list stays in view and follows the section being read", async ({
  page,
}) => {
  await openDemo(page);
  await expectSettings(page);
  const jump = page.getByRole("navigation", { name: "Settings sections" });
  const link = (name: string) => jump.getByRole("link", { name, exact: true });
  await expect(link("My account")).toHaveAttribute("aria-current", "location");
  await page.evaluate(() => {
    const top = document.getElementById("system")!.getBoundingClientRect().top;
    window.scrollTo(0, top + window.scrollY - 120);
  });
  await expect(link("System")).toHaveAttribute("aria-current", "location");
  await expect(link("My account")).not.toHaveAttribute("aria-current");
  await expect(jump).toBeInViewport();
});

test("the chosen section keeps its blue fill under the pointer and focus", async ({
  page,
}) => {
  await openDemo(page);
  await expectSettings(page);
  const jump = page.getByRole("navigation", { name: "Settings sections" });
  const chosen = jump.getByRole("link", { name: "My account", exact: true });
  const fill = () =>
    chosen.evaluate((a) => getComputedStyle(a).backgroundColor);
  const resting = await fill();
  // The fill is a real colour, not the transparent chip beside it.
  expect(resting).not.toBe("rgba(0, 0, 0, 0)");
  await chosen.hover();
  await expect.poll(fill).toBe(resting);
  await chosen.focus();
  await expect.poll(fill).toBe(resting);
});

test("phones reach Settings from the More sheet, not the tab bar", async ({
  page,
}) => {
  await page.setViewportSize(PHONE);
  await openDemo(page, "/");
  await expect(
    page.getByRole("navigation", { name: "Primary" }).getByRole("link", {
      name: "Settings",
    }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "More", exact: true }).click();
  await page
    .getByRole("dialog", { name: "All sections" })
    .getByRole("link", { name: "Settings", exact: true })
    .click();
  await expectSettings(page);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(PHONE.width);
  const box = await page
    .getByRole("navigation", { name: "Settings sections" })
    .getByRole("link", { name: "System", exact: true })
    .boundingBox();
  expect(box).not.toBeNull();
  expect(box!.x + box!.width).toBeLessThanOrEqual(PHONE.width);
});

test("the owner portal's account panel and More sheet say where the theme and account settings are", async ({
  page,
}) => {
  await openDemo(page, "/");
  // The preview is in the desktop account panel.
  await (
    await openAccount(page)
  )
    .getByRole("button", { name: "Preview owner portal", exact: true })
    .click();
  // On a desktop the account panel says it in place of the Settings link.
  const panel = await openAccount(page);
  await expect(panel.getByText(REDUCED_VIEW_NOTE)).toBeVisible();
  await expect(
    panel.getByRole("link", { name: "Settings", exact: true }),
  ).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.setViewportSize(PHONE);
  await page.getByRole("button", { name: "More", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "All sections" });
  await expect(sheet.getByText(REDUCED_VIEW_NOTE)).toBeVisible();
  await expect(
    sheet.getByRole("button", { name: "Sign out", exact: true }),
  ).toBeVisible();
  await expect(
    sheet.getByRole("link", { name: "Settings", exact: true }),
  ).toHaveCount(0);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(PHONE.width);
});

interface MemberGroup {
  id: string;
  name: string;
  permissions: string[];
  programAdmin?: boolean;
  board?: true;
}

async function openDemo(page: Page, path = "/settings") {
  await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
  await page.goto(path);
}

async function expectSettings(page: Page) {
  await expect(
    page.getByRole("heading", { level: 1, name: "Settings", exact: true }),
  ).toBeVisible();
}

/** Asserts the section list and level-2 headings show exactly `visible`. */
async function expectSections(page: Page, visible: string[]) {
  const jump = page.getByRole("navigation", { name: "Settings sections" });
  await expect(jump.getByRole("link")).toHaveText(visible);
  for (const name of SECTIONS)
    await expect(
      page.getByRole("heading", { level: 2, name, exact: true }),
    ).toHaveCount(visible.includes(name) ? 1 : 0);
}

/**
 * Replaces the demo user's access with one permission group in the demo
 * program, in every stored snapshot, then reloads.
 */
async function becomeMember(page: Page, group: MemberGroup) {
  // Edit the stored snapshot only once the app has started, or its own
  // startup save can land after this edit and undo it.
  await expect(page.getByRole("main")).toBeVisible();
  await page.evaluate(async (g) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("mr-v1");
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(request.result);
    });
    const tx = db.transaction("snapshots", "readwrite");
    const cursor = tx.objectStore("snapshots").openCursor();
    cursor.onsuccess = () => {
      const entry = cursor.result;
      if (!entry) return;
      const s = entry.value;
      s.groups.push({ ...g, programUuid: "demo-program", aircraftIds: [] });
      s.user = {
        ...s.user,
        isAdmin: false,
        groupIds: [g.id],
        activeProgramUuid: "demo-program",
      };
      s.members = s.members.map((m: { id: string }) =>
        m.id === s.user.id ? s.user : m,
      );
      entry.update(s);
      entry.continue();
    };
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  }, group);
  await page.reload();
}
