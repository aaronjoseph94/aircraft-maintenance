/**
 * Responsibility: Pins why the "Alerts on this device" block says a device
 *   cannot have alerts: an iPhone tab, and a deployment without push keys.
 * Layer: Test. Vitest suite with server rendering; never shipped in the build.
 * Dependencies: src/components/DeviceAlerts.tsx, react-dom/server.
 *
 * Server rendering runs no effects, so a react mock hands the block the
 * deployment's key the effect would have loaded.
 */
// @vitest-environment node
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import { DeviceAlertsBlock } from "./DeviceAlerts";

const device = vi.hoisted(() => ({ homeScreen: false, key: "" }));
vi.mock("react", async (importOriginal) => {
  const react = await importOriginal<typeof import("react")>();
  return {
    ...react,
    // The deployment's key is the block's only state that starts undefined
    // (still loading); every other state has a default, so call order is moot.
    useState: (initial: unknown) =>
      react.useState(initial === undefined ? device.key : initial),
  };
});
vi.mock("../data/store", () => ({
  useWorkspace: () => ({
    backend: {},
    online: true,
    connected: true,
    demo: false,
  }),
}));
vi.mock("../data/pushDevice", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../data/pushDevice")>()),
  needsHomeScreenInstall: () => device.homeScreen,
  pushSupported: () => true,
}));

beforeEach(() => {
  device.homeScreen = false;
  device.key = "";
});

it("asks an iPhone tab to add the app to the Home Screen", () => {
  device.homeScreen = true;
  expect(renderToStaticMarkup(h(DeviceAlertsBlock))).toContain(
    "On iPhone and iPad, add the app to the Home Screen first (iOS 16.4 or later); Safari alone cannot receive alerts.",
  );
});

it("sends an administrator to whoever deploys the app when push has no keys", () => {
  expect(renderToStaticMarkup(h(DeviceAlertsBlock))).toContain(
    "Alerts on devices are not turned on for this deployment. A system administrator can ask whoever deploys the app to set them up.",
  );
});
