/**
 * Responsibility: Pins permission-group aircraft access (#34): every program
 *   aircraft only by explicit choice, a group whose aircraft left kept
 *   restricted, the notice for groups an earlier edit opened, the Disabled
 *   badge on a disabled administrator (#53), and the warning and refusal
 *   when a system administrator edits their own access, and the retired board
 *   group (ADR-0026): its card offers Delete only, deleting it lists its
 *   members, and /board is no longer a page.
 * Layer: Test. Playwright spec against the demo in a production build.
 * Dependencies: @playwright/test, src/domain/accountRules,
 *   tests/fixtures/demoRoles.ts.
 */
import { test, expect, type Page } from "@playwright/test";
import { OWN_SYSTEM_ADMINISTRATION_REQUIRED } from "../../src/domain/accountRules";
import { becomeRetiredBoardMember } from "../fixtures/demoRoles";

const CHOOSE_AIRCRAFT =
  "Choose the aircraft this group can access, or choose all aircraft in this program.";
// Seed-script source for the N206 crew group's fields, before an id is set.
const CREW_SOURCE = `{ name: "N206 crew", programUuid: "demo-program",
    programAdmin: false, owner: false, permissions: ["read", "flight"] }`;

test("a group whose aircraft left the program stays restricted until aircraft or all aircraft are chosen (#34)", async ({
  page,
}) => {
  await openAdmin(page);
  await seed(
    page,
    `s.programs.push({ ...s.programs[0], uuid: "second", name: "Second program" });
     s.groups.push({ id: "n206-crew", name: "N206 crew", programUuid: "demo-program",
       aircraftIds: ["demo-206"], permissions: ["read", "flight"] });
     s.members = s.members.map((m) =>
       m.id === "demo-pilot" ? { ...m, groupIds: ["n206-crew"] } : m);`,
  );
  await transferN206ToSecondProgram(page);

  await page.goto("/admin");
  await groupsTab(page);
  const row = page.locator(".adm-group").filter({ hasText: "N206 crew" });
  await expect(row.locator(".adm-group-meta")).toContainText(
    "No aircraft in this program",
  );
  await row.getByRole("button", { name: "Edit group", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByRole("radio", { name: "Only selected aircraft" }),
  ).toBeChecked();
  await expect(
    dialog.getByRole("radio", { name: "All aircraft in this program" }),
  ).not.toBeChecked();
  await expect(dialog.getByRole("status")).toContainText(
    "No aircraft in this program.",
  );
  for (const registration of ["N208DF", "N182DF"])
    await expect(
      dialog.getByRole("checkbox", { name: registration, exact: true }),
    ).not.toBeChecked();
  // Renaming alone must not open the group to every program aircraft.
  await dialog.getByLabel("Group name").fill("N206 crew (renamed)");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog.getByRole("alert")).toHaveText(CHOOSE_AIRCRAFT);
  await dialog.getByRole("button", { name: "Close dialog" }).click();
  await expect(row.locator(".adm-group-name")).toHaveText("N206 crew");
  await expect(row.locator(".adm-group-meta")).toContainText(
    "No aircraft in this program",
  );

  // Choosing an aircraft restricts the group to it.
  await row.getByRole("button", { name: "Edit group", exact: true }).click();
  await dialog.getByRole("checkbox", { name: "N208DF", exact: true }).check();
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await expect(row.locator(".adm-group-meta")).toContainText("1 aircraft");

  // Every program aircraft only when chosen.
  await row.getByRole("button", { name: "Edit group", exact: true }).click();
  await dialog
    .getByRole("radio", { name: "All aircraft in this program" })
    .check();
  await expect(
    dialog.getByRole("checkbox", { name: "N208DF", exact: true }),
  ).toBeDisabled();
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await expect(row.locator(".adm-group-meta")).toContainText(
    "All program aircraft",
  );
});

test("a new permission group needs an explicit aircraft access choice (#34)", async ({
  page,
}) => {
  await openAdmin(page);
  await groupsTab(page);
  await page.getByRole("button", { name: "Add group", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Group name").fill("Line pilots");
  await dialog.getByRole("checkbox", { name: "Add flights" }).check();
  for (const name of ["All aircraft in this program", "Only selected aircraft"])
    await expect(dialog.getByRole("radio", { name })).not.toBeChecked();
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog.getByRole("alert")).toHaveText(CHOOSE_AIRCRAFT);
  await dialog.getByRole("radio", { name: "Only selected aircraft" }).check();
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await dialog
    .getByRole("radio", { name: "All aircraft in this program" })
    .check();
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await expect(groupMeta(page, "Line pilots")).toContainText(
    "All program aircraft",
  );
  // Checking an aircraft chooses selected aircraft.
  await page.getByRole("button", { name: "Add group", exact: true }).click();
  await dialog.getByLabel("Group name").fill("N182 crew");
  await dialog.getByRole("checkbox", { name: "N182DF", exact: true }).check();
  await expect(
    dialog.getByRole("radio", { name: "Only selected aircraft" }),
  ).toBeChecked();
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await expect(groupMeta(page, "N182 crew")).toContainText("1 aircraft");
  // Program administrators cover every aircraft; no choice is asked.
  await page.getByRole("button", { name: "Add group", exact: true }).click();
  await dialog.getByLabel("Group name").fill("Managers");
  await dialog
    .getByRole("checkbox", { name: "Flight Program administrator" })
    .check();
  await expect(dialog.getByRole("radio")).toHaveCount(0);
  await expect(
    dialog.getByText(
      "Flight Program administrators can access every aircraft in this program.",
    ),
  ).toBeVisible();
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).not.toBeVisible();
});

test("a system administrator is warned, then refused, before removing their own access", async ({
  page,
}) => {
  await openAdmin(page);
  const alex = page
    .locator(".adm-row")
    .filter({ hasText: "alex@example.test" });
  const dialog = page.getByRole("dialog");
  const warning = dialog
    .getByRole("status")
    .filter({ hasText: OWN_SYSTEM_ADMINISTRATION_REQUIRED });
  const flag = (name: string) =>
    dialog.getByRole("checkbox", { name, exact: true });
  const editAlex = () =>
    alex.getByRole("button", { name: "Edit access", exact: true }).click();
  const save = () =>
    dialog.getByRole("button", { name: "Save user", exact: true }).click();
  const close = () =>
    dialog.getByRole("button", { name: "Close dialog" }).click();
  // The demo's only administrator: the last-administrator rule comes first,
  // with the server's message.
  await editAlex();
  await flag("Account active").uncheck();
  await expect(warning).toBeVisible();
  await save();
  await expect(dialog.getByRole("alert")).toHaveText(
    "Keep at least one active administrator.",
  );
  await close();
  await seed(
    page,
    `s.members.push({ id: "second-admin", name: "Sam Second",
       email: "second@example.test", isAdmin: true, active: true, groupIds: [] });`,
  );
  await editAlex();
  await expect(warning).toHaveCount(0);
  await flag("Global administrator (all aircraft and settings)").uncheck();
  await expect(warning).toBeVisible();
  await flag("Global administrator (all aircraft and settings)").check();
  await expect(warning).toHaveCount(0);
  await flag("Account active").uncheck();
  await expect(warning).toBeVisible();
  await save();
  await expect(dialog.getByRole("alert")).toHaveText(
    OWN_SYSTEM_ADMINISTRATION_REQUIRED,
  );
  await close();
  await page.reload();
  await expect(alex.locator(".adm-badge")).toHaveText("Administrator");
});

// The group form refuses to make or edit a board group, so the spec stores
// one, as an install that held one before the Board view was retired does.
test("a stored board group shows as retired with Delete only, and deleting it lists its member and removes it (ADR-0026)", async ({
  page,
}) => {
  await openAdmin(page);
  await seed(
    page,
    `s.groups.push({ id: "retired-board", name: "Board (read-only)",
       programUuid: "demo-program", aircraftIds: [], permissions: ["read"],
       board: true });
     s.members = s.members.map((m) =>
       m.id === "demo-pilot" ? { ...m, groupIds: ["retired-board"] } : m);`,
  );
  await groupsTab(page);
  const card = page
    .locator(".adm-group")
    .filter({ hasText: "Board (read-only)" });
  await expect(card).toHaveCount(1);
  await expect(card).toContainText("Retired board group: no access");
  await expect(card).toContainText(
    "Members get nothing from this group. Delete it.",
  );
  await expect(card.locator(".adm-group-meta dd").first()).toHaveText(
    "Nothing",
  );
  await expect(card.locator(".adm-group-meta")).toContainText("Jordan Lee");
  await expect(
    card.getByRole("button", { name: "Edit group", exact: true }),
  ).toHaveCount(0);

  await card.getByRole("button", { name: "Delete group", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Jordan Lee");
  await dialog
    .getByRole("button", { name: "Delete permission group", exact: true })
    .click();
  await expect(dialog).not.toBeVisible();
  await expect(card).toHaveCount(0);
  await page.reload();
  await groupsTab(page);
  await expect(card).toHaveCount(0);
});

// Deleting removes the card that held focus; focus must land on the card that
// takes its place, and on the section's heading once none is left.
test("focus moves to the next group, then to the heading, as groups are deleted", async ({
  page,
}) => {
  await openAdmin(page);
  await seed(
    page,
    `s.groups.push({ id: "retired-board", name: "Board (read-only)",
       programUuid: "demo-program", aircraftIds: [], permissions: ["read"],
       board: true });`,
  );
  await groupsTab(page);
  const cards = page.locator(".adm-group");
  expect(await cards.count()).toBeGreaterThan(1);
  // The line is on the page from the start, empty, so a screen reader is
  // already watching it when the first deletion sets its text.
  const status = page.locator("#group-deleted-announcer");
  await expect(status).toHaveCount(1);
  await expect(status).toHaveText("");
  while ((await cards.count()) > 1) {
    const name = await cards.first().locator(".adm-group-name").innerText();
    await deleteFirstGroup(page);
    // Each deletion is announced, by the group's name, so no two are alike.
    await expect(status).toHaveText(`Permission group ${name} deleted.`);
    const focused = await page.evaluate(() => {
      const el = document.activeElement;
      return {
        tag: el?.tagName,
        inCard: !!el?.closest("article.adm-group"),
      };
    });
    expect(focused).toEqual({ tag: "BUTTON", inCard: true });
  }
  const last = await cards.first().locator(".adm-group-name").innerText();
  await deleteFirstGroup(page);
  await expect(cards).toHaveCount(0);
  // The page's heading takes focus, so the person is not left on the body,
  // and the last deletion is announced although the list is gone.
  await expect(status).toHaveText(`Permission group ${last} deleted.`);
  await expect
    .poll(() =>
      page.evaluate(() =>
        /^H[1-3]$/.test(document.activeElement?.tagName ?? ""),
      ),
    )
    .toBe(true);
  // Leaving Administration takes the line, and its last message, with it.
  await page
    .getByRole("link", { name: "Overview", exact: true })
    .first()
    .click();
  await expect(
    page.getByRole("heading", { name: "Fleet overview" }),
  ).toBeVisible();
  await expect(status).toHaveCount(0);
});

// A deletion the server refuses (its members changed since the preview)
// keeps the group, moves no focus and announces nothing.
test("a refused deletion keeps the group, the focus and the silence", async ({
  page,
}) => {
  await openAdmin(page);
  await groupsTab(page);
  const card = page.locator(".adm-group").first();
  const name = await card.locator(".adm-group-name").innerText();
  await card.getByRole("button", { name: "Delete group", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText(name);
  await page.evaluate(async () => {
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
      const group = s.groups[0];
      s.members.push({
        id: "late-member",
        name: "Late Member",
        email: "late@example.test",
        isAdmin: false,
        active: true,
        groupIds: [group.id],
      });
      entry.update(s);
      entry.continue();
    };
    await new Promise<void>((resolve) => (tx.oncomplete = () => resolve()));
    db.close();
  });
  await dialog
    .getByRole("button", { name: "Delete permission group", exact: true })
    .click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await dialog.getByRole("button", { name: "Close dialog" }).click();
  await expect(dialog).not.toBeVisible();
  await expect(
    page.locator(".adm-group").filter({ hasText: name }),
  ).toHaveCount(1);
  await expect(page.locator("#group-deleted-announcer")).toHaveText("");
});

async function deleteFirstGroup(page: Page) {
  await page
    .locator(".adm-group")
    .first()
    .getByRole("button", { name: "Delete group", exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  await dialog
    .getByRole("button", { name: "Delete permission group", exact: true })
    .click();
  await expect(dialog).not.toBeVisible();
}

// A stored board group names no aircraft, and a group with none reads every
// aircraft, so only readsProgram keeps its member from the whole fleet.
test("a member whose only group is a retired board group sees no aircraft on the overview (ADR-0026)", async ({
  page,
}) => {
  await openAdmin(page);
  await page.goto("/");
  await expect(
    page.getByRole("article", { name: "N208DF", exact: true }),
  ).toBeVisible();
  await becomeRetiredBoardMember(page);
  await page.reload();
  await expect(page.getByText("No aircraft to display")).toBeVisible();
  await expect(
    page.getByText("Ask your administrator to assign aircraft access."),
  ).toBeVisible();
  await expect(page.getByRole("article")).toHaveCount(0);
});

test("/board is no longer a page, for an administrator and for a member of a retired board group", async ({
  page,
}) => {
  await openAdmin(page);
  await page.goto("/board");
  await expectNotFound(page);
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Fleet overview" }),
  ).toBeVisible();
  await becomeRetiredBoardMember(page);
  await page.goto("/board");
  await expectNotFound(page);
});

test("a disabled administrator is badged Disabled (#53)", async ({ page }) => {
  await openAdmin(page);
  await seed(
    page,
    `s.members.push({ id: "former-admin", name: "Casey Former",
       email: "casey@example.test", isAdmin: true, active: false, groupIds: [] });`,
  );
  const row = page
    .locator(".adm-row")
    .filter({ hasText: "casey@example.test" });
  await expect(row.locator(".adm-badge")).toHaveText("Disabled");
  await expect(
    page
      .locator(".adm-row")
      .filter({ hasText: "alex@example.test" })
      .locator(".adm-badge"),
  ).toHaveText("Administrator");
});

test("Administration lists groups an edit before the #34 fix opened to all aircraft until an administrator chooses", async ({
  page,
}) => {
  await openAdmin(page);
  await seed(
    page,
    `const crew = ${CREW_SOURCE};
     s.programs.push({ ...s.programs[0], uuid: "second", name: "Second program" });
     s.groups.push({ ...crew, id: "n206-crew", aircraftIds: ["demo-206"] },
       { ...crew, id: "line-crew", name: "Line crew", aircraftIds: [] });
     s.members = s.members.map((m) =>
       m.id === "demo-pilot" ? { ...m, groupIds: ["n206-crew"] } : m);
     s.audit.unshift(
       ${groupSavedSource("2026-10-01T12:00:00Z", "undefined", '{ ...crew, id: "line-crew", name: "Line crew", aircraftIds: [] }')},
       ${groupSavedSource("2026-10-01T12:00:00Z", "undefined", '{ ...crew, id: "n206-crew", aircraftIds: ["demo-206"] }')});`,
  );
  await transferN206ToSecondProgram(page);
  // Before the fix, renaming the group then dropped N206DF and saved it empty.
  await seed(
    page,
    `const crew = ${CREW_SOURCE};
     s.groups = s.groups.map((g) =>
       g.id === "n206-crew" ? { ...g, aircraftIds: [] } : g);
     s.audit.unshift(${groupSavedSource(
       "2026-10-20T12:00:00Z",
       'JSON.stringify({ ...crew, aircraftIds: ["demo-206"] })',
       '{ ...crew, id: "n206-crew", aircraftIds: [] }',
     )});`,
  );

  await page.goto("/admin");
  await groupsTab(page);
  const notice = page.getByRole("region", {
    name: "Check aircraft access for 2 permission groups",
  });
  await expect(notice).toBeVisible();
  const items = notice.getByRole("listitem");
  await expect(items).toHaveCount(2);
  await expect(items.nth(0)).toContainText("N206 crew");
  await expect(items.nth(0)).toContainText("Opened to all aircraft");
  await expect(items.nth(0)).toContainText(
    "Limited to N206DF (now in Second program) until Alex Morgan saved it with no aircraft on Oct 20, 2026.",
  );
  await expect(items.nth(0)).toContainText("Members: Jordan Lee");
  await expect(items.nth(1)).toContainText("Line crew");
  await expect(items.nth(1)).toContainText(
    "Cannot determine: Alex Morgan created it with all aircraft on Oct 1, 2026, before the form asked for an explicit choice.",
  );
  await expect(items.nth(1)).toContainText("No members");
  // Nothing was changed automatically.
  const row = page.locator(".adm-group").filter({ hasText: "N206 crew" });
  await expect(row.locator(".adm-group-meta")).toContainText(
    "All program aircraft",
  );

  // The form asks for the choice again; saving unchanged is refused.
  await items
    .nth(0)
    .getByRole("button", { name: "Edit group", exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Confirm aircraft access.");
  for (const name of ["All aircraft in this program", "Only selected aircraft"])
    await expect(dialog.getByRole("radio", { name })).not.toBeChecked();
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog.getByRole("alert")).toHaveText(CHOOSE_AIRCRAFT);
  await dialog
    .getByRole("radio", { name: "All aircraft in this program" })
    .check();
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).not.toBeVisible();
  const remaining = page.getByRole("region", {
    name: "Check aircraft access for 1 permission group",
  });
  await expect(remaining.getByRole("listitem")).toHaveCount(1);
  await expect(remaining).toContainText("Line crew");
  await expect(row.locator(".adm-group-meta")).toContainText(
    "All program aircraft",
  );

  // Restricting the other group clears the notice.
  await remaining
    .getByRole("button", { name: "Edit group", exact: true })
    .click();
  await dialog.getByRole("checkbox", { name: "N208DF", exact: true }).check();
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await expect(remaining).toHaveCount(0);
  await expect(groupMeta(page, "Line crew")).toContainText("1 aircraft");
});

/**
 * Runs `script` on every stored demo snapshot with a signed-in user, as the
 * body of a function of `s`, then reloads.
 */
async function seed(page: Page, script: string) {
  await page.evaluate(async (source) => {
    const edit = new Function("s", source) as (s: unknown) => void;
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
      if (entry.value?.user) {
        edit(entry.value);
        entry.update(entry.value);
      }
      entry.continue();
    };
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  }, script);
  await page.reload();
}

/** Seed-script source for a change-log entry as saveGroup wrote it before #34. */
function groupSavedSource(at: string, before: string, after: string) {
  return `{ uuid: crypto.randomUUID(), at: Date.parse("${at}"), actorId: "demo-admin",
       action: "group.saved", entityUuid: ${after}.id, before: ${before},
       after: JSON.stringify({ ...${after}, id: undefined }) }`;
}

async function openAdmin(page: Page) {
  await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
  await page.goto("/admin");
  await expect(
    page.getByRole("heading", { name: "Administration", exact: true }),
  ).toBeVisible();
}

async function groupsTab(page: Page) {
  await page
    .getByRole("group", { name: "Administration sections" })
    .getByRole("button", { name: "Permission groups", exact: true })
    .click();
}

/** Moves N206DF to the seeded Second program, out of the N206 crew's reach. */
async function transferN206ToSecondProgram(page: Page) {
  await page.goto("/programs");
  const transfer = page.locator("section[aria-labelledby=ops-transfer-title]");
  await transfer
    .getByText("Transfer records between Flight Programs", { exact: true })
    .click();
  await transfer
    .getByLabel("Record to transfer")
    .selectOption({ label: "N206DF" });
  await transfer
    .getByLabel("Destination Flight Program")
    .selectOption({ label: "Second program" });
  await transfer
    .getByLabel("Transfer reason")
    .fill("Aircraft moved to the second program.");
  await transfer.getByRole("button", { name: "Transfer record" }).click();
  await expect(
    page.getByText("Record transferred to its destination Flight Program."),
  ).toBeVisible();
}

async function expectNotFound(page: Page) {
  await expect(
    page.getByRole("heading", { level: 1, name: "Page not found" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Fleet summary" }),
  ).toHaveCount(0);
}

function groupMeta(page: Page, name: string) {
  return page
    .locator(".adm-group")
    .filter({ hasText: name })
    .locator(".adm-group-meta");
}
