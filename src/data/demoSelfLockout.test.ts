/**
 * Responsibility: Pins that the demo, as the server does, refuses a Flight
 *   Program or system administrator's change that would end their own
 *   administrator access, and leaves the stored demo as it was.
 * Layer: Test. Vitest suite over fake-indexeddb; never shipped in the build.
 * Dependencies: src/data/store.ts, src/data/local.ts, src/data/demo.ts,
 *   src/domain/accountRules.
 */
import "fake-indexeddb/auto";
import { afterEach, expect, it, vi } from "vitest";
import { readSnapshot, saveSnapshot } from "./local";
import { demoSnapshot } from "./demo";
import type { Snapshot } from "../domain/model";
import {
  OWN_ADMINISTRATION_REQUIRED,
  OWN_SYSTEM_ADMINISTRATION_REQUIRED,
} from "../domain/accountRules";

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

// The demo, its seed changed by `edit`, signed in as its first user.
async function demoAs(namespace: string, edit: (s: Snapshot) => void) {
  vi.stubGlobal("navigator", { onLine: true });
  const s = demoSnapshot();
  edit(s);
  s.members = s.members.map((m) => (m.id === s.user.id ? s.user : m));
  await saveSnapshot(namespace + ":all", s);
  const { useWorkspace } = await import("./store");
  await useWorkspace.getState().initialize(namespace, true);
  useWorkspace.setState({ online: true });
  const stored = () => readSnapshot(namespace + ":all");
  return { backend: useWorkspace.getState().backend!, user: s.user, stored };
}

it("refuses the demo program administrator's changes that end their own administrator access", async () => {
  const { backend, user, stored } = await demoAs("demo-own-program", (s) => {
    s.groups.push(ADMIN_GROUP);
    s.user = { ...s.user, isAdmin: false, groupIds: [ADMIN_GROUP.id] };
  });
  const userId = user.id;
  const before = await stored();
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
    () => backend.deleteGroup(ADMIN_GROUP.id, ""),
  ];
  for (const attempt of attempts)
    await expect(attempt()).rejects.toThrow(OWN_ADMINISTRATION_REQUIRED);
  expect(await stored()).toEqual(before);
});

// The server checks a group edit's self-lockout before its aircraft and its
// name, so an edit that breaks all three gets the same message in both.
it("names the self-lockout first for a group edit that also takes foreign aircraft and a used name, as the server does", async () => {
  const { backend, stored } = await demoAs("demo-own-group-order", (s) => {
    s.groups.push(ADMIN_GROUP);
    s.user = { ...s.user, isAdmin: false, groupIds: [ADMIN_GROUP.id] };
  });
  const before = await stored();
  await expect(
    backend.saveGroup({
      ...ADMIN_GROUP,
      name: "Pilots",
      programAdmin: false,
      aircraftIds: ["unknown-aircraft"],
      allAircraft: false,
    }),
  ).rejects.toThrow(OWN_ADMINISTRATION_REQUIRED);
  expect(await stored()).toEqual(before);
});

// A second active system administrator, so the last-administrator rule does
// not apply.
const SECOND_ADMIN = {
  id: "second-admin",
  name: "Sam Second",
  email: "second@example.test",
  active: true,
  isAdmin: true,
  groupIds: [],
};

it("refuses the demo's only system administrator's own demotion or disabling as the last one, as the server does", async () => {
  const { backend, user, stored } = await demoAs("demo-last-system", () => {});
  const before = await stored();
  for (const change of [{ isAdmin: false }, { active: false }])
    await expect(backend.updateUser({ ...user, ...change })).rejects.toThrow(
      "Keep at least one active administrator.",
    );
  expect(await stored()).toEqual(before);
});

it("refuses the demo system administrator's own demotion or disabling while another remains", async () => {
  const { backend, user, stored } = await demoAs("demo-own-system", (s) => {
    s.members.push(SECOND_ADMIN);
  });
  const before = await stored();
  for (const change of [{ isAdmin: false }, { active: false }])
    await expect(backend.updateUser({ ...user, ...change })).rejects.toThrow(
      OWN_SYSTEM_ADMINISTRATION_REQUIRED,
    );
  expect(await stored()).toEqual(before);
  await backend.updateUser({ ...SECOND_ADMIN, isAdmin: false });
  expect(
    (await stored())!.members.find((m) => m.id === SECOND_ADMIN.id),
  ).toMatchObject({ isAdmin: false, active: true });
});
