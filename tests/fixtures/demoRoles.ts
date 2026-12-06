/**
 * Responsibility: Switches the demo's signed-in user to another role inside
 *   the browser's stored snapshots, for specs that need a non-administrator.
 * Layer: Test. Fixture for the Playwright specs.
 * Dependencies: @playwright/test (types), src/domain/model.ts (Permission).
 */
import type { Page } from "@playwright/test";
import type { Permission } from "../../src/domain/model";

/**
 * Makes the signed-in demo user a non-administrator in one Pilots group with
 * read, flight and discrepancy permissions, in every stored snapshot. The
 * page must be reloaded to show the new role.
 *
 * @param page - A page with the demo open.
 * @param extra - Further permissions for the group, such as maintenance.
 */
export async function becomePilot(page: Page, extra: Permission[] = []) {
  await page.evaluate(async (more) => {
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
      s.groups.push({
        id: "pilot-only",
        name: "Pilots",
        programUuid: "demo-program",
        aircraftIds: [],
        permissions: ["read", "flight", "discrepancy", ...more],
      });
      s.user = {
        ...s.user,
        isAdmin: false,
        groupIds: ["pilot-only"],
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
  }, extra);
}
