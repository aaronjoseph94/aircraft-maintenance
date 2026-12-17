/**
 * Responsibility: Switches the demo's signed-in user to another role inside
 *   the browser's stored snapshots, for specs that need a non-administrator.
 * Layer: Test. Fixture for the Playwright specs.
 * Dependencies: @playwright/test (types), src/domain/model.ts (Permission).
 */
import type { Page } from "@playwright/test";
import type { Permission } from "../../src/domain/model";

/** The program every demo group belongs to. */
const DEMO_PROGRAM = "demo-program";

/** The group fields a spec stores for the signed-in demo user. */
interface StoredGroup {
  id: string;
  name: string;
  permissions: Permission[];
  board?: true;
}

/**
 * Makes the signed-in demo user a non-administrator in one Pilots group with
 * read, flight and discrepancy permissions, in every stored snapshot. The
 * page must be reloaded to show the new role.
 *
 * @param page - A page with the demo open.
 * @param extra - Further permissions for the group, such as maintenance.
 */
export async function becomePilot(page: Page, extra: Permission[] = []) {
  await joinOnlyGroup(page, {
    id: "pilot-only",
    name: "Pilots",
    permissions: ["read", "flight", "discrepancy", ...extra],
  });
}

/**
 * Makes the signed-in demo user a non-administrator whose only group is a
 * board group stored before board groups were retired (ADR-0026), in every
 * stored snapshot. The group cannot be made in the app, which refuses it, so
 * the stored snapshots are where a spec puts it. The page must be reloaded to
 * show the new role.
 *
 * @param page - A page with the demo open.
 */
export async function becomeRetiredBoardMember(page: Page) {
  await joinOnlyGroup(page, {
    id: "retired-board-only",
    name: "Board (read-only)",
    permissions: ["read"],
    board: true,
  });
}

// Every stored snapshot changes, so the role holds whichever one the demo opens.
async function joinOnlyGroup(page: Page, group: StoredGroup) {
  await page.evaluate(
    async ({ stored, programUuid }) => {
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
        s.groups.push({ ...stored, programUuid, aircraftIds: [] });
        s.user = {
          ...s.user,
          isAdmin: false,
          groupIds: [stored.id],
          activeProgramUuid: programUuid,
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
    },
    { stored: group, programUuid: DEMO_PROGRAM },
  );
}
