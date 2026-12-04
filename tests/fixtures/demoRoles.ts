/**
 * Responsibility: Switches the demo's signed-in user to another role inside
 *   the browser's stored snapshots, for specs that need a non-administrator.
 * Layer: Test. Fixture for the Playwright specs.
 * Dependencies: @playwright/test (types).
 */
import type { Page } from "@playwright/test";

/**
 * Makes the signed-in demo user a non-administrator in one Pilots group with
 * read, flight and discrepancy permissions, in every stored snapshot. The
 * page must be reloaded to show the new role.
 *
 * @param page - A page with the demo open.
 */
export async function becomePilot(page: Page) {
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
      s.groups.push({
        id: "pilot-only",
        name: "Pilots",
        programUuid: "demo-program",
        aircraftIds: [],
        permissions: ["read", "flight", "discrepancy"],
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
  });
}
