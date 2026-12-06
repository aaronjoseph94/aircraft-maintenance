/**
 * Responsibility: Pins live branding: the product name and no known
 *   environment until an install's branding is applied, the new name and
 *   environment for subscribers, the page title, versioned icon links, and
 *   the accent: the profile's over the config's, an unknown id painted as
 *   the default, and the painted accent kept for the next load; and the
 *   logo's version, the profile's over the config's.
 * Layer: Test. Vitest suite over a fake page; never shipped in the build.
 * Dependencies: src/components/installBranding.ts,
 *   src/domain/productIdentity.ts, src/domain/installProfile.ts (type),
 *   vitest (mocks react's store and effect hooks).
 */
// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CachedProfile } from "../domain/installProfile";
import { PRODUCT_NAME } from "../domain/productIdentity";

const BRANDING = {
  appName: PRODUCT_NAME,
  iconsVersion: "default",
  environment: "production",
  accent: "cobalt",
} as const;
const SKYLINE: CachedProfile = {
  organization: { name: "Skyline Aviation", website: "" },
  branding: { accent: "plum" },
};

interface ExternalStore {
  subscribe: (listener: () => void) => () => void;
  read: () => unknown;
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
  const stored = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
  });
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
      { ...BRANDING, appName: "Hangar Test Records" },
      pageWith([]),
    );
    expect(listener).toHaveBeenCalledTimes(1);
    expect(hook.store!.read()).toBe("Hangar Test Records");

    unsubscribe();
    applyInstallBranding(
      { ...BRANDING, appName: "Ramp Records" },
      pageWith([]),
    );
    expect(listener).toHaveBeenCalledTimes(1);
  });
});

describe("the install's name, as shown", () => {
  // A name stored before hidden characters were refused still reads; the
  // shell shows it without them, so it never reads differently from its
  // letters, and an emptied name shows the product's.
  it("drops hidden characters from the config's and the profile's name", async () => {
    const { applyInstallBranding, applyProfileBranding, useInstallAppName } =
      await import("./installBranding");
    const page = pageWith([]);
    applyInstallBranding(
      { ...BRANDING, appName: "Acme \u202Eriaper\u202C Air" },
      page,
    );
    expect(useInstallAppName()).toBe("Acme riaper Air");
    applyProfileBranding(
      { organization: { name: "\u2067Skyline\u2069", website: "" } },
      page,
    );
    expect(useInstallAppName()).toBe("Skyline");
    applyProfileBranding(undefined, page);
    applyInstallBranding({ ...BRANDING, appName: "\u202E" }, page);
    expect(useInstallAppName()).toBe(PRODUCT_NAME);
  });

  // Each renders blank or not at all, so the name would show as nothing.
  it.each([
    ["Hangul fillers", "\u3164\u3164"],
    ["tag characters", "\u{E0041}\u{E0042}"],
    ["a soft hyphen and invisible operators", "\u00AD\u2061\u2064"],
    ["the blank Braille pattern", "\u2800\u2800"],
    [
      "a grapheme joiner, a vowel separator and a lone mark",
      "\u034F\u180E\u0301",
    ],
  ])("shows the product's name for a name of %s only", async (_kind, name) => {
    const { applyInstallBranding, useInstallAppName } =
      await import("./installBranding");
    applyInstallBranding({ ...BRANDING, appName: name }, pageWith([]));
    expect(useInstallAppName()).toBe(PRODUCT_NAME);
  });
});

describe("the install's environment", () => {
  it("is not known until the install's branding is applied, then tells subscribers", async () => {
    const { applyInstallBranding, useInstallEnvironment } =
      await import("./installBranding");
    expect(useInstallEnvironment()).toBeUndefined();
    const listener = vi.fn();
    hook.store!.subscribe(listener);

    applyInstallBranding({ ...BRANDING, environment: "staging" }, pageWith([]));
    expect(listener).toHaveBeenCalledTimes(1);
    expect(useInstallEnvironment()).toBe("staging");
  });
});

describe("useInstallTitle", () => {
  it("titles a screen with the install's name, after the page's own title when it has one", async () => {
    const { applyInstallBranding, useInstallTitle } =
      await import("./installBranding");
    useInstallTitle();
    expect(document.title).toBe(PRODUCT_NAME);

    applyInstallBranding(
      { ...BRANDING, appName: "Hangar Test Records" },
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

    applyInstallBranding({ ...BRANDING, iconsVersion: "a1b2c3" }, pageWith([]));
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
      { ...BRANDING, iconsVersion: "a1b2c3" },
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

describe("the accent", () => {
  it("paints the config's accent, and the default for an id this release lacks", async () => {
    const { applyInstallBranding } = await import("./installBranding");
    const page = pageWith([]);

    applyInstallBranding({ ...BRANDING, accent: "navy" }, page);
    expect(accentOf(page)).toBe("navy");
    applyInstallBranding({ ...BRANDING, accent: "teal" }, page);
    expect(accentOf(page)).toBe("cobalt");
  });

  it("the profile's accent and name win over the config's, and give way when the profile goes", async () => {
    const { applyInstallBranding, applyProfileBranding, useInstallAppName } =
      await import("./installBranding");
    const page = pageWith([]);
    applyInstallBranding(
      { ...BRANDING, appName: "Hangar Records", accent: "navy" },
      page,
    );

    applyProfileBranding(SKYLINE, page);
    expect([useInstallAppName(), accentOf(page)]).toEqual([
      "Skyline Aviation",
      "plum",
    ]);
    applyInstallBranding({ ...BRANDING, accent: "slate" }, page);
    expect(accentOf(page)).toBe("plum");

    applyProfileBranding(undefined, page);
    expect([useInstallAppName(), accentOf(page)]).toEqual([
      PRODUCT_NAME,
      "slate",
    ]);
  });

  it("keeps the config's name and accent for a profile without them", async () => {
    const { applyInstallBranding, applyProfileBranding, useInstallAppName } =
      await import("./installBranding");
    const page = pageWith([]);
    applyInstallBranding(
      { ...BRANDING, appName: "Hangar Records", accent: "navy" },
      page,
    );

    applyProfileBranding({ organization: null }, page);
    expect([useInstallAppName(), accentOf(page)]).toEqual([
      "Hangar Records",
      "navy",
    ]);
  });

  it("tells name subscribers when the profile's name arrives", async () => {
    const { applyProfileBranding, useInstallAppName } =
      await import("./installBranding");
    useInstallAppName();
    const listener = vi.fn();
    hook.store!.subscribe(listener);

    applyProfileBranding(SKYLINE, pageWith([]));
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("remembers the painted accent for the next load's first paint", async () => {
    const { applyInstallBranding, applyProfileBranding } =
      await import("./installBranding");
    applyInstallBranding(BRANDING, pageWith([]));
    expect(localStorage.getItem("mr-accent")).toBe("cobalt");
    applyProfileBranding(SKYLINE, pageWith([]));
    expect(localStorage.getItem("mr-accent")).toBe("plum");
  });

  it("keeps the remembered accent over the config's until the profile is known", async () => {
    localStorage.setItem("mr-accent", "plum");
    const { applyInstallBranding, applyProfileBranding } =
      await import("./installBranding");
    const page = pageWith([]);

    applyInstallBranding(BRANDING, page);
    expect([accentOf(page), localStorage.getItem("mr-accent")]).toEqual([
      "plum",
      "plum",
    ]);
    applyProfileBranding(undefined, page);
    expect([accentOf(page), localStorage.getItem("mr-accent")]).toEqual([
      "cobalt",
      "cobalt",
    ]);
  });

  it("paints the config's accent over a remembered id this release lacks", async () => {
    localStorage.setItem("mr-accent", "teal");
    const { applyInstallBranding } = await import("./installBranding");
    const page = pageWith([]);

    applyInstallBranding({ ...BRANDING, accent: "navy" }, page);
    expect(accentOf(page)).toBe("navy");
  });

  it("colours the browser bar with the band of the accent it paints", async () => {
    const { applyInstallBranding, applyProfileBranding } =
      await import("./installBranding");
    const { page, browserBar } = pageWithBrowserBar({
      navy: "#1e3a8a",
      plum: "#a21caf",
    });

    applyInstallBranding({ ...BRANDING, accent: "navy" }, page);
    expect(browserBar()).toBe("#1e3a8a");
    applyProfileBranding(SKYLINE, page);
    expect(browserBar()).toBe("#a21caf");
  });

  it("still paints when storage is blocked", async () => {
    const { applyInstallBranding } = await import("./installBranding");
    localStorage.setItem = () => {
      throw new DOMException("Access is denied", "SecurityError");
    };
    const page = pageWith([]);

    applyInstallBranding({ ...BRANDING, accent: "violet" }, page);
    expect(accentOf(page)).toBe("violet");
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

// The module reads only the page's <link> elements and sets <html>'s
// accent.
function pageWith(links: FakeLink[]): Document {
  const attributes = new Map<string, string>();
  const page = {
    querySelectorAll: (selector: string) => (selector === "link" ? links : []),
    documentElement: {
      getAttribute: (name: string) => attributes.get(name) ?? null,
      setAttribute: (name: string, value: string) =>
        void attributes.set(name, value),
    },
  };
  return page as unknown as Document;
}

// A rendered page whose --browser-bar is the band of the accent on <html>,
// with one theme-color meta.
function pageWithBrowserBar(bands: Readonly<Record<string, string>>) {
  const accent = { current: "" };
  let content = "";
  const meta = {
    setAttribute: (_: string, value: string) => void (content = value),
  };
  const page = {
    querySelectorAll: (selector: string) =>
      selector === 'meta[name="theme-color"]' ? [meta] : [],
    documentElement: {
      setAttribute: (_: string, value: string) => void (accent.current = value),
    },
    defaultView: {
      getComputedStyle: () => ({
        getPropertyValue: () => bands[accent.current] ?? "",
      }),
    },
  } as unknown as Document;
  return { page, browserBar: () => content };
}

function accentOf(page: Document): string | null {
  return page.documentElement.getAttribute("data-accent");
}

describe("the logo's version", () => {
  const LOGO = "0123456789abcdef";
  const NEWER = "fedcba9876543210";

  it("is the config's until the profile is known, then the profile's, and the config's again once it goes", async () => {
    const {
      applyInstallBranding,
      applyProfileBranding,
      useInstallLogoVersion,
    } = await import("./installBranding");
    const page = pageWith([]);
    expect(useInstallLogoVersion()).toBeUndefined();
    applyInstallBranding({ ...BRANDING, logoVersion: LOGO }, page);
    expect(useInstallLogoVersion()).toBe(LOGO);

    applyProfileBranding({ branding: { accent: "plum", logo: NEWER } }, page);
    expect(useInstallLogoVersion()).toBe(NEWER);
    applyProfileBranding(undefined, page);
    expect(useInstallLogoVersion()).toBe(LOGO);
  });

  it("is none when the profile's branding has no logo, whatever the config says", async () => {
    const {
      applyInstallBranding,
      applyProfileBranding,
      useInstallLogoVersion,
    } = await import("./installBranding");
    const page = pageWith([]);
    applyInstallBranding({ ...BRANDING, logoVersion: LOGO }, page);

    applyProfileBranding(SKYLINE, page);
    expect(useInstallLogoVersion()).toBeUndefined();
    applyProfileBranding({ organization: null }, page);
    expect(useInstallLogoVersion()).toBe(LOGO);
  });
});
