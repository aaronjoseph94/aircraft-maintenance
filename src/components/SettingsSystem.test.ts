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
import { alertEmailStatus, DeploymentStatus } from "./SettingsSystem";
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

const render = (
  features: DeploymentFeatures,
  email: Pick<
    Parameters<typeof DeploymentStatus>[0],
    "emailSource" | "keyUnreadable"
  > = {},
) =>
  renderToStaticMarkup(createElement(DeploymentStatus, { features, ...email }));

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

describe("alert email in Deployment status", () => {
  it("words alert email as On, On (deployment settings; move them here) or Not set up", () => {
    expect(alertEmailStatus("app")).toEqual({ text: "On", tone: "good" });
    expect(alertEmailStatus("environment")).toEqual({
      text: "On (deployment settings; move them here)",
      tone: "warn",
    });
    expect(alertEmailStatus("none")).toEqual({
      text: "Not set up",
      tone: "warn",
    });
    expect(alertEmailStatus(undefined)).toEqual({
      text: "Unknown",
      tone: "neutral",
    });
  });

  it("warns when the saved key cannot be read", () => {
    expect(alertEmailStatus("app", true)).toEqual({
      text: "Key cannot be read",
      tone: "danger",
    });
  });

  it("points alert email to Email sending and the rest to the vendor", () => {
    expect(render({ errorReporting: false })).toContain(
      "Alert email is set under Email sending below. Alerts on devices and error reporting are set when your install is deployed; ask your vendor.",
    );
  });

  it("shows where alert email comes from, not the deployment's variables", () => {
    const features = { errorReporting: false, email: true };
    expect(render(features)).toMatch(
      /Alert email \(Resend\)<\/span>.*?>Unknown</,
    );
    expect(render(features, { emailSource: "none" })).toMatch(
      /Alert email \(Resend\)<\/span>.*?>Not set up</,
    );
    expect(
      render(features, { emailSource: "app", keyUnreadable: true }),
    ).toMatch(/Alert email \(Resend\)<\/span>.*?>Key cannot be read</);
  });
});
