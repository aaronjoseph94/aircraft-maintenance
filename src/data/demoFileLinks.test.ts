/**
 * Responsibility: Pins the demo's file links: the copy it keeps for each file
 *   the demo user's own view lists, and none for others, a member whose only
 *   group is a retired board group (ADR-0026) included.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/data/demoFileLinks.ts, src/data/demo.ts,
 *   src/domain (programs, fileLinks),
 *   tests/fixtures/retiredBoardGroups.ts.
 */
import { expect, it } from "vitest";
import { demoFileLinks } from "./demoFileLinks";
import { demoSnapshot, withDemoRole } from "./demo";
import { scopedSnapshot } from "../domain/programs";
import { FILE_LINK_TTL_MS } from "../domain/fileLinks";
import { retiredBoardGroup } from "../../tests/fixtures/retiredBoardGroups";
import type { Snapshot } from "../domain/model";

const NOW = 1_000_000;

function withFiles(): Snapshot {
  const s = demoSnapshot();
  const a = s.aircraft[0].uuid;
  const file = (uuid: string, category: "form-337" | "logbook-page") => ({
    uuid,
    aircraftUuid: a,
    category,
    name: `${uuid}.pdf`,
    type: "application/pdf",
    size: 3,
    uploadedAt: 1,
    url: `data:application/pdf;base64,${btoa(uuid)}`,
  });
  return {
    ...s,
    aircraft: s.aircraft.map((x, i) =>
      i === 0 ? { ...x, photoUrl: "data:image/png;base64,cGhvdG8=" } : x,
    ),
    aircraftFiles: [
      file("copy", "form-337"),
      {
        ...file("line", "logbook-page"),
        linkedKind: "flight",
        linkedUuid: "f",
      },
    ],
  };
}

it("hands the demo user the stored copy of each file their view lists", () => {
  const s = scopedSnapshot(withFiles());
  const a = s.aircraft[0].uuid;
  expect(
    demoFileLinks(
      s,
      [
        { kind: "aircraftFile", id: "copy" },
        { kind: "aircraftPhoto", id: a },
        { kind: "aircraftPhoto", id: s.aircraft[1].uuid },
        { kind: "workOrderFile", id: "missing" },
      ],
      NOW,
    ),
  ).toEqual([
    {
      url: `data:application/pdf;base64,${btoa("copy")}`,
      expiresAt: NOW + FILE_LINK_TTL_MS,
    },
    {
      url: "data:image/png;base64,cGhvdG8=",
      expiresAt: NOW + FILE_LINK_TTL_MS,
    },
    null,
    null,
  ]);
});

it("keeps the owner preview to its portal's files", () => {
  const owner = scopedSnapshot(withDemoRole(withFiles(), "owner"));
  const opened = demoFileLinks(
    owner,
    [
      { kind: "aircraftFile", id: "copy" },
      { kind: "aircraftFile", id: "line" },
    ],
    NOW,
  ).map((link) => link !== null);
  // The demo owner owns demo-206: its current Form 337 copy only.
  expect(owner.aircraft.map((a) => a.uuid)).toEqual(["demo-206"]);
  expect(opened).toEqual([true, false]);
});

it("lists no file for a member whose only group is a retired board group", () => {
  const s = withFiles();
  const retired = retiredBoardGroup(
    "B1",
    s.activeProgramUuid!,
    s.aircraft[0].uuid,
  );
  const view = scopedSnapshot({
    ...s,
    groups: [...s.groups, retired],
    user: { ...s.user, isAdmin: false, groupIds: [retired.id] },
  });
  expect(
    demoFileLinks(view, [{ kind: "aircraftFile", id: "copy" }], NOW),
  ).toEqual([null]);
});

it("hands over the demo's purchase-order files and license copies, but not manuals", () => {
  const s: Snapshot = {
    ...scopedSnapshot(withFiles()),
    purchaseOrderFiles: [
      {
        uuid: "invoice",
        poUuid: "po",
        name: "invoice.pdf",
        type: "application/pdf",
        size: 3,
        uploadedAt: 1,
        url: "data:application/pdf;base64,aW52",
      },
    ],
    certificationFiles: [
      {
        id: "license",
        userId: "demo-admin",
        kind: "mechanic",
        name: "license.pdf",
        type: "application/pdf",
        size: 3,
        uploadedAt: 1,
        url: "data:application/pdf;base64,bGlj",
      },
    ],
  };
  expect(
    demoFileLinks(
      s,
      [
        { kind: "poFile", id: "invoice" },
        { kind: "certificationFile", id: "license" },
        { kind: "manual", id: "any" },
      ],
      NOW,
    ).map((link) => link?.url ?? null),
  ).toEqual([
    "data:application/pdf;base64,aW52",
    "data:application/pdf;base64,bGlj",
    null,
  ]);
});
