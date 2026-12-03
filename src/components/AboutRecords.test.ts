/**
 * Responsibility: Pins the About these records page: its title and lead line
 *   for every view, owner and board included.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/AboutRecords.tsx, react-dom/server,
 *   src/data (demo, demoHistory).
 *
 * The store is mocked with each role's scoped demo view, so a section that
 * later reads the workspace is rendered as an owner and a board member see it.
 */
// @vitest-environment node
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { demoSnapshot, withDemoRole, type DemoRole } from "../data/demo";
import { demoWorkspaceView } from "../data/demoHistory";
import { isBoardView } from "../domain/boardView";
import { isOwnerView } from "../domain/ownerView";
import type { Snapshot } from "../domain/model";
import { AboutRecords } from "./AboutRecords";

const workspace = { snapshot: null as Snapshot | null, online: true };
vi.mock("../data/store", () => ({
  useWorkspace: Object.assign(
    (select?: (w: typeof workspace) => unknown) =>
      select ? select(workspace) : workspace,
    { getState: () => workspace },
  ),
}));

const viewAs = (role: DemoRole) =>
  demoWorkspaceView(withDemoRole(demoSnapshot(), role));

const render = (s: Snapshot) => {
  workspace.snapshot = s;
  return renderToStaticMarkup(createElement(AboutRecords));
};

describe("AboutRecords", () => {
  it("titles the page About these records and renders for owner and board snapshots", () => {
    const owner = viewAs("owner");
    const board = viewAs("board");
    expect(isOwnerView(owner)).toBe(true);
    expect(isBoardView(board)).toBe(true);
    for (const s of [viewAs("admin"), owner, board]) {
      const html = render(s);
      expect(html).toContain("<h1>About these records</h1>");
      expect(html).toContain(
        "How this install keeps its maintenance records, for everyone who reads them.",
      );
    }
  });
});
