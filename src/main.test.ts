/**
 * Responsibility: Pins start-up and the live session's rules: which root a
 *   build's backend and demo settings open, which screen a cached snapshot
 *   opens, when a sign-out clears the device, the sign-in failure message,
 *   signing out offline or with unsynced work, the service worker's notices,
 *   and where error reporting and the number field guard are wired in.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/main.tsx, react-dom/server, convex/server.
 *
 * CI never reaches a live backend (tests/e2e/live.spec.ts skips itself), so
 * the Convex and auth hooks are mocked; tests/e2e covers the demo screens.
 */
// @vitest-environment node
import { createElement as h, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { getFunctionName, type FunctionReference } from "convex/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const CONVEX_URL = "https://test.convex.cloud";
const TOKEN_KEY = `mr-auth:${CONVEX_URL}:token`;
const OTHER_BACKEND_TOKEN_KEY = "mr-auth:https://other.convex.cloud:token";
const SIGNED_IN = { isLoading: false, isAuthenticated: true };
const SIGNED_OUT = { isLoading: false, isAuthenticated: false };
const SIGNED_IN_AT = Date.now();
const DEMO_TAB_KEY = "mr-demo";

const ROOT_HOOKS = vi.hoisted(() => ({
  onUncaughtError() {},
  onCaughtError() {},
}));
const live = vi.hoisted(() => ({
  root: null as ReactElement | null,
  auth: { isLoading: false, isAuthenticated: false },
  socket: true,
  result: undefined as unknown,
  effects: [] as (() => unknown)[],
  signIn: vi.fn(),
  signOut: vi.fn(),
  onSubmit: undefined as ((data: FormData) => Promise<void>) | undefined,
  onExit: undefined as (() => void) | undefined,
  onDemo: undefined as (() => void) | undefined,
  authStorage: undefined as TokenStorage | undefined,
  clientsMade: 0,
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
    live.rootOptions = options;
    return { render: (root: ReactElement) => (live.root = root) };
  },
}));
vi.mock("./data/errorReporting", () => live.reporting);
vi.mock("convex/react", () => ({
  ConvexReactClient: class {
    constructor() {
      live.clientsMade += 1;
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
    };
    // The form footer gets the label too, without the handler.
    if (form.submitLabel === "Sign in" && form.onSubmit)
      live.onSubmit = form.onSubmit;
    if (form.onDemo) live.onDemo = form.onDemo;
    return runtime.jsxDEV(type, props, ...rest);
  };
  return { ...runtime, jsxDEV };
});

beforeEach(async () => {
  stubBrowser();
  vi.stubEnv("VITE_CONVEX_URL", CONVEX_URL);
  await importMain();
});
afterEach(() => {
  live.workspaceUpdates = [];
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("what a build's backend and demo settings open", () => {
  it.each([CONVEX_URL, ""])(
    "opens the demo without sign-in when the build forces it (backend %j)",
    async (convexUrl) => {
      await startBuild({ convexUrl, demoMode: true });
      expect(opened()).toContain("Workspace open");
      expect(live.workspace.initialize).toHaveBeenCalledWith("demo", true);
    },
  );

  it.each([{ dev: true }, { allowDemo: true }])(
    "opens the demo a tab chose when the build offers it (%j)",
    async (build) => {
      await startBuild({ convexUrl: CONVEX_URL, ...build });
      sessionStorage.setItem(DEMO_TAB_KEY, "true");
      expect(opened()).toContain("Workspace open");
      expect(live.workspace.initialize).toHaveBeenCalledWith("demo", true);
    },
  );

  it("remembers for this tab that the demo was chosen beside sign-in", async () => {
    await startBuild({ convexUrl: CONVEX_URL, allowDemo: true });
    expect(opened()).toContain("Explore the local demo");
    live.onDemo!();
    expect(sessionStorage.getItem(DEMO_TAB_KEY)).toBe("true");
    expect(opened()).toContain("Workspace open");
  });

  it("ignores a tab's demo choice and offers no demo when the build has none", async () => {
    await startBuild({ convexUrl: CONVEX_URL });
    sessionStorage.setItem(DEMO_TAB_KEY, "true");
    const markup = opened();
    expect(markup).toContain("Welcome back.");
    expect(markup).not.toContain("Explore the local demo");
  });

  it.each([{ dev: true }, { allowDemo: true, convexUrl: "" }])(
    "welcomes with the demo when the build has no backend (%j)",
    async (build) => {
      await startBuild(build);
      const markup = opened();
      expect(markup).toContain("Connect your Convex backend");
      expect(markup).toContain("Explore the local demo");
    },
  );

  it.each([undefined, ""])(
    "reports a configuration error with neither a backend nor the demo (backend %j)",
    async (convexUrl) => {
      await startBuild({ convexUrl });
      expect(opened()).toContain("Configuration error");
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

  // Characterizes current behaviour: the forced demo never opens the backend,
  // and the client connects only on first use.
  it("still makes the backend's client when the build forces the demo", async () => {
    await startBuild({ convexUrl: CONVEX_URL, demoMode: true });
    expect(live.clientsMade).toBe(1);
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
  return renderToStaticMarkup(live.root!);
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

// The build-time switches start-up reads; Vitest's own DEV is true.
async function startBuild(build: {
  dev?: boolean;
  convexUrl?: string;
  demoMode?: boolean;
  allowDemo?: boolean;
}) {
  vi.stubEnv("DEV", build.dev ?? false);
  vi.stubEnv("VITE_CONVEX_URL", build.convexUrl);
  vi.stubEnv("VITE_DEMO_MODE", String(build.demoMode ?? false));
  vi.stubEnv("VITE_ALLOW_DEMO", String(build.allowDemo ?? false));
  await importMain();
}

async function importMain() {
  live.clientsMade = 0;
  vi.resetModules();
  await import("./main");
}

function snapshot(userId: string) {
  return {
    user: { id: userId, active: true },
    authenticatedAt: SIGNED_IN_AT,
  };
}

function stubBrowser() {
  const storage = new MemoryStorage();
  storage.setItem(TOKEN_KEY, "token");
  storage.setItem(OTHER_BACKEND_TOKEN_KEY, "other token");
  storage.setItem("other-key", "kept");
  vi.stubGlobal("localStorage", storage);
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
