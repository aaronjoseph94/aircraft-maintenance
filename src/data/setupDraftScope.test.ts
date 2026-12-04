/**
 * Responsibility: Pins that an aircraft-setup draft never reaches another
 *   user of the device: across sign-out, a session's end, the demo's account
 *   switch, and the one-time discard of drafts saved before they were scoped,
 *   which never stops the workspace opening.
 * Layer: Test. Vitest suite over fake-indexeddb; never shipped in the build.
 * Dependencies: src/data (store, aircraftSetupSession, demo), src/domain/model
 *   (types).
 */
import "fake-indexeddb/auto";
import { afterEach, expect, it, vi } from "vitest";
import type { Snapshot } from "../domain/model";
import {
  UNSCOPED_SETUP_DRAFT_NOTICE,
  editSetupDraft,
  openSetupSession,
  setupDraftKey,
  setupSession,
} from "./aircraftSetupSession";
import { demoSnapshot } from "./demo";

const OTHER_USER = "user-b";
const EMPTY = { inspectionCsv: "", adCsv: "", done: [] };

afterEach(() => vi.unstubAllGlobals());

// A localStorage whose own enumerable keys are its entries, as the store's
// sign-out sweep reads them.
function stubStorage(entries: Record<string, string> = {}) {
  const storage: Record<string, string> = { ...entries };
  const methods = {
    getItem: (key: string) => storage[key] ?? null,
    setItem: (key: string, value: string) => void (storage[key] = value),
    removeItem: (key: string) => void delete storage[key],
  };
  for (const [name, value] of Object.entries(methods))
    Object.defineProperty(storage, name, { value, configurable: true });
  vi.stubGlobal("localStorage", storage);
  return storage;
}

async function signedIn(namespace: string, snapshot: Snapshot) {
  vi.stubGlobal("navigator", { onLine: true });
  const { useWorkspace } = await import("./store");
  await useWorkspace.getState().initialize(namespace, false);
  useWorkspace.setState({ snapshot, blocked: false });
  return useWorkspace;
}

it("clears the draft on sign-out, so neither the next user nor the same one gets it back", async () => {
  const storage = stubStorage();
  const namespace = "setup-scope-sign-out";
  const snapshot = demoSnapshot();
  const aircraft = snapshot.aircraft[0].uuid;
  const ofA = setupDraftKey(namespace, snapshot.user.id, aircraft);
  const workspace = await signedIn(namespace, snapshot);
  editSetupDraft(ofA, { inspectionCsv: "A's annual" });

  await workspace.getState().signOutLocal();

  expect(Object.keys(storage)).toEqual([]);
  openSetupSession(ofA);
  expect(setupSession(ofA).draft).toEqual(EMPTY);
  const ofB = setupDraftKey(namespace, OTHER_USER, aircraft);
  expect(setupSession(ofB).draft).toEqual(EMPTY);
});

it("keeps the draft for its own user when the session ends, and shows it to nobody else", async () => {
  const storage = stubStorage();
  const namespace = "setup-scope-session-end";
  const snapshot = demoSnapshot();
  const aircraft = snapshot.aircraft[0].uuid;
  const ofA = setupDraftKey(namespace, snapshot.user.id, aircraft);
  const workspace = await signedIn(namespace, snapshot);
  editSetupDraft(ofA, { inspectionCsv: "A's annual" });

  await workspace.getState().receive(null);

  expect(Object.keys(storage)).toEqual([ofA]);
  const ofB = setupDraftKey(namespace, OTHER_USER, aircraft);
  openSetupSession(ofB);
  expect(setupSession(ofB).draft).toEqual(EMPTY);
  openSetupSession(ofA);
  expect(setupSession(ofA).draft.inspectionCsv).toBe("A's annual");
});

it("keeps the demo administrator's draft from the previewed owner account", async () => {
  stubStorage();
  vi.stubGlobal("navigator", { onLine: true });
  const { useWorkspace, previewDemoOwner } = await import("./store");
  const namespace = "setup-scope-demo";
  await useWorkspace.getState().initialize(namespace, true);
  const admin = useWorkspace.getState().snapshot!;
  const aircraft = admin.aircraft[0].uuid;
  editSetupDraft(setupDraftKey(namespace, admin.user.id, aircraft), {
    inspectionCsv: "admin's annual",
  });

  await previewDemoOwner(true);

  const owner = useWorkspace.getState().snapshot!.user.id;
  expect(owner).not.toBe(admin.user.id);
  const ofOwner = setupDraftKey(namespace, owner, aircraft);
  openSetupSession(ofOwner);
  expect(setupSession(ofOwner).draft).toEqual(EMPTY);
});

it("opens the workspace when storage refuses to delete an unscoped draft", async () => {
  const namespace = "setup-scope-blocked-removal";
  const unscoped = `mr-setup:${namespace}:aircraft-1`;
  const storage = stubStorage({ [unscoped]: JSON.stringify(EMPTY) });
  Object.defineProperty(storage, "removeItem", {
    value: () => {
      throw new DOMException("Storage is blocked.", "SecurityError");
    },
  });
  vi.stubGlobal("navigator", { onLine: true });
  const { useWorkspace } = await import("./store");

  await useWorkspace.getState().initialize(namespace, false);

  expect(useWorkspace.getState()).toMatchObject({ ready: true, notice: "" });
  expect(Object.keys(storage)).toEqual([unscoped]);
});

it.each([
  ["a live install", false],
  ["the demo", true],
])(
  "discards drafts saved before they were scoped, once, with a notice, in %s",
  async (_install, demo) => {
    const namespace = `setup-scope-legacy-${demo}`;
    const scoped = setupDraftKey(namespace, "user-a", "aircraft-1");
    const scopedDraft = JSON.stringify({ ...EMPTY, inspectionCsv: "A's" });
    const storage = stubStorage({
      [`mr-setup:${namespace}:aircraft-1`]: JSON.stringify({
        ...EMPTY,
        inspectionCsv: "nobody's",
      }),
      [`mr-setup:${namespace}:new`]: JSON.stringify(EMPTY),
      [scoped]: scopedDraft,
      "mr-setup:another-install:aircraft-1": JSON.stringify(EMPTY),
      [`mr-guided:${namespace}:user-a:program`]: "{}",
    });
    vi.stubGlobal("navigator", { onLine: true });
    const { useWorkspace } = await import("./store");

    await useWorkspace.getState().initialize(namespace, demo);

    expect(useWorkspace.getState().notice).toBe(UNSCOPED_SETUP_DRAFT_NOTICE);
    expect(Object.keys(storage).sort()).toEqual([
      `mr-guided:${namespace}:user-a:program`,
      "mr-setup:another-install:aircraft-1",
      scoped,
    ]);
    const ofB = setupDraftKey(namespace, OTHER_USER, "aircraft-1");
    expect(setupSession(ofB).draft).toEqual(EMPTY);
    await useWorkspace.getState().initialize(namespace, demo);
    expect(useWorkspace.getState().notice).toBe("");
    expect(storage[scoped]).toBe(scopedDraft);
  },
);
