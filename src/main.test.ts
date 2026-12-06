/**
 * Responsibility: Pins start-up and the live session's rules: the loading and
 *   set-up screens, which root an install's backend and demo settings open,
 *   the keys a backend's data lives under, following the install config
 *   while open (branding, refreshes, other windows), what a move to a new
 *   backend address removes from the device, the staging label on the
 *   screens outside the workspace, which screen a cached snapshot opens,
 *   when a sign-out clears the device, which install profiles reach the
 *   workspace, the sign-in failure message, the setup screen and its offer
 *   on sign-in before an install has an administrator, the privacy and
 *   terms pages before sign-in and their links, signing out offline,
 *   with unsynced work or when storage refuses a removal, the service
 *   worker's notices, and where error
 *   reporting and the number field guard are wired.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/main.tsx, src/data/installConfig.ts,
 *   src/data/flightSessionDrafts.ts, src/domain/installConfig.ts,
 *   src/domain/installProfile.ts, src/domain/setupCode.ts,
 *   src/components/installBranding.ts,
 *   scripts/devInstallConfig.ts, react-dom/server, convex/server.
 *
 * CI never reaches a live backend (tests/e2e/live.spec.ts skips itself), so
 * the Convex and auth hooks are mocked; tests/e2e covers the demo screens.
 * The install config loader runs for real, on in-memory storage.
 */
// @vitest-environment node
import { createElement as h, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { getFunctionName, type FunctionReference } from "convex/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flightSessionsKey } from "./data/flightSessionDrafts";
import { outboxNamespaceOf, requestAdoption } from "./data/installConfig";
import {
  INSTALL_SETTINGS_INVALID_TEXT,
  installConfigSchema,
  type InstallConfig,
} from "./domain/installConfig";
import { installProfileOf, type InstallProfile } from "./domain/installProfile";
import { PRODUCT_NAME } from "./domain/productIdentity";
import { SETUP_WAITING } from "./domain/setupCode";
import { devInstallConfig } from "../scripts/devInstallConfig";

const CONVEX_URL = "https://test.convex.cloud";
const TOKEN_KEY = `mr-auth:${CONVEX_URL}:token`;
const OTHER_BACKEND_TOKEN_KEY = "mr-auth:https://other.convex.cloud:token";
const SIGN_IN_ALERT = expect.stringMatching(
  /^This browser would not let the app remove your sign-in/,
);
const RECORDS_ALERT = expect.stringMatching(
  /^This browser would not let the app remove all of your records/,
);
const SIGNED_IN = { isLoading: false, isAuthenticated: true };
const SIGNED_OUT = { isLoading: false, isAuthenticated: false };
const SIGNED_IN_AT = Date.now();
const DEMO_TAB_KEY = "mr-demo";
const INSTALL_CONFIG_KEY = "mr-install-config";
const LIVE_CONFIG = { schemaVersion: 1, convexUrl: CONVEX_URL };
const OFFERED_LIVE_CONFIG = { ...LIVE_CONFIG, demo: "offered" };
const SLASHED_CONFIG = { schemaVersion: 1, convexUrl: `${CONVEX_URL}/` };
const NEXT_INSTALL_CONFIG_KEY = "mr-install-config-next";
const NEW_BACKEND_CONFIG = {
  schemaVersion: 1,
  convexUrl: "https://ops.example.org",
};
const NEW_NAME = "Hangar Test Records";
const RENAMED_TEXT = JSON.stringify({ ...LIVE_CONFIG, appName: NEW_NAME });
const CHANGED_ELSEWHERE = "Settings changed in another window.";
const STAGING_CONFIG = { ...LIVE_CONFIG, environment: "staging" };
const STAGING_LABEL = "Staging · test data only";
const LEFT_NAMESPACE = `live:${CONVEX_URL}`;
const SETUP_CODE = "01234-56789-ABCDE-FGHJK-MNPQR";
const FIRST_ADMIN = {
  code: SETUP_CODE,
  name: "First Administrator",
  email: "first@example.test",
  password: "Tarmac-sunrise gauge 4417",
};
const SETUP_STATUS = "setupCode:status";
const PASSWORD_INPUT = 'name="password"';
const LEGAL_PUBLISHED = "legalTexts:published";
const PRIVACY_LINK = 'href="/privacy"';
const TERMS_LINK = 'href="/terms"';
const PUBLISHED_PRIVACY = {
  version: 3,
  text: "Skyline keeps your name with each record you sign.",
  savedAt: SIGNED_IN_AT,
};
const INSTALL_NAME = "Skyline Charter Operations";
// Each signed-out screen on the Welcome card, with the setup status it needs.
const SIGNED_OUT_SCREENS = [
  ["/", "ready"],
  ["/setup", "open"],
  ["/privacy", "ready"],
  ["/terms", "ready"],
] as const;
// The router keeps its keys in history.state; replacing the address keeps them.
const ROUTER_STATE = { __TSR_key: "entry-key", __TSR_index: 3 };

const ROOT_HOOKS = vi.hoisted(() => ({
  onUncaughtError() {},
  onCaughtError() {},
}));
const live = vi.hoisted(() => ({
  roots: [] as TestRoot[],
  auth: { isLoading: false, isAuthenticated: false },
  socket: true,
  result: undefined as unknown,
  profile: undefined as unknown,
  // Answers to the queries a signed-out screen makes, by function name.
  publicAnswers: {} as Record<string, unknown>,
  claim: vi.fn(),
  onClaim: undefined as ((input: object) => Promise<unknown>) | undefined,
  onSetUp: undefined as (() => void) | undefined,
  onSignIn: undefined as ((email: string) => void) | undefined,
  effects: [] as (() => unknown)[],
  signIn: vi.fn(),
  signOut: vi.fn(),
  onSubmit: undefined as ((data: FormData) => Promise<void>) | undefined,
  onExit: undefined as (() => void) | undefined,
  onDemo: undefined as (() => void) | undefined,
  onRetry: undefined as (() => void) | undefined,
  onReload: undefined as (() => void) | undefined,
  authStorage: undefined as TokenStorage | undefined,
  clientsMade: 0,
  clientUrl: undefined as string | undefined,
  configAtClient: undefined as string | null | undefined,
  // What the device kept for a backend, as it stood when the client was made.
  atClient: undefined as AtClient | undefined,
  forget: {
    clearSnapshot: vi.fn(async (_namespace: string) => {}),
    removeAllKeptManuals: vi.fn(async (_namespace: string) => {}),
  },
  startFailure: undefined as Error | undefined,
  clientFailure: undefined as Error | undefined,
  appRootFailure: undefined as Error | undefined,
  screenAtStart: undefined as ReactElement | null | undefined,
  workspace: {} as Record<string, unknown>,
  rootOptions: undefined as unknown,
  workerOptions: undefined as unknown,
  applyUpdate: vi.fn(async () => {}),
  offerAppUpdate: vi.fn(),
  workspaceUpdates: [] as unknown[],
  guardNumberEntry: vi.fn(),
  // The window's listeners, and how many roots existed when each was added.
  listeners: new Map<string, Set<(event: unknown) => void>>(),
  added: [] as { type: string; roots: number }[],
  brandings: [] as { appName: string; roots: number }[],
  rootsAtReport: undefined as number | undefined,
  rootsAtReporting: undefined as number | undefined,
  // Each start of main.tsx gets its own; see the loader's mock.
  generation: 0,
  notice: {
    offerStartReport: vi.fn(async (_report: unknown) => {
      live.rootsAtReport = live.roots.length;
    }),
    offerInstallRestart: vi.fn(),
    withdrawInstallRestart: vi.fn(),
  },
  reporting: {
    initErrorReporting: vi.fn(async (_settings: unknown) => {
      live.rootsAtReporting = live.roots.length;
    }),
    reactErrorHandlers: () => ROOT_HOOKS,
    captureError: vi.fn(),
  },
}));

vi.mock("virtual:pwa-register", () => ({
  registerSW: (options: unknown) => {
    live.workerOptions = options;
    return live.applyUpdate;
  },
}));
vi.mock("./components/appUpdate", () => ({
  offerAppUpdate: live.offerAppUpdate,
}));
vi.mock("react-dom/client", () => ({
  createRoot: (_element: unknown, options: unknown) => {
    if (options === ROOT_HOOKS && live.appRootFailure)
      throw live.appRootFailure;
    const root: TestRoot = {
      options,
      element: null,
      unmounted: false,
      rootsAtUnmount: undefined,
      render: (element) => void (root.element = element),
      unmount: () => {
        root.unmounted = true;
        root.rootsAtUnmount = live.roots.length;
      },
    };
    live.rootOptions = options;
    live.roots.push(root);
    return root;
  },
}));
// The real loader settles every failure it knows (src/data/installConfig.ts);
// startFailure stands in for one it does not. A refresh still running when
// its start is replaced never settles, so it cannot reach a later test.
vi.mock("./data/installConfig", async (original) => {
  const loader = await original<typeof import("./data/installConfig")>();
  return {
    ...loader,
    startInstallConfig: (
      ...args: Parameters<typeof loader.startInstallConfig>
    ) => {
      live.screenAtStart = live.roots.at(-1)?.element ?? null;
      return live.startFailure
        ? Promise.reject(live.startFailure)
        : loader.startInstallConfig(...args);
    },
    refreshInstallConfig: (
      ...args: Parameters<typeof loader.refreshInstallConfig>
    ) => {
      const generation = live.generation;
      return loader
        .refreshInstallConfig(...args)
        .then((result) =>
          generation === live.generation ? result : new Promise<never>(noop),
        );
    },
  };
});
vi.mock("./components/InstallSettingsNotice", () => live.notice);
vi.mock("./components/installBranding", async (original) => {
  const branding =
    await original<typeof import("./components/installBranding")>();
  return {
    ...branding,
    applyInstallBranding: (
      ...args: Parameters<typeof branding.applyInstallBranding>
    ) => {
      live.brandings.push({
        appName: args[0].appName,
        roots: live.roots.length,
      });
      branding.applyInstallBranding(...args);
    },
  };
});
vi.mock("./data/errorReporting", () => live.reporting);
vi.mock("convex/react", () => ({
  ConvexReactClient: class {
    constructor(url: string) {
      if (live.clientFailure) throw live.clientFailure;
      live.clientsMade += 1;
      live.clientUrl = url;
      live.configAtClient = localStorage.getItem(INSTALL_CONFIG_KEY);
      live.atClient = {
        tokens: Object.keys(localStorage).filter((key) =>
          key.startsWith("mr-auth:"),
        ),
        snapshotsCleared: live.forget.clearSnapshot.mock.calls.flat(),
        manualsRemoved: live.forget.removeAllKeptManuals.mock.calls.flat(),
      };
    }
  },
  useConvexAuth: () => live.auth,
  useConvexConnectionState: () => ({ isWebSocketConnected: live.socket }),
  useQuery: (query: FunctionReference<"query">, args: unknown) => {
    if (getFunctionName(query) !== "operations:snapshot") return [];
    return args === "skip" ? undefined : live.result;
  },
  // The app reads the snapshot and the install profile through useQueries,
  // which hands a failure back instead of throwing; a disabled query is left
  // out of the request.
  // A public answer given as a function answers by the query's arguments.
  useQueries: (
    request: Record<
      string,
      { query: FunctionReference<"query">; args: Record<string, unknown> }
    >,
  ) => {
    const answers: Record<string, unknown> = {
      "operations:snapshot": live.result,
      "installProfile:get": live.profile,
      ...live.publicAnswers,
    };
    return Object.fromEntries(
      Object.entries(request).map(([key, { query, args }]) => {
        const answer = answers[getFunctionName(query)];
        return [key, typeof answer === "function" ? answer(args) : answer];
      }),
    );
  },
  useMutation: () => live.claim,
}));
vi.mock("@convex-dev/auth/react", () => ({
  ConvexAuthProvider: (props: { children: unknown; storage: TokenStorage }) => {
    live.authStorage = props.storage;
    return props.children;
  },
  useAuthActions: () => ({ signIn: live.signIn, signOut: live.signOut }),
}));
vi.mock("./data/store", () => {
  const useWorkspace = () => live.workspace;
  useWorkspace.getState = () => live.workspace;
  useWorkspace.setState = (update: unknown) =>
    void live.workspaceUpdates.push(update);
  return { useWorkspace, renewDemoAccess: vi.fn() };
});
vi.mock("./data/deviceManuals", () => ({
  hasKeptManuals: async () => false,
  removeAllKeptManuals: live.forget.removeAllKeptManuals,
}));
vi.mock("./data/local", async (original) => ({
  ...(await original<typeof import("./data/local")>()),
  clearSnapshot: live.forget.clearSnapshot,
}));
vi.mock("./data/pdfOffline", () => ({ warmPdfViewer: vi.fn() }));
vi.mock("./components/numberEntry", () => ({
  guardNumberEntry: live.guardNumberEntry,
}));
vi.mock("./data/backend", () => ({ convexBackend: () => ({}) }));
vi.mock("./App", () => ({
  App: ({ onExit }: { onExit: () => void }) => {
    live.onExit = onExit;
    return h("p", null, "Workspace open");
  },
}));
vi.mock("./components/design", async (original) => ({
  ...(await original<typeof import("./components/design")>()),
  initTheme: () => {},
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useEffect: (effect: () => unknown) => void live.effects.push(effect),
}));
// Vitest compiles JSX for development, through jsxDEV.
vi.mock("react/jsx-dev-runtime", async (original) => {
  const runtime = await original<typeof import("react/jsx-dev-runtime")>();
  const jsxDEV: typeof runtime.jsxDEV = (type, props, ...rest) => {
    const form = props as {
      submitLabel?: string;
      onSubmit?: never;
      onDemo?: never;
      onRetry?: never;
      onReload?: never;
      onClaim?: never;
      onSetUp?: never;
      onSignIn?: never;
    };
    // The form footer gets the label too, without the handler.
    if (form.submitLabel === "Sign in" && form.onSubmit)
      live.onSubmit = form.onSubmit;
    if (form.onDemo) live.onDemo = form.onDemo;
    if (form.onRetry) live.onRetry = form.onRetry;
    if (form.onReload) live.onReload = form.onReload;
    if (form.onClaim) live.onClaim = form.onClaim;
    if (form.onSetUp) live.onSetUp = form.onSetUp;
    if (form.onSignIn) live.onSignIn = form.onSignIn;
    return runtime.jsxDEV(type, props, ...rest);
  };
  return { ...runtime, jsxDEV };
});

beforeEach(async () => {
  stubBrowser();
  await importMain();
  await waitForApp();
});
afterEach(() => {
  live.generation += 1;
  live.workspaceUpdates = [];
  live.startFailure = undefined;
  live.clientFailure = undefined;
  live.appRootFailure = undefined;
  live.publicAnswers = {};
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe("starting from the install config", () => {
  it("loads in a root of its own, unmounted before the app's root with the error hooks is made", () => {
    expect(live.roots.map((root) => root.options)).toEqual([
      undefined,
      ROOT_HOOKS,
    ]);
    expect(live.roots[0].rootsAtUnmount).toBe(1);
  });

  // A start can wait seconds on a count or on the server's check of a
  // backend change.
  it("shows loading before it asks the loader for a config", () => {
    expect(renderToStaticMarkup(live.screenAtStart!)).toContain(
      "Opening your workspace…",
    );
  });

  it("registers the service worker and guards number entry while a first load waits", async () => {
    await startWith(null);
    await vi.waitFor(() =>
      expect(bootMarkup()).toContain("Opening your workspace…"),
    );
    expect(live.workerOptions).toBeDefined();
    expect(live.guardNumberEntry).toHaveBeenCalledWith(document);
    // Only the install config names the DSN reports go to.
    expect(live.reporting.initErrorReporting).not.toHaveBeenCalled();
    expect(appRoot()).toBeUndefined();
  });

  it("asks to connect, with Try again, when a first load cannot reach the server", async () => {
    await startWith(null, () => Promise.reject(new TypeError("offline")));
    const markup = await setupScreen();
    expect(markup).toContain("Time to connect.");
    expect(markup).toContain(
      "Connect to the internet to finish setting up this device.",
    );
    expect(markup).toContain("Try again");
    expect(appRoot()).toBeUndefined();
  });

  it("names an administrator, with Try again, when the install's settings are not valid", async () => {
    await startWith(null, answer(500, INSTALL_SETTINGS_INVALID_TEXT));
    const markup = await setupScreen();
    expect(markup).toContain("This install needs attention.");
    expect(markup).toContain(
      "This install is not set up correctly. Contact your administrator.",
    );
    expect(markup).toContain("Try again");
  });

  it("starts again without a reload when Try again is pressed", async () => {
    await startWith(null, () => Promise.reject(new TypeError("offline")));
    await setupScreen();
    const first = bootRoot()!;
    vi.stubGlobal("fetch", vi.fn(answer(200, JSON.stringify(LIVE_CONFIG))));
    live.onRetry!();
    expect(first.unmounted).toBe(true);
    await waitForApp();
    expect(location.reload).not.toHaveBeenCalled();
    expect(opened()).toContain("Welcome back.");
  });

  // No config names a DSN yet, so the console is the only trace.
  it("asks to connect, and logs why, when the start fails unexpectedly", async () => {
    const log = spyOnConsoleError();
    live.startFailure = new Error("The device cache could not be opened.");
    await startWith(LIVE_CONFIG);
    expect(await setupScreen()).toContain("Time to connect.");
    expect(log).toHaveBeenCalledWith(expect.any(String), live.startFailure);
    expect(live.reporting.initErrorReporting).not.toHaveBeenCalled();
  });

  it.each([
    ["the backend's client", "clientFailure"],
    ["the app's root", "appRootFailure"],
  ] as const)(
    "logs and reports a failure to make %s, and shows the failure screen",
    async (made, failure) => {
      const log = spyOnConsoleError();
      const error = new Error(`Could not make ${made}.`);
      live[failure] = error;
      await startWith(LIVE_CONFIG);
      await vi.waitFor(() =>
        expect(live.reporting.captureError).toHaveBeenCalledWith(error),
      );
      expect(log).toHaveBeenCalledWith(expect.any(String), error);
      expect(bootMarkup()).toContain("Something went wrong.");
      expect(appRoot()).toBeUndefined();
      expect(mountedRoots()).toHaveLength(1);
      // A start that never opened follows nothing: no listener, no refresh
      // that could store a copy for the other windows.
      expect(listenersLeft()).toBe(0);
      expect(fetch).not.toHaveBeenCalled();
    },
  );

  it("guards a start that Try again begins in the same way", async () => {
    const log = spyOnConsoleError();
    await startWith(null, () => Promise.reject(new TypeError("offline")));
    await setupScreen();
    vi.stubGlobal("fetch", vi.fn(answer(200, JSON.stringify(LIVE_CONFIG))));
    live.appRootFailure = new Error("Could not make the app's root.");
    live.onRetry!();
    await vi.waitFor(() =>
      expect(bootMarkup()).toContain("Something went wrong."),
    );
    expect(live.reporting.captureError).toHaveBeenCalledWith(
      live.appRootFailure,
    );
    expect(log).toHaveBeenCalledWith(expect.any(String), live.appRootFailure);
    expect(mountedRoots()).toHaveLength(1);
  });

  it("stores the config before it makes the backend's client", async () => {
    await startWith(null, answer(200, JSON.stringify(LIVE_CONFIG)));
    await waitForApp();
    expect(live.clientsMade).toBe(1);
    expect(live.configAtClient).toBe(JSON.stringify(LIVE_CONFIG));
  });
});

describe("what an install's backend and demo settings open", () => {
  it("opens the demo without sign-in on a demo-only install", async () => {
    await startWith({ schemaVersion: 1, demo: "only" });
    await waitForApp();
    const markup = opened();
    expect(markup).toContain("Workspace open");
    expect(markup).not.toContain("Welcome back.");
    expect(live.workspace.initialize).toHaveBeenCalledWith("demo", true);
  });

  it("opens the demo a tab chose when the install offers it", async () => {
    await startWith(OFFERED_LIVE_CONFIG);
    await waitForApp();
    sessionStorage.setItem(DEMO_TAB_KEY, "true");
    expect(opened()).toContain("Workspace open");
    expect(live.workspace.initialize).toHaveBeenCalledWith("demo", true);
  });

  it.each([
    ["off", false],
    ["offered", true],
  ])(
    "offers the demo beside sign-in only when the install does (%s)",
    async (demo, offered) => {
      await startWith({ ...LIVE_CONFIG, demo });
      await waitForApp();
      const markup = opened();
      expect(markup).toContain("Welcome back.");
      expect(markup.includes("Explore the local demo")).toBe(offered);
    },
  );

  it("remembers for this tab that the demo was chosen beside sign-in", async () => {
    await startWith(OFFERED_LIVE_CONFIG);
    await waitForApp();
    expect(opened()).toContain("Explore the local demo");
    live.onDemo!();
    expect(sessionStorage.getItem(DEMO_TAB_KEY)).toBe("true");
    expect(opened()).toContain("Workspace open");
  });

  it("ignores a tab's demo choice and offers no demo when the install has none", () => {
    sessionStorage.setItem(DEMO_TAB_KEY, "true");
    const markup = opened();
    expect(markup).toContain("Welcome back.");
    expect(markup).not.toContain("Explore the local demo");
  });

  it("welcomes with the demo when the install has no backend", async () => {
    await startWith({ schemaVersion: 1, demo: "offered" });
    await waitForApp();
    const markup = opened();
    expect(markup).toContain("Connect your Convex backend");
    expect(markup).toContain("Explore the local demo");
  });

  it("never starts a config with neither a backend nor the demo", async () => {
    const neither = { schemaVersion: 1, demo: "off" };
    await startWith(neither, answer(200, JSON.stringify(neither)));
    expect(await setupScreen()).toContain("This install needs attention.");
    expect(appRoot()).toBeUndefined();
    expect(live.clientsMade).toBe(0);
  });

  it.each([
    ["a stored copy that names the origin", LIVE_CONFIG, undefined],
    ["a stored copy written with a trailing slash", SLASHED_CONFIG, undefined],
    [
      "a stored copy with an upper-case host and port 443",
      { schemaVersion: 1, convexUrl: "https://Test.Convex.Cloud:443" },
      undefined,
    ],
    ["/config.json written with a trailing slash", null, SLASHED_CONFIG],
    [
      "a development build's URL with a trailing slash",
      null,
      devInstallConfig({ VITE_CONVEX_URL: `${CONVEX_URL}/` }),
    ],
  ])(
    "keys the outbox and sign-in from %s by the backend's origin",
    async (_form, stored, served) => {
      await startWith(stored, served && answer(200, JSON.stringify(served)));
      await waitForApp();
      opened();
      const namespace = `live:${CONVEX_URL}`;
      expect(live.workspace.initialize).toHaveBeenCalledWith(namespace, false);
      live.authStorage!.setItem("token", "renewed");
      expect(localStorage.getItem(TOKEN_KEY)).toBe("renewed");
      expect(live.clientUrl).toBe(CONVEX_URL);
      // The namespace the loader counts before it adopts a change.
      const parsed = installConfigSchema.parse(served ?? stored);
      expect(outboxNamespaceOf(parsed)).toBe(namespace);
    },
  );

  it("opens the backend's namespace and keeps sign-in under its own prefix", () => {
    opened();
    expect(live.workspace.initialize).toHaveBeenCalledWith(
      `live:${CONVEX_URL}`,
      false,
    );
    const storage = live.authStorage!;
    expect(storage.getItem("token")).toBe("token");
    storage.setItem("refreshToken", "refresh");
    expect(localStorage.getItem(`mr-auth:${CONVEX_URL}:refreshToken`)).toBe(
      "refresh",
    );
    storage.removeItem("token");
    expect(localStorage.getItem(TOKEN_KEY)).toBeNull();
  });

  it("makes the backend's client and sign-in storage once, before the first render", () => {
    expect(live.clientsMade).toBe(1);
    opened();
    const storage = live.authStorage;
    opened();
    expect(live.clientsMade).toBe(1);
    expect(live.authStorage).toBe(storage);
  });

  // Characterizes current behaviour: the demo never opens the backend, and
  // the client connects only on first use.
  it("still makes the backend's client when the tab opens the demo the install offers", async () => {
    await startWith(OFFERED_LIVE_CONFIG);
    await waitForApp();
    sessionStorage.setItem(DEMO_TAB_KEY, "true");
    expect(opened()).toContain("Workspace open");
    expect(live.clientsMade).toBe(1);
  });

  it("makes no client for a demo-only install", async () => {
    await startWith({ schemaVersion: 1, demo: "only" });
    await waitForApp();
    expect(live.clientsMade).toBe(0);
  });
});

describe("the connection", () => {
  // The connection can change while start-up waits for the install config,
  // before the workspace listens for online and offline events.
  it.each([
    ["the demo", { schemaVersion: 1, demo: "only" }],
    ["a backend's workspace", LIVE_CONFIG],
  ])("is read afresh when %s mounts after start-up", async (_root, config) => {
    await startWith(config);
    await waitForApp();
    for (const onLine of [false, true]) {
      vi.stubGlobal("navigator", { onLine });
      live.workspaceUpdates = [];
      opened();
      expect(live.workspaceUpdates).toContainEqual({ online: onLine });
    }
  });
});

describe("following the install config while open", () => {
  it("applies the active copy's branding, reports the start and watches, all before the app's root", async () => {
    await startWith({ ...LIVE_CONFIG, appName: "Active Hangar" }, undefined, {
      waiting: { ...NEW_BACKEND_CONFIG, appName: "Waiting Hangar" },
    });
    await waitForApp();
    expect(live.brandings).toEqual([{ appName: "Active Hangar", roots: 1 }]);
    expect(live.notice.offerStartReport).toHaveBeenCalledOnce();
    expect(reported()).toMatchObject({
      status: "ready",
      held: { config: { appName: "Active Hangar" } },
      waiting: { namespaceChange: true, reason: "not-requested" },
    });
    expect(live.rootsAtReport).toBe(1);
    expect(live.added).toEqual([
      { type: "storage", roots: 1 },
      { type: "online", roots: 1 },
      { type: "visibilitychange", roots: 1 },
    ]);
  });

  it("titles the screens before the workspace with the install's name", async () => {
    await startWith({ ...LIVE_CONFIG, appName: NEW_NAME });
    await waitForApp();
    expect(opened()).toContain("Welcome back.");
    expect(document.title).toBe(NEW_NAME);
  });

  // The notices show only in the workspace on the start's namespace, so a
  // workspace keyed any other way would hide them without a sound.
  it.each([
    ["a backend", LIVE_CONFIG, false],
    ["a backend written with a trailing slash", SLASHED_CONFIG, false],
    ["a demo-only install", { schemaVersion: 1, demo: "only" }, false],
    [
      "an install without a backend",
      { schemaVersion: 1, demo: "offered" },
      true,
    ],
  ])(
    "opens the namespace the start reported, on %s",
    async (_install, config, chooseDemo) => {
      await startWith(config);
      await waitForApp();
      if (chooseDemo) sessionStorage.setItem(DEMO_TAB_KEY, "true");
      opened();
      const namespace = outboxNamespaceOf(reported().held.config);
      expect(live.workspace.initialize).toHaveBeenCalledWith(
        namespace,
        expect.any(Boolean),
      );
    },
  );

  it("refreshes once at boot and again whenever the connection returns", async () => {
    await startWith(LIVE_CONFIG, answer(200, JSON.stringify(LIVE_CONFIG)));
    const { withdrawInstallRestart } = live.notice;
    await vi.waitFor(() => expect(withdrawInstallRestart).toHaveBeenCalled());
    expect(fetch).toHaveBeenCalledOnce();

    dispatch("online");
    await vi.waitFor(() =>
      expect(withdrawInstallRestart).toHaveBeenCalledTimes(2),
    );
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  // A window left open on a steady connection, such as an office PC, would
  // otherwise show no settings notice until something reloads it.
  it("refreshes again whenever the page is shown", async () => {
    await startWith(LIVE_CONFIG, answer(200, JSON.stringify(LIVE_CONFIG)));
    const { withdrawInstallRestart } = live.notice;
    await vi.waitFor(() => expect(withdrawInstallRestart).toHaveBeenCalled());
    showPage("hidden");
    await new Promise((resolve) => setTimeout(resolve));
    expect(fetch).toHaveBeenCalledOnce();

    showPage("visible");
    await vi.waitFor(() =>
      expect(withdrawInstallRestart).toHaveBeenCalledTimes(2),
    );
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("queues at most one refresh however often the page is shown meanwhile", async () => {
    let answerFirst = noop;
    const first = new Promise<void>((resolve) => (answerFirst = resolve));
    await startWith(LIVE_CONFIG, async () => {
      if (vi.mocked(fetch).mock.calls.length === 1) await first;
      return new Response(JSON.stringify(LIVE_CONFIG));
    });
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce());
    for (const state of ["hidden", "visible", "hidden", "visible"] as const)
      showPage(state);
    showPage("visible");

    answerFirst();
    await vi.waitFor(() =>
      expect(live.notice.withdrawInstallRestart).toHaveBeenCalledTimes(2),
    );
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  // Two at once would each find the copy the other stored, and this window
  // would stop as if another had changed it.
  // A flapping connection fires online again and again, and each refresh can
  // wait 8 s on a hung network.
  it("refreshes one at a time, from the copy the last one stored, with at most one waiting", async () => {
    let answerFirst = noop;
    const first = new Promise<void>((resolve) => (answerFirst = resolve));
    const renamed = answer(200, RENAMED_TEXT);
    await startWith(LIVE_CONFIG, async () => {
      if (vi.mocked(fetch).mock.calls.length === 1) await first;
      return renamed();
    });
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce());
    dispatch("online");
    dispatch("online");
    await new Promise((resolve) => setTimeout(resolve));
    expect(fetch).toHaveBeenCalledOnce();

    answerFirst();
    await vi.waitFor(() =>
      expect(live.notice.withdrawInstallRestart).toHaveBeenCalledTimes(2),
    );
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(live.workspaceUpdates).not.toContainEqual({ blocked: true });
    expect(localStorage.getItem(INSTALL_CONFIG_KEY)).toBe(RENAMED_TEXT);
  });

  it("applies and stores a new name at once", async () => {
    await startWith(LIVE_CONFIG, answer(200, RENAMED_TEXT));
    await vi.waitFor(() => expect(live.brandings).toHaveLength(2));
    expect(live.brandings[1].appName).toBe(NEW_NAME);
    expect(localStorage.getItem(INSTALL_CONFIG_KEY)).toBe(RENAMED_TEXT);
    expect(live.notice.withdrawInstallRestart).toHaveBeenCalledOnce();
    expect(live.notice.offerInstallRestart).not.toHaveBeenCalled();
  });

  it("offers a change that waits for a start, applying the name it carries now", async () => {
    const served = { ...NEW_BACKEND_CONFIG, appName: NEW_NAME };
    await startWith(LIVE_CONFIG, answer(200, JSON.stringify(served)));
    const { offerInstallRestart } = live.notice;
    await vi.waitFor(() => expect(offerInstallRestart).toHaveBeenCalledOnce());
    expect(offerInstallRestart).toHaveBeenCalledWith(
      expect.objectContaining({
        next: installConfigSchema.parse(served),
        namespaceChange: true,
        held: expect.objectContaining({
          config: installConfigSchema.parse({
            ...LIVE_CONFIG,
            appName: NEW_NAME,
          }),
        }),
      }),
    );
    expect(live.brandings.at(-1)?.appName).toBe(NEW_NAME);
    expect(localStorage.getItem(NEXT_INSTALL_CONFIG_KEY)).toBe(
      JSON.stringify(served),
    );
    expect(live.notice.withdrawInstallRestart).not.toHaveBeenCalled();
  });

  it.each([
    [
      "a config that is not valid",
      answer(200, "<html>"),
      {},
      "/config.json is not valid: /config.json is not JSON.",
    ],
    [
      "a change this device cannot store",
      answer(200, JSON.stringify(NEW_BACKEND_CONFIG)),
      { refuse: NEXT_INSTALL_CONFIG_KEY },
      "Install config: the waiting copy could not be stored",
    ],
  ])(
    "logs and reports %s in fixed words, and offers nothing",
    async (_case, served, device, message) => {
      const log = spyOnConsoleError();
      await startWith(LIVE_CONFIG, served, device);
      const { captureError } = live.reporting;
      await vi.waitFor(() => expect(captureError).toHaveBeenCalled());
      expect(captureError).toHaveBeenCalledWith(new Error(message));
      expect(log).toHaveBeenCalledWith(expect.any(String), new Error(message));
      expect(live.notice.offerInstallRestart).not.toHaveBeenCalled();
      expect(live.notice.withdrawInstallRestart).not.toHaveBeenCalled();
    },
  );

  // Without a DSN the console is the only trace.
  it("logs and reports a start report that cannot be shown, and still opens", async () => {
    const log = spyOnConsoleError();
    const error = new Error("The earlier-server work could not be read.");
    live.notice.offerStartReport.mockRejectedValueOnce(error);
    await startWith(LIVE_CONFIG);
    await vi.waitFor(() =>
      expect(live.reporting.captureError).toHaveBeenCalledWith(error),
    );
    expect(log).toHaveBeenCalledWith(expect.any(String), error);
    expect(appRoot()).toBeDefined();
  });

  it("logs and reports a refresh whose handling throws, and the next refresh still runs", async () => {
    const log = spyOnConsoleError();
    const error = new Error("The notice could not be withdrawn.");
    live.notice.withdrawInstallRestart.mockImplementationOnce(() => {
      throw error;
    });
    await startWith(LIVE_CONFIG, answer(200, JSON.stringify(LIVE_CONFIG)));
    await vi.waitFor(() =>
      expect(live.reporting.captureError).toHaveBeenCalledWith(error),
    );
    expect(log).toHaveBeenCalledWith(expect.any(String), error);

    dispatch("online");
    await vi.waitFor(() =>
      expect(live.notice.withdrawInstallRestart).toHaveBeenCalledTimes(2),
    );
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("changes nothing while the server cannot be reached", async () => {
    await startWith(LIVE_CONFIG, () =>
      Promise.reject(new TypeError("offline")),
    );
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve));
    expect(live.reporting.captureError).not.toHaveBeenCalled();
    expect(live.notice.offerInstallRestart).not.toHaveBeenCalled();
    expect(live.notice.withdrawInstallRestart).not.toHaveBeenCalled();
    expect(live.workspaceUpdates).not.toContainEqual({ blocked: true });
  });

  it("stops this window, and asks for a reload, once another window changes the stored copy", async () => {
    await startWith(LIVE_CONFIG);
    await waitForApp();
    dispatch("storage", {
      key: INSTALL_CONFIG_KEY,
      newValue: JSON.stringify(NEW_BACKEND_CONFIG),
    });
    expect(live.workspaceUpdates).toContainEqual({ blocked: true });
    const markup = renderToStaticMarkup(appRoot()!.element!);
    expect(markup).toContain(CHANGED_ELSEWHERE);
    expect(markup).toContain(
      '<p role="alert">Reload to keep working with the new settings.</p>',
    );
    expect(markup).toContain(
      "Until then this window doesn&#x27;t sync. Entries waiting on this device are kept.",
    );
    expect(markup).not.toContain("Welcome back.");
    live.onReload!();
    expect(location.reload).toHaveBeenCalled();
  });

  it("follows no more once stopped", async () => {
    await startWith(LIVE_CONFIG, answer(200, JSON.stringify(LIVE_CONFIG)));
    await vi.waitFor(() =>
      expect(live.notice.withdrawInstallRestart).toHaveBeenCalled(),
    );
    expect(live.listeners.get("storage")?.size).toBe(1);

    dispatch("storage", { key: INSTALL_CONFIG_KEY, newValue: "{}" });
    dispatch("online");
    showPage("visible");
    await new Promise((resolve) => setTimeout(resolve));
    expect(fetch).toHaveBeenCalledOnce();
    expect(live.listeners.get("storage")?.size).toBe(0);
    expect(live.listeners.get("online")?.size).toBe(0);
    expect(live.listeners.get("visibilitychange")?.size).toBe(0);
  });

  it("lets no refresh running or queued when it stopped change anything", async () => {
    let answerFirst = noop;
    const first = new Promise<void>((resolve) => (answerFirst = resolve));
    await startWith(LIVE_CONFIG, async () => {
      await first;
      return new Response(RENAMED_TEXT);
    });
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce());
    dispatch("online");
    dispatch("storage", { key: INSTALL_CONFIG_KEY, newValue: "{}" });

    answerFirst();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(fetch).toHaveBeenCalledOnce();
    expect(live.brandings).toHaveLength(1);
    expect(live.notice.withdrawInstallRestart).not.toHaveBeenCalled();
    expect(live.listeners.get("storage")?.size).toBe(0);
  });

  it("stops the same way when its own refresh finds the stored copy changed", async () => {
    let answerRefresh = noop;
    const changed = new Promise<void>((resolve) => (answerRefresh = resolve));
    await startWith(LIVE_CONFIG, async () => {
      await changed;
      return new Response(JSON.stringify(LIVE_CONFIG));
    });
    await waitForApp();
    // Another window stored a copy before this one watched for it.
    localStorage.setItem(
      INSTALL_CONFIG_KEY,
      JSON.stringify(NEW_BACKEND_CONFIG),
    );
    answerRefresh();
    await vi.waitFor(() =>
      expect(live.workspaceUpdates).toContainEqual({ blocked: true }),
    );
    expect(renderToStaticMarkup(appRoot()!.element!)).toContain(
      CHANGED_ELSEWHERE,
    );
  });

  it("watches from the copy a refresh stored", async () => {
    await startWith(LIVE_CONFIG, answer(200, RENAMED_TEXT));
    await vi.waitFor(() => expect(live.brandings).toHaveLength(2));
    dispatch("storage", { key: INSTALL_CONFIG_KEY, newValue: RENAMED_TEXT });
    expect(live.brandings).toHaveLength(2);
    expect(live.workspaceUpdates).not.toContainEqual({ blocked: true });
    dispatch("storage", {
      key: INSTALL_CONFIG_KEY,
      newValue: JSON.stringify(NEW_BACKEND_CONFIG),
    });
    expect(live.workspaceUpdates).toContainEqual({ blocked: true });
  });

  // A rename leaves the backend as it is, so stopping would only lose what
  // this window was typing.
  it("applies a name another window stored, without stopping, and watches from it", async () => {
    await startWith(LIVE_CONFIG);
    await waitForApp();
    dispatch("storage", { key: INSTALL_CONFIG_KEY, newValue: RENAMED_TEXT });
    expect(live.brandings.map((branding) => branding.appName)).toEqual([
      PRODUCT_NAME,
      NEW_NAME,
    ]);
    dispatch("storage", { key: INSTALL_CONFIG_KEY, newValue: RENAMED_TEXT });
    expect(live.brandings).toHaveLength(2);
    expect(live.workspaceUpdates).not.toContainEqual({ blocked: true });
    expect(live.onReload).toBeUndefined();
  });

  // The storage event came before this window watched for it.
  it("stops at once when another window replaced the stored copy during its start", async () => {
    stubBrowser(LIVE_CONFIG);
    replaceCopyAfterStartRead(JSON.stringify(NEW_BACKEND_CONFIG));
    await importMain();
    await vi.waitFor(() =>
      expect(live.workspaceUpdates).toContainEqual({ blocked: true }),
    );
    expect(renderToStaticMarkup(appRoot()!.element!)).toContain(
      CHANGED_ELSEWHERE,
    );
  });

  it("takes a renamed copy another window stored during its start", async () => {
    stubBrowser(LIVE_CONFIG);
    replaceCopyAfterStartRead(RENAMED_TEXT);
    vi.stubGlobal("fetch", vi.fn(answer(200, RENAMED_TEXT)));
    await importMain();
    await vi.waitFor(() => expect(live.brandings).toHaveLength(2));
    expect(live.brandings[1].appName).toBe(NEW_NAME);
    expect(live.workspaceUpdates).not.toContainEqual({ blocked: true });
  });
});

// The earlier address reaches the same deployment, so its sign-in would still
// work there, and no sign-out on the new address removes it (docs/offline.md).
describe("what a move to a new backend address leaves on the device", () => {
  it("removes the earlier address's sign-in, copy and kept manuals before the new client is made", async () => {
    await startAdopting(NEW_BACKEND_CONFIG);
    expect(live.clientUrl).toBe(NEW_BACKEND_CONFIG.convexUrl);
    expect(live.atClient).toEqual({
      tokens: [OTHER_BACKEND_TOKEN_KEY],
      snapshotsCleared: [LEFT_NAMESPACE],
      manualsRemoved: [LEFT_NAMESPACE],
    });
    expect(localStorage.getItem("other-key")).toBe("kept");
  });

  // People's unsent work, which the earlier-server report still reads.
  it("keeps the earlier address's open flights and form drafts", async () => {
    const drafts = {
      [flightSessionsKey(LEFT_NAMESPACE, "pilot", "program")]: "[{}]",
      [`mr-guided:${LEFT_NAMESPACE}:pilot`]: "{}",
    };
    await startAdopting(NEW_BACKEND_CONFIG, LIVE_CONFIG, { keys: drafts });
    for (const [key, text] of Object.entries(drafts))
      expect(localStorage.getItem(key)).toBe(text);
  });

  it.each([
    ["a start with nothing waiting", undefined],
    ["a start that adopts a change on the same backend", STAGING_CONFIG],
  ])("removes nothing at %s", async (_start, waiting) => {
    await startWith(LIVE_CONFIG, undefined, { waiting });
    await waitForApp();
    expect(localStorage.getItem(TOKEN_KEY)).toBe("token");
    expect(live.forget.clearSnapshot).not.toHaveBeenCalled();
    expect(live.forget.removeAllKeptManuals).not.toHaveBeenCalled();
  });

  // The demo opens under its namespace whenever the install offers it, and
  // its records are fictional.
  it("removes nothing when the device leaves the demo for a backend", async () => {
    await startAdopting(OFFERED_LIVE_CONFIG, {
      schemaVersion: 1,
      demo: "offered",
    });
    expect(live.clientUrl).toBe(CONVEX_URL);
    expect(localStorage.getItem(TOKEN_KEY)).toBe("token");
    expect(live.forget.clearSnapshot).not.toHaveBeenCalled();
    expect(live.forget.removeAllKeptManuals).not.toHaveBeenCalled();
  });

  it.each([
    ["the sign-in", "refuseRemoving"],
    ["the copy of the records", "clearSnapshot"],
    ["the kept manuals", "removeAllKeptManuals"],
  ] as const)(
    "logs and reports %s it could not remove, and still opens on the new address",
    async (_removal, failing) => {
      const log = spyOnConsoleError();
      const error = new Error("The removal failed.");
      if (failing !== "refuseRemoving")
        live.forget[failing].mockRejectedValueOnce(error);
      const device = { refuseRemoving: `mr-auth:${CONVEX_URL}:` };
      await startAdopting(
        NEW_BACKEND_CONFIG,
        LIVE_CONFIG,
        failing === "refuseRemoving" ? device : {},
      );
      const failure =
        failing === "refuseRemoving" ? expect.any(DOMException) : error;
      await vi.waitFor(() =>
        expect(live.reporting.captureError).toHaveBeenCalledWith(failure),
      );
      expect(log).toHaveBeenCalledWith(expect.any(String), failure);
      expect(live.clientUrl).toBe(NEW_BACKEND_CONFIG.convexUrl);
      expect(live.forget.clearSnapshot).toHaveBeenCalledWith(LEFT_NAMESPACE);
      expect(live.forget.removeAllKeptManuals).toHaveBeenCalledWith(
        LEFT_NAMESPACE,
      );
    },
  );

  // Characterizes the decision: only the adopting start names what it left.
  it("never tries again at a later start what the move could not remove", async () => {
    spyOnConsoleError();
    const device = { refuseRemoving: `mr-auth:${CONVEX_URL}:` };
    await startAdopting(NEW_BACKEND_CONFIG, LIVE_CONFIG, device);
    vi.clearAllMocks();
    await importMain();
    await waitForApp();
    expect(localStorage.getItem(TOKEN_KEY)).toBe("token");
    expect(live.forget.clearSnapshot).not.toHaveBeenCalled();
    expect(live.reporting.captureError).not.toHaveBeenCalled();
  });
});

// The set-up problems come before any config is known, so they never carry
// the label; every screen after the start does.
describe("the staging label", () => {
  it("labels sign-in on a staging install, and no screen on a production one", async () => {
    await startWith(STAGING_CONFIG);
    await waitForApp();
    const signIn = opened();
    expect(signIn).toContain("Welcome back.");
    expect(signIn).toContain(STAGING_LABEL);

    await startWith(LIVE_CONFIG);
    await waitForApp();
    expect(opened()).not.toContain(STAGING_LABEL);
  });

  it("labels a window another window stopped", async () => {
    await startWith(STAGING_CONFIG);
    await waitForApp();
    dispatch("storage", { key: INSTALL_CONFIG_KEY, newValue: "{}" });
    const markup = renderToStaticMarkup(appRoot()!.element!);
    expect(markup).toContain(CHANGED_ELSEWHERE);
    expect(markup).toContain(STAGING_LABEL);
  });

  it("labels the failure screen when the backend's client cannot be made", async () => {
    spyOnConsoleError();
    live.clientFailure = new Error("Could not make the backend's client.");
    await startWith(STAGING_CONFIG);
    await vi.waitFor(() =>
      expect(bootMarkup()).toContain("Something went wrong."),
    );
    expect(bootMarkup()).toContain(STAGING_LABEL);
  });
});

describe("which screen a cached snapshot opens", () => {
  it("opens offline, or with the socket down, even when signed out", () => {
    expect(screen({ online: false }, SIGNED_OUT)).toContain("Workspace open");
    expect(screen({}, SIGNED_OUT, undefined, false)).toContain(
      "Workspace open",
    );
  });

  it("opens connected only once the server's snapshot is for the same user", () => {
    expect(screen({}, SIGNED_IN, snapshot("pilot"))).toContain(
      "Workspace open",
    );
    expect(screen({}, SIGNED_IN, snapshot("other"))).toContain("Welcome back.");
    expect(screen({}, SIGNED_IN, null)).toContain("Welcome back.");
    expect(screen({}, SIGNED_OUT)).toContain("Welcome back.");
  });

  it("waits for sign-in and the first snapshot only on a working connection", () => {
    const loading = "Opening your workspace…";
    expect(screen({}, { isLoading: true, isAuthenticated: false })).toContain(
      loading,
    );
    expect(screen({}, SIGNED_IN, undefined)).toContain(loading);
    expect(screen({ ready: false }, SIGNED_IN, snapshot("pilot"))).toContain(
      loading,
    );
    expect(
      screen({ online: false }, { isLoading: true, isAuthenticated: true }),
    ).toContain("Workspace open");
  });
});

describe("handing the server's snapshot to the workspace", () => {
  it("clears the device on a sign-out only once settled on a working connection", () => {
    expect(received({}, SIGNED_OUT)).toEqual([[null]]);
    expect(received({ online: false }, SIGNED_OUT)).toEqual([]);
    expect(received({}, SIGNED_OUT, undefined, false)).toEqual([]);
    expect(received({}, { isLoading: true, isAuthenticated: false })).toEqual(
      [],
    );
    expect(received({ ready: false }, SIGNED_OUT)).toEqual([]);
  });

  it("passes on every signed-in answer, null for an inactive account included", () => {
    expect(received({}, SIGNED_IN, snapshot("pilot"))).toEqual([
      [snapshot("pilot")],
    ]);
    expect(received({}, SIGNED_IN, null)).toEqual([[null]]);
    expect(received({}, SIGNED_IN, undefined)).toEqual([]);
  });

  it("reports a session end the device could not fully clear", async () => {
    const consoleError = spyOnConsoleError();
    const failure = new Error(
      "Browser storage refused to remove 1 form draft(s) from this device.",
    );
    const receive = vi.fn(async () => {
      throw failure;
    });
    expect(received({ receive }, SIGNED_OUT)).toEqual([[null]]);
    await vi.waitFor(() =>
      expect(consoleError).toHaveBeenCalledWith(
        "The server's latest answer could not be applied on this device.",
        failure,
      ),
    );
  });
});

describe("handing the install profile to the workspace", () => {
  it("hands each signed-in profile to the workspace, and ignores null, loading and failures", () => {
    const [first, second] = [profileAt(1), profileAt(2)];
    expect(profilesReceived(first)).toEqual([[first]]);
    expect(profilesReceived(second)).toEqual([[second]]);
    expect(profilesReceived(null)).toEqual([]);
    expect(profilesReceived(undefined)).toEqual([]);
    expect(profilesReceived(new Error("Server Error"))).toEqual([]);
    // The profile is kept in the device copy, which is not open yet.
    expect(profilesReceived(first, { ready: false })).toEqual([]);
    // Signed out, the server is not asked.
    expect(profilesReceived(first, {}, SIGNED_OUT)).toEqual([]);
  });

  // The session's end forgets the profile while the query can keep its
  // answer, so the same object has to be handed over again.
  it("hands the profile over again unless the snapshot shown already holds that very one", () => {
    const [first, second] = [profileAt(1), profileAt(1)];
    const showing = (installProfile?: InstallProfile) => ({
      snapshot: { ...snapshot("pilot"), installProfile },
    });
    expect(profilesReceived(first, showing(first))).toEqual([]);
    expect(profilesReceived(first, showing())).toEqual([[first]]);
    expect(profilesReceived(first, showing(second))).toEqual([[first]]);
    expect(profilesReceived(first, { snapshot: null })).toEqual([[first]]);
  });
});

describe("signing in and out", () => {
  it("signs in with the password flow and names the likely cause on refusal", async () => {
    screen({}, SIGNED_OUT);
    const data = new FormData();
    data.set("email", " pilot@example.test ");
    data.set("password", "secret");
    await live.onSubmit!(data);
    expect(live.signIn).toHaveBeenCalledWith("password", {
      email: "pilot@example.test",
      password: "secret",
      flow: "signIn",
    });
    live.signIn.mockRejectedValueOnce(
      new Error("[CONVEX A(auth:signIn)] [Request ID: 1] Server Error"),
    );
    await expect(live.onSubmit!(data)).rejects.toThrow(
      /^Email or password is incorrect\. After too many wrong tries/,
    );
  });

  it("signs out offline by removing this deployment's tokens without the server", async () => {
    screen({ online: false }, SIGNED_OUT);
    vi.stubGlobal("navigator", { onLine: false });
    live.onExit!();
    await vi.waitFor(() => expect(location.reload).toHaveBeenCalled());
    expect(live.workspace.signOutLocal).toHaveBeenCalled();
    expect(live.signOut).not.toHaveBeenCalled();
    expect(localStorage.getItem(TOKEN_KEY)).toBeNull();
    expect(localStorage.getItem(OTHER_BACKEND_TOKEN_KEY)).toBe("other token");
    expect(localStorage.getItem("other-key")).toBe("kept");
    expect(localStorage.getItem(INSTALL_CONFIG_KEY)).toBe(
      JSON.stringify(LIVE_CONFIG),
    );
  });

  it("also ends the server session when online", async () => {
    screen({}, SIGNED_IN, snapshot("pilot"));
    live.onExit!();
    await vi.waitFor(() => expect(location.reload).toHaveBeenCalled());
    expect(live.signOut).toHaveBeenCalled();
  });

  // Offline, the reload opens the kept copy for whoever is next, so a device
  // that could not be cleared must say so.
  it("removes the sign-in, reloads and warns about the records when the device cannot be fully cleared offline", async () => {
    const consoleError = spyOnConsoleError();
    vi.stubGlobal("navigator", { onLine: false });
    const refusal = new Error("The device cache could not be cleared.");
    const signOutLocal = vi.fn(async () => {
      throw refusal;
    });
    screen({ signOutLocal, online: false }, SIGNED_IN, snapshot("pilot"));
    live.onExit!();
    await vi.waitFor(() => expect(location.reload).toHaveBeenCalled());
    expect(localStorage.getItem(TOKEN_KEY)).toBeNull();
    expect(window.alert).toHaveBeenCalledOnce();
    expect(window.alert).toHaveBeenCalledWith(RECORDS_ALERT);
    expect(consoleError).toHaveBeenCalledWith(
      "This device could not be fully cleared on sign-out.",
      refusal,
    );
  });

  it.each([
    ["the device is cleared", false],
    ["the device cannot be cleared either", true],
  ])(
    "gives one alert, that the user may still be signed in, when the sign-in cannot be removed and %s",
    async (_device, deviceFails) => {
      spyOnConsoleError();
      const refuseRemoving = `mr-auth:${CONVEX_URL}:`;
      vi.stubGlobal(
        "localStorage",
        deviceStorage(LIVE_CONFIG, { refuseRemoving }),
      );
      const signOutLocal = vi.fn(async () => {
        if (deviceFails) throw new Error("The cache could not be cleared.");
      });
      screen({ signOutLocal }, SIGNED_IN, snapshot("pilot"));
      live.onExit!();
      await vi.waitFor(() => expect(location.reload).toHaveBeenCalled());
      expect(localStorage.getItem(TOKEN_KEY)).toBe("token");
      expect(live.signOut).toHaveBeenCalled();
      expect(window.alert).toHaveBeenCalledOnce();
      expect(window.alert).toHaveBeenCalledWith(SIGN_IN_ALERT);
    },
  );

  it.each([
    ["removed", undefined, 0],
    ["left behind", `mr-auth:${CONVEX_URL}:`, 1],
  ])(
    "reloads when the server sign-out fails and the sign-in was %s",
    async (_signIn, refuseRemoving, alerts) => {
      const consoleError = spyOnConsoleError();
      vi.stubGlobal(
        "localStorage",
        deviceStorage(LIVE_CONFIG, { refuseRemoving }),
      );
      const failure = new Error("Network error");
      live.signOut.mockRejectedValueOnce(failure);
      screen({}, SIGNED_IN, snapshot("pilot"));
      live.onExit!();
      await vi.waitFor(() => expect(location.reload).toHaveBeenCalled());
      expect(window.alert).toHaveBeenCalledTimes(alerts);
      expect(consoleError).toHaveBeenCalledWith(
        "The server session could not be ended.",
        failure,
      );
    },
  );

  it("asks first, clearing nothing, while the user has unsynced work", async () => {
    const entry = { operation: { authorId: "pilot" }, queuedAt: 1 };
    screen({ queue: [entry] }, SIGNED_IN, snapshot("pilot"));
    live.onExit!();
    await new Promise((resolve) => setTimeout(resolve));
    expect(live.workspace.signOutLocal).not.toHaveBeenCalled();
    expect(live.signOut).not.toHaveBeenCalled();
    expect(localStorage.getItem(TOKEN_KEY)).toBe("token");
  });
});

describe("setting up an install before sign-in", () => {
  it("offers Set up this install in place of the sign-in form while setup is open", () => {
    const markup = signedOutAt("/", "open");
    expect(markup).toMatch(/<button[^>]*>Set up this install<\/button>/);
    expect(markup).not.toContain(PASSWORD_INPUT);
    live.onSetUp!();
    expect(window.history.pushState).toHaveBeenCalledWith(null, "", "/setup");
  });

  it("tells a visitor to ask whoever deployed it while setup is waiting", () => {
    const markup = signedOutAt("/", "waiting");
    expect(markup).toContain(SETUP_WAITING);
    expect(markup).not.toContain(PASSWORD_INPUT);
    expect(markup).not.toContain("Set up this install");
  });

  it("keeps the sign-in form while the setup status is unknown, failed or ready", () => {
    for (const status of [undefined, new Error("Server Error"), "ready"]) {
      const markup = signedOutAt("/", status);
      expect(markup).toContain(PASSWORD_INPUT);
      expect(markup).not.toContain("Set up this install");
    }
  });

  it("opens the setup screen at /setup before sign-in", () => {
    const markup = signedOutAt("/setup", "open");
    expect(markup).toMatch(/<h1[^>]*>Set up this install<\/h1>/);
    expect(markup).toContain("Create administrator");
    expect(markup).not.toContain("Welcome back.");
  });

  it("after a claim, signs in with the same email and password and replaces /setup with /", async () => {
    signedOutAt("/setup", "open");
    live.claim.mockResolvedValueOnce({ ok: true });
    expect(await live.onClaim!(FIRST_ADMIN)).toEqual({ ok: true });
    expect(live.claim).toHaveBeenCalledWith(FIRST_ADMIN);
    expect(live.signIn).toHaveBeenCalledWith("password", {
      email: FIRST_ADMIN.email,
      password: FIRST_ADMIN.password,
      flow: "signIn",
    });
    const replaced = vi.mocked(window.history.replaceState);
    expect(replaced).toHaveBeenLastCalledWith(ROUTER_STATE, "", "/");
    expect(JSON.stringify(replaced.mock.calls)).not.toContain("01234");
  });

  it("hands back a refused claim without signing in", async () => {
    signedOutAt("/setup", "open");
    const refused = { ok: false, reason: "invalid" };
    live.claim.mockResolvedValueOnce(refused);
    expect(await live.onClaim!(FIRST_ADMIN)).toEqual(refused);
    expect(live.signIn).not.toHaveBeenCalled();
  });

  // The install is claimed by then, so a retry would only answer closed.
  it("answers closed when sign-in fails right after a claim, so the screen offers sign-in", async () => {
    signedOutAt("/setup", "open");
    live.claim.mockResolvedValueOnce({ ok: true });
    live.signIn.mockRejectedValueOnce(new Error("Server Error"));
    expect(await live.onClaim!(FIRST_ADMIN)).toEqual({
      ok: false,
      reason: "closed",
    });
  });

  it("leaves /setup for sign-in at /", () => {
    signedOutAt("/setup", "ready");
    live.onSignIn!(FIRST_ADMIN.email);
    expect(window.history.replaceState).toHaveBeenLastCalledWith(
      ROUTER_STATE,
      "",
      "/",
    );
  });

  it("replaces /setup with / for a member already signed in", () => {
    location.pathname = "/setup";
    expect(screen({}, SIGNED_IN, snapshot("pilot"))).toContain(
      "Workspace open",
    );
    for (const effect of live.effects) effect();
    expect(window.history.replaceState).toHaveBeenCalledWith(
      ROUTER_STATE,
      "",
      "/",
    );
  });

  it("keeps a signed-in member's address outside /setup", () => {
    location.pathname = "/aircraft/x";
    expect(screen({}, SIGNED_IN, snapshot("pilot"))).toContain(
      "Workspace open",
    );
    for (const effect of live.effects) effect();
    expect(window.history.replaceState).not.toHaveBeenCalled();
  });

  it("follows the Back button on the signed-out screens until they close", () => {
    signedOutAt("/setup", "open");
    const cleanups = live.effects.map((effect) => effect());
    expect(listenersOf("popstate").size).toBe(1);
    for (const cleanup of cleanups)
      if (typeof cleanup === "function") cleanup();
    expect(listenersOf("popstate").size).toBe(0);
  });
});

describe("the name on the signed-out card", () => {
  it("names the install from its config on sign-in, /setup, /privacy and /terms", async () => {
    await startWith({ ...LIVE_CONFIG, appName: INSTALL_NAME });
    await waitForApp();
    const legal = { privacyNotice: PUBLISHED_PRIVACY, termsOfUse: null };
    for (const [path, status] of SIGNED_OUT_SCREENS) {
      const markup = signedOutAt(path, status, legal);
      expect(markup).toContain(cardNamed(INSTALL_NAME));
      expect(markup).not.toContain(PRODUCT_NAME);
    }
  });

  it("shows the install's name without hidden characters", async () => {
    const { applyInstallBranding } =
      await import("./components/installBranding");
    applyInstallBranding({
      ...installConfigSchema.parse(LIVE_CONFIG),
      appName: "Acme \u202Eriaper\u202C Air",
    });
    expect(opened()).toContain(cardNamed("Acme riaper Air"));
  });

  // The mocked module keeps its state between starts, so the card's name here
  // is the default appName the beforeEach start applied; the pre-load
  // fallback itself is pinned in installBranding.test.ts.
  it("applies no install's branding when the install config cannot be read", async () => {
    await startWith(null, () => Promise.reject(new TypeError("offline")));
    expect(await setupScreen()).toContain(cardNamed(PRODUCT_NAME));
    expect(live.brandings).toEqual([]);
  });
});

describe("privacy and terms before sign-in", () => {
  it("links the privacy notice and terms of use under sign-in and setup only once each is published", () => {
    for (const legal of [{}, { privacyNotice: null, termsOfUse: null }]) {
      const markup = signedOutAt("/", "ready", legal);
      expect(markup).not.toContain(PRIVACY_LINK);
      expect(markup).not.toContain(TERMS_LINK);
      expect(signedOutAt("/setup", "open", legal)).not.toContain(PRIVACY_LINK);
    }
    const privacyOnly = { privacyNotice: PUBLISHED_PRIVACY, termsOfUse: null };
    const signIn = signedOutAt("/", "ready", privacyOnly);
    expect(signIn).toContain(PRIVACY_LINK);
    expect(signIn).not.toContain(TERMS_LINK);
    expect(signIn).toContain(
      "Accounts are created by your administrator. No public signup.",
    );
    const both = {
      privacyNotice: PUBLISHED_PRIVACY,
      termsOfUse: PUBLISHED_PRIVACY,
    };
    const setup = signedOutAt("/setup", "open", both);
    expect(setup).toContain(PRIVACY_LINK);
    expect(setup).toContain(TERMS_LINK);
  });

  it("shows /privacy and /terms before sign-in from the public query", () => {
    const privacy = signedOutAt("/privacy", "ready", {
      privacyNotice: PUBLISHED_PRIVACY,
    });
    expect(privacy).toContain("<h1>Privacy notice</h1>");
    expect(privacy).toContain(PUBLISHED_PRIVACY.text);
    expect(privacy).not.toContain("Welcome back.");
    const terms = signedOutAt("/terms", "ready", { termsOfUse: null });
    expect(terms).toContain("<h1>Terms of use</h1>");
    expect(terms).toContain("has not published its terms of use yet.");
    expect(terms).toContain(
      '<a href="/" class="legal-link">Back to sign-in</a>',
    );
  });

  it("titles /privacy and /terms before sign-in with the page's name", () => {
    signedOutAt("/terms", "ready", { termsOfUse: null });
    for (const effect of live.effects) effect();
    expect(document.title).toMatch(/^Terms of use · ./);
  });

  it("offers Try again, and links nothing, when a legal text cannot be read before sign-in", () => {
    const failed = { privacyNotice: new Error("Server Error") };
    const privacy = signedOutAt("/privacy", "ready", failed);
    expect(privacy).toContain("The current version could not be loaded.");
    expect(privacy).toMatch(/<button[^>]*>Try again<\/button>/);
    expect(signedOutAt("/", "ready", failed)).not.toContain(PRIVACY_LINK);
  });

  it("asks for a connection on /privacy offline", () => {
    location.pathname = "/privacy";
    live.publicAnswers = {
      [LEGAL_PUBLISHED]: () => PUBLISHED_PRIVACY,
    };
    const markup = screen({ online: false, snapshot: null }, SIGNED_OUT);
    expect(markup).toContain(
      "Connect to the internet to read the current version.",
    );
    expect(markup).not.toContain(PUBLISHED_PRIVACY.text);
  });

  it("keeps a signed-in member at /privacy and /terms, which the app shows", () => {
    for (const pathname of ["/privacy", "/terms"]) {
      location.pathname = pathname;
      expect(screen({}, SIGNED_IN, snapshot("pilot"))).toContain(
        "Workspace open",
      );
      for (const effect of live.effects) effect();
    }
    expect(window.history.replaceState).not.toHaveBeenCalled();
  });
});

describe("error reporting", () => {
  it("starts from the install config's settings, before the app's root", async () => {
    await startWith({
      ...LIVE_CONFIG,
      environment: "staging",
      sentryDsn: "https://public@o1.ingest.us.sentry.io/1",
      installId: "acme-records",
    });
    await waitForApp();
    expect(live.reporting.initErrorReporting).toHaveBeenCalledOnce();
    expect(live.reporting.initErrorReporting).toHaveBeenCalledWith({
      dsn: "https://public@o1.ingest.us.sentry.io/1",
      environment: "staging",
      installId: "acme-records",
    });
    expect(live.rootsAtReporting).toBe(1);
  });

  it("starts once and hands its hooks to the React root", () => {
    expect(live.reporting.initErrorReporting).toHaveBeenCalledOnce();
    expect(live.rootOptions).toBe(ROOT_HOOKS);
    // Every number field in the app is guarded by one listener.
    expect(live.guardNumberEntry).toHaveBeenCalledOnce();
    expect(live.guardNumberEntry).toHaveBeenCalledWith(document);
  });
});

describe("service worker registration", () => {
  it("logs and reports a failure, which can come before reporting starts", async () => {
    await startWith(null);
    const log = spyOnConsoleError();
    const error = new Error("The service worker could not be installed.");

    worker().onRegisterError(error);

    expect(log).toHaveBeenCalledWith(expect.any(String), error);
    expect(live.reporting.captureError).toHaveBeenCalledWith(error);
    expect(live.reporting.initErrorReporting).not.toHaveBeenCalled();
  });
});

describe("app updates", () => {
  it("offers the waiting update with the function that applies it", () => {
    worker().onNeedRefresh();
    expect(live.offerAppUpdate).toHaveBeenCalledWith(live.applyUpdate);
    expect(live.workspaceUpdates).toEqual([]);
  });

  it("marks the app ready offline with a notice and no sign-in prompt", () => {
    worker().onOfflineReady();
    expect(live.workspaceUpdates).toEqual([
      { offlineReady: true, notice: "App installed for offline use." },
    ]);
  });
});

// The start's result, as main.tsx handed it to the notices.
function reported() {
  const [report] = live.notice.offerStartReport.mock.calls[0] as [
    { held: { config: InstallConfig } },
  ];
  return report;
}

function worker() {
  return live.workerOptions as {
    onNeedRefresh: () => void;
    onOfflineReady: () => void;
    onRegisterError: (error: unknown) => void;
  };
}

function screen(
  workspace: Record<string, unknown>,
  auth: typeof live.auth,
  result?: unknown,
  socket = true,
) {
  Object.assign(live, { auth, result, socket, effects: [], onDemo: undefined });
  live.workspace = {
    ready: true,
    online: true,
    snapshot: snapshot("pilot"),
    queue: [],
    pendingPhotos: [],
    namespace: `live:${CONVEX_URL}`,
    initialize: vi.fn(async () => {}),
    receive: vi.fn(async () => {}),
    receiveProfile: vi.fn(async () => {}),
    setConnection: vi.fn(),
    signOutLocal: vi.fn(async () => {}),
    ...workspace,
  };
  return renderToStaticMarkup(appRoot()!.element!);
}

// The signed-out screen at `pathname` while setup's status answers `status`
// and the public legal query answers from `legal` by kind (none: loading).
function signedOutAt(
  pathname: string,
  status: unknown,
  legal: Record<string, unknown> = {},
) {
  location.pathname = pathname;
  live.publicAnswers = {
    [SETUP_STATUS]: status,
    [LEGAL_PUBLISHED]: (args: { kind: string }) => legal[args.kind],
  };
  return screen({}, SIGNED_OUT);
}

function cardNamed(name: string) {
  return `<span class="ds-wordmark ds-wordmark-lg">${name}</span>`;
}

function received(
  workspace: Record<string, unknown>,
  auth: typeof live.auth,
  result?: unknown,
  socket = true,
) {
  screen(workspace, auth, result, socket);
  for (const effect of live.effects) effect();
  const receive = live.workspace.receive as ReturnType<typeof vi.fn>;
  return receive.mock.calls;
}

// The profiles the workspace was handed when the profile query answers
// `profile` beside a signed-in user's snapshot.
function profilesReceived(
  profile: unknown,
  workspace: Record<string, unknown> = {},
  auth: typeof live.auth = SIGNED_IN,
) {
  live.profile = profile;
  screen(workspace, auth, snapshot("pilot"));
  for (const effect of live.effects) effect();
  live.profile = undefined;
  const receiveProfile = live.workspace.receiveProfile as ReturnType<
    typeof vi.fn
  >;
  return receiveProfile.mock.calls;
}

// Profiles told apart by the version of the flight-type list they report.
function profileAt(version: number): InstallProfile {
  const profile = installProfileOf({}, {});
  return { ...profile, versions: { ...profile.versions, flightType: version } };
}

// A signed-out start on a working connection, after every effect has run: the
// live root shows sign-in, so "Workspace open" means the demo opened.
function opened() {
  const flush = vi.fn(async () => {});
  const markup = screen({ flush }, SIGNED_OUT);
  for (const effect of live.effects) effect();
  return markup;
}

// A start on a device that holds `stored` as its install config (null: no
// copy), while /config.json answers with `served`, or never.
async function startWith(
  stored: object | null,
  served?: () => Promise<Response>,
  device: Device = {},
) {
  stubBrowser(stored, device);
  if (served) vi.stubGlobal("fetch", vi.fn(served));
  await importMain();
}

// A start that adopts `next` on an administrator's move: the device runs on
// `active` with `next` waiting, and /config.json confirms it. The move is
// used because these tests have no device cache to count the outbox in.
async function startAdopting(
  next: object,
  active: object = LIVE_CONFIG,
  device: Device = {},
) {
  stubBrowser(active, { ...device, waiting: next });
  vi.stubGlobal("fetch", vi.fn(answer(200, JSON.stringify(next))));
  requestAdoption(installConfigSchema.parse(next), { override: true });
  await importMain();
  await waitForApp();
}

async function importMain() {
  live.generation += 1;
  Object.assign(live, {
    roots: [],
    brandings: [],
    rootsAtReport: undefined,
    rootsAtReporting: undefined,
    clientsMade: 0,
    clientUrl: undefined,
    configAtClient: undefined,
    atClient: undefined,
    workerOptions: undefined,
    onRetry: undefined,
    onReload: undefined,
    screenAtStart: undefined,
  });
  live.guardNumberEntry.mockClear();
  live.reporting.initErrorReporting.mockClear();
  for (const offer of Object.values(live.notice)) offer.mockClear();
  vi.resetModules();
  await import("./main");
}

function answer(status: number, body: string) {
  return () => Promise.resolve(new Response(body, { status }));
}

async function waitForApp() {
  await vi.waitFor(() => expect(appRoot()).toBeDefined());
}

// The markup of a set-up screen, once start-up has settled on one.
async function setupScreen() {
  await vi.waitFor(() => expect(bootMarkup()).toContain("Try again"));
  return bootMarkup();
}

function appRoot() {
  return live.roots.find((root) => root.options === ROOT_HOOKS);
}

function mountedRoots() {
  return live.roots.filter((root) => !root.unmounted);
}

// The spy also keeps the expected log out of the test output.
function spyOnConsoleError() {
  return vi.spyOn(console, "error").mockImplementation(() => {});
}

// The latest root without the app's error hooks: loading and set-up screens.
function bootRoot() {
  return live.roots.filter((root) => root.options === undefined).at(-1);
}

function bootMarkup() {
  const element = bootRoot()?.element;
  return element ? renderToStaticMarkup(element) : "";
}

function snapshot(userId: string) {
  return {
    user: { id: userId, active: true },
    authenticatedAt: SIGNED_IN_AT,
  };
}

// A device signed in to the backend, holding `config` as its install config,
// whose /config.json request never settles.
function stubBrowser(config: object | null = LIVE_CONFIG, device: Device = {}) {
  vi.stubGlobal("localStorage", deviceStorage(config, device));
  vi.stubGlobal(
    "fetch",
    vi.fn(() => new Promise<Response>(() => {})),
  );
  vi.stubGlobal("sessionStorage", new MemoryStorage());
  vi.stubGlobal("navigator", { onLine: true });
  vi.stubGlobal("location", {
    href: "https://app.test/",
    pathname: "/",
    reload: vi.fn(),
  });
  live.listeners = new Map();
  live.added = [];
  vi.stubGlobal("window", {
    location,
    alert: vi.fn(),
    history: {
      state: ROUTER_STATE,
      replaceState: vi.fn(),
      pushState: vi.fn(),
    },
    ...recordedListeners(),
  });
  vi.stubGlobal("document", {
    documentElement: { setAttribute: () => {} },
    getElementById: () => ({}),
    querySelectorAll: () => [],
    title: "",
    visibilityState: "visible",
    ...recordedListeners(),
  });
}

// localStorage as `device` left it: signed in to two backends, and holding
// `config` and any waiting copy.
function deviceStorage(config: object | null, device: Device): MemoryStorage {
  const storage = new MemoryStorage(device.refuse, device.refuseRemoving);
  storage.setItem(TOKEN_KEY, "token");
  storage.setItem(OTHER_BACKEND_TOKEN_KEY, "other token");
  storage.setItem("other-key", "kept");
  for (const [key, text] of Object.entries(device.keys ?? {}))
    storage.setItem(key, text);
  if (config) storage.setItem(INSTALL_CONFIG_KEY, JSON.stringify(config));
  if (device.waiting)
    storage.setItem(NEXT_INSTALL_CONFIG_KEY, JSON.stringify(device.waiting));
  return storage;
}

// The page's window and document keep their listeners in `live`, with the
// number of roots made when each was added.
function recordedListeners() {
  return {
    addEventListener(type: string, listener: (event: unknown) => void) {
      live.added.push({ type, roots: live.roots.length });
      listenersOf(type).add(listener);
    },
    removeEventListener(type: string, listener: (event: unknown) => void) {
      listenersOf(type).delete(listener);
    },
  };
}

// Another window stores `text` right after this window's start read its own
// copy, before this window watches for storage events.
function replaceCopyAfterStartRead(text: string) {
  const storage = localStorage as unknown as MemoryStorage;
  let replaced = false;
  Object.defineProperty(storage, "getItem", {
    enumerable: false,
    value(key: string) {
      const found = MemoryStorage.prototype.getItem.call(storage, key);
      if (key === INSTALL_CONFIG_KEY && !replaced) {
        replaced = true;
        storage.setItem(key, text);
      }
      return found;
    },
  });
}

function listenersLeft() {
  return [...live.listeners.values()].reduce((sum, set) => sum + set.size, 0);
}

function listenersOf(type: string) {
  const listeners = live.listeners.get(type) ?? new Set();
  live.listeners.set(type, listeners);
  return listeners;
}

// What the browser delivers to the window ("online", or "storage" from
// another window) or to the document ("visibilitychange").
function dispatch(type: string, event: object = {}) {
  for (const listener of [...listenersOf(type)]) listener(event);
}

// The browser shows or hides the page: another tab, a minimized window, a
// phone's lock screen.
function showPage(state: "visible" | "hidden") {
  Object.assign(document, { visibilityState: state });
  dispatch("visibilitychange");
}

function noop() {}

/**
 * What else the device holds, a key its storage refuses to write, and the
 * start of keys it refuses to remove.
 */
interface Device {
  waiting?: object;
  refuse?: string;
  refuseRemoving?: string;
  /** Other keys the device holds, such as form drafts. */
  keys?: Record<string, string>;
}

/** What the device kept for a backend when the client was made. */
interface AtClient {
  /** The sign-in keys still in localStorage. */
  tokens: string[];
  /** The namespaces whose cached snapshot was cleared by then. */
  snapshotsCleared: string[];
  /** The namespaces whose kept manuals were removed by then. */
  manualsRemoved: string[];
}

interface TokenStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

interface TestRoot {
  options: unknown;
  element: ReactElement | null;
  unmounted: boolean;
  /** How many roots had been made when this one was unmounted. */
  rootsAtUnmount: number | undefined;
  render(element: ReactElement): void;
  unmount(): void;
}

// Like the browser's Storage, the stored keys are the object's own keys, so
// Object.keys lists them, as signing out relies on. A full browser storage
// refuses a write with QuotaExceededError.
class MemoryStorage {
  [key: string]: unknown;
  constructor(refused?: string, refusedRemoving?: string) {
    Object.defineProperty(this, "refused", { value: refused });
    Object.defineProperty(this, "refusedRemoving", { value: refusedRemoving });
  }
  getItem(key: string) {
    return Object.hasOwn(this, key) ? String(this[key]) : null;
  }
  setItem(key: string, value: string) {
    if (key === this.refused)
      throw new DOMException(
        "The quota has been exceeded.",
        "QuotaExceededError",
      );
    this[key] = value;
  }
  removeItem(key: string) {
    const refused = this.refusedRemoving;
    if (typeof refused === "string" && key.startsWith(refused))
      throw new DOMException("The operation is insecure.", "SecurityError");
    delete this[key];
  }
}
