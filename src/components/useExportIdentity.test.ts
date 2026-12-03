/**
 * Responsibility: Pins who the browser's exports name: the organization on
 *   the device's profile, else the install's own name.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/useExportIdentity.ts, react-dom/server,
 *   src/domain/organization.ts (mocks the workspace store and the install's
 *   name).
 */
// @vitest-environment node
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { organizationLine } from "../domain/organization";
import { useExportIdentity } from "./useExportIdentity";

const workspace = vi.hoisted(() => ({ snapshot: null as unknown }));
vi.mock("../data/store", () => ({
  useWorkspace: (select: (state: typeof workspace) => unknown) =>
    select(workspace),
}));
vi.mock("./installBranding", () => ({
  useInstallAppName: () => "Fleet Records",
}));

function NamedLine() {
  return organizationLine(useExportIdentity());
}

describe("useExportIdentity", () => {
  it("names the organization on the profile, with its certificate number", () => {
    workspace.snapshot = {
      installProfile: {
        organization: { name: "Skyline", certificateNumber: "SKY123" },
      },
    };
    expect(renderToStaticMarkup(createElement(NamedLine))).toBe(
      "Skyline, certificate number SKY123",
    );
  });

  it("names the install before sign-in or before the profile arrives", () => {
    workspace.snapshot = null;
    expect(renderToStaticMarkup(createElement(NamedLine))).toBe(
      "Fleet Records",
    );
    workspace.snapshot = { installProfile: {} };
    expect(renderToStaticMarkup(createElement(NamedLine))).toBe(
      "Fleet Records",
    );
  });
});
