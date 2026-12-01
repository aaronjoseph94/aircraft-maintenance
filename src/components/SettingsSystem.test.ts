/**
 * Responsibility: Pins what Settings → System → Deployment status says the
 *   install turns on, in the demo too, where error reporting follows the
 *   install config. tests/e2e/settings.spec.ts covers the demo without a DSN.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: react, react-dom/server, vitest, src/data/store.ts (mocked),
 *   src/components/SettingsSystem.tsx, ./useDeploymentFeatures (types).
 */
// @vitest-environment node
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DeploymentStatus } from "./SettingsSystem";
import type { DeploymentFeatures } from "./useDeploymentFeatures";

const workspace = { demo: false };
vi.mock("../data/store", () => {
  const useWorkspace = (pick: (state: typeof workspace) => unknown) =>
    pick(workspace);
  useWorkspace.getState = () => workspace;
  return { useWorkspace };
});
beforeEach(() => {
  workspace.demo = false;
});

const render = (features: DeploymentFeatures) =>
  renderToStaticMarkup(createElement(DeploymentStatus, { features }));

describe("DeploymentStatus in the demo", () => {
  beforeEach(() => {
    workspace.demo = true;
  });

  it("says it sends nothing when the install config names no DSN", () => {
    expect(render({ errorReporting: false })).toContain(
      "The demo sends no email or device alerts and reports no errors.",
    );
  });

  // Staging and the vendor's demo install carry the vendor's DSN.
  it("says it reports errors when the install config names a DSN", () => {
    const markup = render({ errorReporting: true });

    expect(markup).toContain(
      "The demo sends no email or device alerts. It reports browser errors, with personal data and record text removed.",
    );
    expect(markup).not.toContain("reports no errors");
  });
});

describe("DeploymentStatus outside the demo", () => {
  it("lists browser error reporting as on or not set up", () => {
    expect(render({ errorReporting: true })).toMatch(
      /Browser error reporting \(Sentry\)<\/span>.*?>On</,
    );
    expect(render({ errorReporting: false })).toMatch(
      /Browser error reporting \(Sentry\)<\/span>.*?>Not set up</,
    );
  });
});
