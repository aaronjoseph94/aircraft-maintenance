/**
 * Responsibility: Pins live branding: the product name until an install's
 *   branding is applied, the new name for subscribers and the page title,
 *   versioned icon links.
 * Layer: Test. Vitest suite over a fake page; never shipped in the build.
 * Dependencies: src/components/installBranding.ts,
 *   src/domain/productIdentity.ts, vitest (mocks react's store and effect
 *   hooks).
 */
// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PRODUCT_NAME } from "../domain/productIdentity";

interface ExternalStore {
  subscribe: (listener: () => void) => () => void;
  read: () => string;
}
// Kept as React receives them, so a test can subscribe and read as a
// rendered component would, without a DOM renderer.
const hook = vi.hoisted(() => ({
  store: undefined as ExternalStore | undefined,
  deps: undefined as readonly unknown[] | undefined,
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  // Each call of a hook in a test is a render of one component with one
  // effect: it runs at once, and again only when a dependency changed.
  useEffect: (effect: () => unknown, deps?: readonly unknown[]) => {
    const previous = hook.deps;
    hook.deps = deps;
    const changed =
      deps === undefined ||
      previous === undefined ||
      deps.some((dep, index) => !Object.is(dep, previous[index]));
    if (changed) void effect();
  },
  useSyncExternalStore: (
    subscribe: ExternalStore["subscribe"],
    read: ExternalStore["read"],
  ) => {
    hook.store = { subscribe, read };
    return read();
  },
}));

// Each test starts from a fresh module, as a page load does.
beforeEach(() => {
  vi.resetModules();
  hook.deps = undefined;
  vi.stubGlobal("document", { title: "" });
});
afterEach(() => vi.unstubAllGlobals());

describe("the install's name", () => {
  it("is the product's until the install's branding is applied", async () => {
    const { useInstallTitle } = await import("./installBranding");
    useInstallTitle();

    expect(hook.store!.read()).toBe(PRODUCT_NAME);
  });

  it("tells subscribers the install's new name until they unsubscribe", async () => {
    const { applyInstallBranding, useInstallTitle } =
      await import("./installBranding");
    useInstallTitle();
    const listener = vi.fn();
    const unsubscribe = hook.store!.subscribe(listener);

    applyInstallBranding(
      { appName: "Hangar Test Records", iconsVersion: "default" },
      pageWith([]),
    );
    expect(listener).toHaveBeenCalledTimes(1);
    expect(hook.store!.read()).toBe("Hangar Test Records");

    unsubscribe();
    applyInstallBranding(
      { appName: "Ramp Records", iconsVersion: "default" },
      pageWith([]),
    );
    expect(listener).toHaveBeenCalledTimes(1);
  });
});

describe("useInstallTitle", () => {
  it("titles a screen with the install's name, after the page's own title when it has one", async () => {
    const { applyInstallBranding, useInstallTitle } =
      await import("./installBranding");
    useInstallTitle();
    expect(document.title).toBe(PRODUCT_NAME);

    applyInstallBranding(
      { appName: "Hangar Test Records", iconsVersion: "default" },
      pageWith([]),
    );
    useInstallTitle();
    expect(document.title).toBe("Hangar Test Records");
    useInstallTitle("Overview");
    expect(document.title).toBe("Overview · Hangar Test Records");
  });

  // Applying branding never titles the page itself: a new icons version
  // alone would leave a workspace page titled with the bare name.
  it("keeps a page's title when only the icons version changes", async () => {
    const { applyInstallBranding, useInstallTitle } =
      await import("./installBranding");
    useInstallTitle("Overview");

    applyInstallBranding(
      { appName: PRODUCT_NAME, iconsVersion: "a1b2c3" },
      pageWith([]),
    );
    expect(document.title).toBe(`Overview · ${PRODUCT_NAME}`);
  });
});

describe("applyInstallBranding", () => {
  it("versions every icon link, replacing an earlier version, and no other link", async () => {
    const { applyInstallBranding } = await import("./installBranding");
    const links = [
      linkTo("icon", "/icon.svg"),
      linkTo("shortcut icon", "/favicon.png?v=default"),
      linkTo("apple-touch-icon", "/apple-touch-icon.png"),
      linkTo("manifest", "/manifest.webmanifest"),
      linkTo("stylesheet", "/assets/index.css"),
      linkTo("icon"),
    ];

    applyInstallBranding(
      { appName: PRODUCT_NAME, iconsVersion: "a1b2c3" },
      pageWith(links),
    );

    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "/icon.svg?v=a1b2c3",
      "/favicon.png?v=a1b2c3",
      "/apple-touch-icon.png?v=a1b2c3",
      "/manifest.webmanifest",
      "/assets/index.css",
      null,
    ]);
  });
});

type FakeLink = ReturnType<typeof linkTo>;

function linkTo(rel: string, href?: string) {
  const attributes = new Map<string, string>();
  if (href !== undefined) attributes.set("href", href);
  return {
    relList: { contains: (token: string) => rel.split(" ").includes(token) },
    getAttribute: (name: string) => attributes.get(name) ?? null,
    setAttribute: (name: string, value: string) =>
      void attributes.set(name, value),
  };
}

// The module reads only the page's <link> elements.
function pageWith(links: FakeLink[]): Document {
  const page = {
    querySelectorAll: (selector: string) => (selector === "link" ? links : []),
  };
  return page as unknown as Document;
}
