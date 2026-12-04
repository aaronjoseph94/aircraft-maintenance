/**
 * Responsibility: Pins where the page reads the install's logo and default
 *   aircraft photo: the Worker's path at the current version live, the data
 *   URL in the demo, and nothing when none is set.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/brandingImages.ts (with the store and the
 *   install branding mocked).
 */
// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { useBrandingImageSrc } from "./brandingImages";

const LOGO = "0123456789abcdef";
const PHOTO = "00112233445566ff";
const state = vi.hoisted(() => ({
  workspace: {} as Record<string, unknown>,
  logo: undefined as string | undefined,
}));
vi.mock("../data/store", () => ({
  useWorkspace: (select: (s: unknown) => unknown) => select(state.workspace),
}));
vi.mock("./installBranding", () => ({
  useInstallLogoVersion: () => state.logo,
}));

beforeEach(() => {
  state.logo = LOGO;
  state.workspace = {
    demo: false,
    snapshot: {
      installProfile: {
        branding: { accent: "cobalt", logo: LOGO, aircraftPhoto: PHOTO },
      },
    },
  };
});

it("names the Worker's path at the current version, live", () => {
  expect(useBrandingImageSrc("logo")).toBe(`/brand/logo?v=${LOGO}`);
  expect(useBrandingImageSrc("aircraftPhoto")).toBe(
    `/brand/aircraft?v=${PHOTO}`,
  );
});

it("gives nothing when no image is set", () => {
  state.logo = undefined;
  state.workspace.snapshot = {
    installProfile: { branding: { accent: "navy" } },
  };
  expect(useBrandingImageSrc("logo")).toBeUndefined();
  expect(useBrandingImageSrc("aircraftPhoto")).toBeUndefined();
});

it("gives the demo's data URL for the current version, never the Worker's path", () => {
  const url = "data:image/png;base64,iVBORw0KGgo=";
  state.workspace = {
    demo: true,
    snapshot: {
      installProfile: { branding: { accent: "cobalt", logo: LOGO } },
      brandingFiles: [
        { kind: "logo", assetVersion: "ffffffffffffffff", url: "data:old" },
        { kind: "logo", assetVersion: LOGO, url },
      ],
    },
  };
  expect(useBrandingImageSrc("logo")).toBe(url);
  expect(useBrandingImageSrc("aircraftPhoto")).toBeUndefined();
  state.logo = "aaaaaaaaaaaaaaaa";
  expect(useBrandingImageSrc("logo")).toBeUndefined();
});
