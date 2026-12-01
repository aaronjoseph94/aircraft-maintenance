/**
 * Responsibility: Pins that the demo, as the server does, refuses a Flight
 *   Program administrator's change that would end their own administrator
 *   access, and leaves the stored demo as it was.
 * Layer: Test. Vitest suite over fake-indexeddb; never shipped in the build.
 * Dependencies: src/data/store.ts, src/data/local.ts, src/data/demo.ts,
 *   src/domain/accountRules.
 */
import "fake-indexeddb/auto";
import { afterEach, expect, it, vi } from "vitest";
import { readSnapshot, saveSnapshot } from "./local";
import { demoSnapshot } from "./demo";
import { OWN_ADMINISTRATION_REQUIRED } from "../domain/accountRules";

const NAMESPACE = "demo-self-lockout-test";
const PROGRAM = "demo-program";
const ADMIN_GROUP = {
  id: "program-admin",
  programUuid: PROGRAM,
  name: "Program administrators",
  programAdmin: true,
  aircraftIds: [],
  permissions: ["read" as const],
};

afterEach(() => {
  vi.unstubAllGlobals();
});

// The demo signed in as a program administrator who is not a system one.
async function programAdministrator() {
  vi.stubGlobal("navigator", { onLine: true });
  const s = demoSnapshot();
  s.groups.push(ADMIN_GROUP);
  s.user = { ...s.user, isAdmin: false, groupIds: [ADMIN_GROUP.id] };
  s.members = s.members.map((m) => (m.id === s.user.id ? s.user : m));
  await saveSnapshot(NAMESPACE + ":all", s);
  const { useWorkspace } = await import("./store");
  await useWorkspace.getState().initialize(NAMESPACE, true);
  useWorkspace.setState({ online: true });
  return { backend: useWorkspace.getState().backend!, userId: s.user.id };
}

it("refuses the demo program administrator's changes that end their own administrator access", async () => {
  const { backend, userId } = await programAdministrator();
  const before = await readSnapshot(NAMESPACE + ":all");
  const attempts = [
    () => backend.updateProgramAccess(userId, PROGRAM, [], true),
    () => backend.updateProgramAccess(userId, PROGRAM, ["demo-pilots"], false),
    () =>
      backend.saveGroup({
        ...ADMIN_GROUP,
        programAdmin: false,
        allAircraft: true,
      }),
    () => backend.previewGroupDeletion(ADMIN_GROUP.id),
  ];
  for (const attempt of attempts)
    await expect(attempt()).rejects.toThrow(OWN_ADMINISTRATION_REQUIRED);
  expect(await readSnapshot(NAMESPACE + ":all")).toEqual(before);
});
