/**
 * Responsibility: Pins start-up and the live session's rules: the loading and
 *   set-up screens, which root an install's backend and demo settings open,
 *   the keys a backend's data lives under, which screen a cached snapshot
 *   opens, when a sign-out clears the device, the sign-in failure message,
 *   signing out offline or with unsynced work, the service worker's notices,
 *   and where error reporting and the number field guard are wired in.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/main.tsx, src/data/installConfig.ts,
 *   src/domain/installConfig.ts, scripts/devInstallConfig.ts,
 *   react-dom/server, convex/server.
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
import { outboxNamespaceOf } from "./data/installConfig";
import {
  INSTALL_SETTINGS_INVALID_TEXT,
  installConfigSchema,
} from "./domain/installConfig";
import { devInstallConfig } from "../scripts/devInstallConfig";

const CONVEX_URL = "https://test.convex.cloud";
const TOKEN_KEY = `mr-auth:${CONVEX_URL}:token`;
const OTHER_BACKEND_TOKEN_KEY = "mr-auth:https://other.convex.cloud:token";
const SIGNED_IN = { isLoading: false, isAuthenticated: true };
const SIGNED_OUT = { isLoading: false, isAuthenticated: false };
const SIGNED_IN_AT = Date.now();
const DEMO_TAB_KEY = "mr-demo";
const INSTALL_CONFIG_KEY = "mr-install-config";
const LIVE_CONFIG = { schemaVersion: 1, convexUrl: CONVEX_URL };
const OFFERED_LIVE_CONFIG = { ...LIVE_CONFIG, demo: "offered" };
const SLASHED_CONFIG = { schemaVersion: 1, convexUrl: `${CONVEX_URL}/` };

const ROOT_HOOKS = vi.hoisted(() => ({
  onUncaughtError() {},
  onCaughtError() {},
}));
const live = vi.hoisted(() => ({
  roots: [] as TestRoot[],
  auth: { isLoading: false, isAuthenticated: false },
  socket: true,
  result: undefined as unknown,
  effects: [] as (() => unknown)[],
  signIn: vi.fn(),
  signOut: vi.fn(),
  onSubmit: undefined as ((data: FormData) => Promise<void>) | undefined,
  onExit: undefined as (() => void) | undefined,
  onDemo: undefined as (() => void) | undefined,
  onRetry: undefined as (() => void) | undefined,
  authStorage: undefined as TokenStorage | undefined,
  clientsMade: 0,
  clientUrl: undefined as string | undefined,
  configAtClient: undefined as string | null | undefined,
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
  reporting: {
    initErrorReporting: vi.fn(async () => {}),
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
// startFailure stands in for one it does not.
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
    }
  },
  useConvexAuth: () => live.auth,
  useConvexConnectionState: () => ({ isWebSocketConnected: live.socket }),
  useQuery: (query: FunctionReference<"query">, args: unknown) => {
    if (getFunctionName(query) !== "operations:snapshot") return [];
    return args === "skip" ? undefined : live.result;
  },
  // The app reads the snapshot through useQueries, which hands a failure back
  // instead of throwing; a disabled query is left out of the request.
  useQueries: (
    request: Record<string, { query: FunctionReference<"query"> }>,
  ) =>
    Object.fromEntries(
      Object.entries(request).map(([key, { query }]) => [
        key,
        getFunctionName(query) === "operations:snapshot"
          ? live.result
          : undefined,
      ]),
    ),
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
  removeAllKeptManuals: async () => {},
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
    };
    // The form footer gets the label too, without the handler.
    if (form.submitLabel === "Sign in" && form.onSubmit)
      live.onSubmit = form.onSubmit;
    if (form.onDemo) live.onDemo = form.onDemo;
    if (form.onRetry) live.onRetry = form.onRetry;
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
  live.workspaceUpdates = [];
  live.startFailure = undefined;
  live.clientFailure = undefined;
  live.appRootFailure = undefined;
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
    expect(live.reporting.initErrorReporting).toHaveBeenCalledOnce();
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

  it("asks to connect, and logs and reports why, when the start fails unexpectedly", async () => {
    const log = spyOnConsoleError();
    live.startFailure = new Error("The device cache could not be opened.");
    await startWith(LIVE_CONFIG);
    expect(await setupScreen()).toContain("Time to connect.");
    expect(live.reporting.captureError).toHaveBeenCalledWith(live.startFailure);
    expect(log).toHaveBeenCalledWith(expect.any(String), live.startFailure);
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

describe("error reporting", () => {
  it("starts once and hands its hooks to the React root and the service worker", () => {
    expect(live.reporting.initErrorReporting).toHaveBeenCalledOnce();
    expect(live.rootOptions).toBe(ROOT_HOOKS);
    expect(live.workerOptions).toMatchObject({
      onRegisterError: live.reporting.captureError,
    });
    // Every number field in the app is guarded by one listener.
    expect(live.guardNumberEntry).toHaveBeenCalledOnce();
    expect(live.guardNumberEntry).toHaveBeenCalledWith(document);
  });
});

describe("app updates", () => {
  it("offers the waiting update with the function that applies it", () => {
    worker().onNeedRefresh();
    expect(live.offerAppUpdate).toHaveBeenCalledWith(live.applyUpdate);
    expect(live.workspaceUpdates).toEqual([]);
  });

  it("says the app works offline without asking a signed-in user to sign in", () => {
    worker().onOfflineReady();
    expect(live.workspaceUpdates).toEqual([
      { notice: "App installed for offline use." },
    ]);
  });
});

function worker() {
  return live.workerOptions as {
    onNeedRefresh: () => void;
    onOfflineReady: () => void;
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
    setConnection: vi.fn(),
    signOutLocal: vi.fn(async () => {}),
    ...workspace,
  };
  return renderToStaticMarkup(appRoot()!.element!);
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
) {
  stubBrowser(stored);
  if (served) vi.stubGlobal("fetch", vi.fn(served));
  await importMain();
}

async function importMain() {
  Object.assign(live, {
    roots: [],
    clientsMade: 0,
    clientUrl: undefined,
    configAtClient: undefined,
    workerOptions: undefined,
    onRetry: undefined,
    screenAtStart: undefined,
  });
  live.guardNumberEntry.mockClear();
  live.reporting.initErrorReporting.mockClear();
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
function stubBrowser(config: object | null = LIVE_CONFIG) {
  const storage = new MemoryStorage();
  storage.setItem(TOKEN_KEY, "token");
  storage.setItem(OTHER_BACKEND_TOKEN_KEY, "other token");
  storage.setItem("other-key", "kept");
  if (config) storage.setItem(INSTALL_CONFIG_KEY, JSON.stringify(config));
  vi.stubGlobal("localStorage", storage);
  vi.stubGlobal(
    "fetch",
    vi.fn(() => new Promise<Response>(() => {})),
  );
  vi.stubGlobal("sessionStorage", new MemoryStorage());
  vi.stubGlobal("navigator", { onLine: true });
  vi.stubGlobal("location", { href: "https://app.test/", reload: vi.fn() });
  vi.stubGlobal("window", {
    location,
    history: { replaceState() {} },
    addEventListener() {},
    removeEventListener() {},
  });
  vi.stubGlobal("document", { getElementById: () => ({}) });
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
// Object.keys lists them, as signing out relies on.
class MemoryStorage {
  [key: string]: unknown;
  getItem(key: string) {
    return Object.hasOwn(this, key) ? String(this[key]) : null;
  }
  setItem(key: string, value: string) {
    this[key] = value;
  }
  removeItem(key: string) {
    delete this[key];
  }
}
