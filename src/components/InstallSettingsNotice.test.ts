/**
 * Responsibility: Pins the install settings notice: each state's words, when
 *   Reload now shows and what it asks for, the held counts and exports, the
 *   administrator's move after an export, and the start's reason kept.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/InstallSettingsNotice.tsx, react-dom/server,
 *   src/data/demo.ts (seed), src/domain/installConfig.ts.
 *
 * Server rendering runs no handlers, so the JSX runtime mock keeps each
 * button's click handler by its text or label.
 */
// @vitest-environment node
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { demoSnapshot } from "../data/demo";
import { installConfigSchema } from "../domain/installConfig";

const ui = vi.hoisted(() => ({
  workspace: {} as Record<string, unknown>,
  clicks: new Map<string, () => unknown>(),
  downloads: [] as { name: string; text: string }[],
  report: null as null | {
    stranded: ReadonlyMap<string, number>;
    strandedFlights: ReadonlyMap<string, number>;
  },
  flights: new Map<string, number>() as ReadonlyMap<string, number>,
  flightCountFails: false,
  reload: vi.fn(),
  takeUnfinished: vi.fn(),
}));
vi.mock("react/jsx-dev-runtime", async (original) => {
  const runtime = await original<typeof import("react/jsx-dev-runtime")>();
  const textOf = (node: unknown): string => {
    if (typeof node === "string" || typeof node === "number")
      return String(node);
    return Array.isArray(node) ? node.map(textOf).join("") : "";
  };
  const jsxDEV: typeof runtime.jsxDEV = (type, props, ...rest) => {
    const { onClick, children, ...attributes } = props as {
      onClick?: () => unknown;
      children?: unknown;
      "aria-label"?: string;
    };
    const name = attributes["aria-label"] ?? textOf(children).trim();
    if (typeof type === "string" && onClick) ui.clicks.set(name, onClick);
    return runtime.jsxDEV(type, props, ...rest);
  };
  return { ...runtime, jsxDEV };
});
vi.mock("../data/store", () => ({ useWorkspace: () => ui.workspace }));
vi.mock("./ui", async (original) => ({
  ...(await original<typeof import("./ui")>()),
  download: (name: string, text: string) => ui.downloads.push({ name, text }),
}));
vi.mock("./installReload", () => ({
  reloadForInstallChange: ui.reload,
  takeUnfinishedReload: ui.takeUnfinished,
}));
vi.mock("./StrandedWork", () => ({
  StrandedNotice: () => "STRANDED NOTICE",
  useStrandedReport: () => ui.report,
}));
vi.mock("../data/installConfig", async (original) => {
  const actual = await original<typeof import("../data/installConfig")>();
  const openFlightSessions = () => {
    if (ui.flightCountFails) throw new DOMException("Blocked", "SecurityError");
    return ui.flights;
  };
  return {
    ...actual,
    defaultInstallConfigDeps: {
      ...actual.defaultInstallConfigDeps,
      openFlightSessions,
    },
  };
});

const ACTIVE_NAMESPACE = "live:https://old.convex.cloud";
const PILOT = "demo-pilot";
const ADMIN = "demo-admin";
const NEW_BACKEND = installConfigSchema.parse({
  schemaVersion: 1,
  convexUrl: "https://ops.example.org",
});
const NEW_DSN = installConfigSchema.parse({
  schemaVersion: 1,
  convexUrl: "https://old.convex.cloud",
  sentryDsn: "https://key@o1.ingest.sentry.io/2",
});
const backendChange = { next: NEW_BACKEND, namespaceChange: true };

const READY = "This install&#x27;s settings changed. Reload to apply.";
const WINDOWS =
  "Save any open form first. Other open windows of the app reload too, or pause until you reload them.";
const OFFLINE =
  "This install&#x27;s settings changed. Connect to the internet, then reload to apply.";
const HELD =
  "This install&#x27;s settings changed. They take effect once the entries and photos waiting on this device have synced; until then this device keeps syncing to the current server.";
const UNFINISHED =
  "The newest version of the app was still installing, or couldn&#x27;t be checked. Press Reload now again to apply the settings.";
const EXPORT_OWN = "Export my pending entries";
const EXPORT_ALL = "Export all pending entries on this device";
const MOVE = "Move to the new settings anyway";

let notice: typeof import("./InstallSettingsNotice");

const entry = (uuid: string, authorId: string) => ({
  operation: {
    kind: "discrepancy" as const,
    uuid,
    authorId,
    aircraftUuid: "demo-206",
    description: "Oil leak",
  },
  queuedAt: 1,
});
const photo = (key: string, authorId: string) => ({ key, authorId });

function signIn(id: string, isAdmin: boolean, overrides = {}) {
  const snapshot = demoSnapshot();
  ui.workspace = {
    snapshot: { ...snapshot, user: { ...snapshot.user, id, isAdmin } },
    namespace: ACTIVE_NAMESPACE,
    queue: [],
    pendingPhotos: [],
    online: true,
    connected: true,
    ...overrides,
  };
}

function render() {
  ui.clicks.clear();
  return renderToStaticMarkup(h(notice.InstallSettingsNotice)).replace(
    /<!-- -->/g,
    "",
  );
}

function click(name: string) {
  const handler = ui.clicks.get(name);
  if (handler === undefined) throw new Error(`No control named ${name}`);
  return handler();
}

beforeEach(async () => {
  vi.resetModules();
  ui.downloads = [];
  ui.report = null;
  ui.flights = new Map();
  ui.flightCountFails = false;
  ui.reload.mockReset().mockReturnValue(new Promise(() => {}));
  ui.takeUnfinished.mockReset().mockReturnValue(false);
  signIn(PILOT, false);
  notice = await import("./InstallSettingsNotice");
});

describe("when it shows", () => {
  it("shows only the earlier-server notice until a change is offered, and again once withdrawn", () => {
    expect(render()).toBe("STRANDED NOTICE");
    notice.offerInstallRestart(backendChange);
    expect(render()).toContain(READY);
    notice.withdrawInstallRestart();
    expect(render()).toBe("STRANDED NOTICE");
  });

  it("puts the earlier-server notice after this one", () => {
    notice.offerInstallRestart(backendChange);
    const html = render();
    expect(html).toContain('role="status"');
    expect(html.indexOf(READY)).toBeLessThan(html.indexOf("STRANDED NOTICE"));
  });
});

describe("ready", () => {
  it("offers Reload now for a change on the same backend, offline too, and says what it does", () => {
    signIn(PILOT, false, { online: false, connected: false });
    notice.offerInstallRestart({ next: NEW_DSN, namespaceChange: false });
    const html = render();
    expect(html).toContain(READY);
    expect(html).toContain(WINDOWS);
    expect(html).toContain(">Reload now</button>");
    expect(html).not.toContain(UNFINISHED);
  });

  it("offers Reload now for a new backend once connected with nothing waiting", () => {
    notice.offerInstallRestart(backendChange);
    const html = render();
    expect(html).toContain(READY);
    expect(html).toContain(WINDOWS);
    expect(html).not.toContain(EXPORT_ALL);
  });

  it("asks Reload now to adopt the change it shows, then waits disabled", () => {
    notice.offerInstallRestart(backendChange);
    render();
    click("Reload now");

    expect(ui.reload).toHaveBeenCalledWith(NEW_BACKEND, {
      namespaceChange: true,
      override: false,
    });
    expect(render()).toContain('disabled="">Reloading…</button>');
  });

  it("passes on a change that keeps the backend as such", () => {
    notice.offerInstallRestart({ next: NEW_DSN, namespaceChange: false });
    render();
    click("Reload now");
    expect(ui.reload).toHaveBeenCalledWith(NEW_DSN, {
      namespaceChange: false,
      override: false,
    });
  });
});

describe("offline", () => {
  it.each([
    ["no network", { online: false, connected: true }],
    ["no connection to the server", { online: true, connected: false }],
  ])("asks for a connection before a new backend, with %s", (_, state) => {
    signIn(PILOT, false, state);
    notice.offerInstallRestart(backendChange);
    const html = render();
    expect(html).toContain(OFFLINE);
    expect(html).not.toContain("<button");
  });

  it("goes by the connection now, not the one the start had", () => {
    notice.offerInstallRestart({ ...backendChange, reason: "offline" });
    expect(render()).toContain(READY);
  });
});

describe("held", () => {
  it("counts the user's and other people's entries and photos, with the user's export", () => {
    signIn(PILOT, false, {
      queue: [entry("mine", PILOT), entry("theirs", ADMIN)],
      pendingPhotos: [photo("f1:a", ADMIN)],
    });
    notice.offerInstallRestart(backendChange);
    const html = render();
    expect(html).toContain(HELD);
    expect(html).toContain("Yours: 1. Other people&#x27;s: 2.");
    expect(html).toContain(EXPORT_OWN);
    expect(html).not.toContain("Reload now");
    expect(html).not.toContain(EXPORT_ALL);
  });

  it("leaves out Export my pending entries when none of the user's own entries wait", () => {
    signIn(PILOT, false, {
      queue: [entry("theirs", ADMIN)],
      pendingPhotos: [photo("f1:a", PILOT)],
    });
    notice.offerInstallRestart(backendChange);
    const html = render();
    expect(html).toContain("Yours: 1. Other people&#x27;s: 1.");
    expect(html).not.toContain(EXPORT_OWN);
  });

  it("saves the user's own entries from Export my pending entries", () => {
    signIn(PILOT, false, {
      queue: [entry("mine", PILOT), entry("theirs", ADMIN)],
    });
    notice.offerInstallRestart(backendChange);
    render();
    click(EXPORT_OWN);
    expect(ui.downloads.map((d) => d.name)).toEqual(["pending-entries.json"]);
    expect(JSON.parse(ui.downloads[0].text)).toEqual([entry("mine", PILOT)]);
  });

  it("goes back to Reload now once everything has synced", () => {
    signIn(PILOT, false, { queue: [entry("mine", PILOT)] });
    notice.offerInstallRestart({ ...backendChange, reason: "unsynced" });
    expect(render()).toContain(HELD);
    signIn(PILOT, false, { queue: [] });
    expect(render()).toContain(READY);
  });

  it("holds for work the start found under no known server, so Reload now never loops", () => {
    ui.report = {
      stranded: new Map([["?", 2]]),
      strandedFlights: new Map(),
    };
    notice.offerInstallRestart({ ...backendChange, reason: "unsynced" });
    const html = render();
    expect(html).toContain(HELD);
    expect(html).toContain("Yours: 0. Other people&#x27;s: 2.");
    expect(html).not.toContain("Reload now");
  });

  it("holds while a flight started on this device is still open, and points to an administrator", () => {
    ui.flights = new Map([
      [ACTIVE_NAMESPACE, 1],
      ["live:https://elsewhere.convex.cloud", 3],
    ]);
    notice.offerInstallRestart({ ...backendChange, reason: "open-flight" });
    const html = render();
    expect(html).toContain(
      "This install&#x27;s settings changed. They take effect once every flight started on this device has ended.",
    );
    expect(html).toContain(
      "Open flights on this device: 1. End each one with End flight. If you can&#x27;t find one, ask an administrator.",
    );
    expect(html).not.toContain(HELD);
    expect(html).not.toContain("Reload now");
  });

  it("names open flights beside waiting entries", () => {
    signIn(PILOT, false, { queue: [entry("mine", PILOT)] });
    ui.flights = new Map([[ACTIVE_NAMESPACE, 2]]);
    notice.offerInstallRestart(backendChange);
    const html = render();
    expect(html).toContain(HELD);
    expect(html).toContain("Open flights on this device: 2.");
  });
});

describe("a system administrator's way out", () => {
  beforeEach(() => {
    signIn(ADMIN, true, {
      queue: [entry("mine", ADMIN), entry("theirs", PILOT)],
    });
    notice.offerInstallRestart(backendChange);
  });

  it("offers the export of every author's entries to administrators only", () => {
    expect(render()).toContain(EXPORT_ALL);
    signIn(PILOT, false, { queue: [entry("theirs", PILOT)] });
    expect(render()).not.toContain(EXPORT_ALL);
  });

  it("offers to move anyway only after that export in this page load", async () => {
    expect(render()).not.toContain(MOVE);
    click(EXPORT_ALL);
    expect(ui.downloads.map((d) => d.name)).toEqual([
      "all-pending-entries.json",
    ]);
    expect(
      JSON.parse(ui.downloads[0].text).map(
        (q: ReturnType<typeof entry>) => q.operation.uuid,
      ),
    ).toEqual(["mine", "theirs"]);

    const html = render();
    expect(html).toContain(MOVE);
    expect(html).toContain(
      "Anything still waiting stays on this device, in the Sync center.",
    );
    expect(html).toContain(WINDOWS);

    vi.resetModules();
    notice = await import("./InstallSettingsNotice");
    notice.offerInstallRestart(backendChange);
    expect(render()).not.toContain(MOVE);
  });

  it("moves with the override, then waits disabled", () => {
    render();
    click(EXPORT_ALL);
    render();
    click(MOVE);
    expect(ui.reload).toHaveBeenCalledWith(NEW_BACKEND, {
      namespaceChange: true,
      override: true,
    });
    expect(render()).toMatch(/disabled="">Move to the new settings anyway/);
  });

  it("asks for a new export once an entry is saved after it", () => {
    render();
    click(EXPORT_ALL);
    signIn(ADMIN, true, {
      queue: [
        entry("mine", ADMIN),
        entry("theirs", PILOT),
        entry("later", PILOT),
      ],
    });
    expect(render()).not.toContain(MOVE);
    click(EXPORT_ALL);
    expect(render()).toContain(MOVE);
  });

  it("never offers the move to someone else who signs in on this page", () => {
    render();
    click(EXPORT_ALL);
    signIn(PILOT, false, {
      queue: [entry("mine", ADMIN), entry("theirs", PILOT)],
    });
    expect(render()).not.toContain(MOVE);
  });

  it("never offers the move while offline", () => {
    render();
    click(EXPORT_ALL);
    signIn(ADMIN, true, { online: false, queue: [entry("mine", ADMIN)] });
    const html = render();
    expect(html).toContain(OFFLINE);
    expect(html).not.toContain(MOVE);
  });
});

describe("the start's reason", () => {
  it("asks to close other windows when the start could not count what waits", () => {
    notice.offerInstallRestart({ ...backendChange, reason: "count-timeout" });
    const html = render();
    expect(html).toContain(
      "This install&#x27;s settings changed, but this device couldn&#x27;t check what&#x27;s waiting to sync. Close the app&#x27;s other windows, then reload to apply.",
    );
    expect(html).toContain(">Reload now</button>");
  });

  it("says the same when open flights cannot be counted now", () => {
    ui.flightCountFails = true;
    notice.offerInstallRestart(backendChange);
    expect(render()).toContain("couldn&#x27;t check what&#x27;s waiting");
  });

  it("offers an administrator the export and the move when nothing could be counted", () => {
    signIn(ADMIN, true);
    notice.offerInstallRestart({ ...backendChange, reason: "count-timeout" });
    render();
    click(EXPORT_ALL);
    expect(render()).toContain(MOVE);
  });

  it.each([true, false])(
    "says when the device could not save the settings (backend change: %s)",
    (namespaceChange) => {
      signIn(PILOT, false, { online: false });
      notice.offerInstallRestart({
        next: NEW_BACKEND,
        namespaceChange,
        reason: "cannot-store",
      });
      const html = render();
      expect(html).toContain(
        "This install&#x27;s settings changed, but this device couldn&#x27;t save them. Check that the browser lets this app save data, then reload to apply.",
      );
      expect(html).toContain(">Reload now</button>");
    },
  );

  it("keeps it when a refresh offers the same change again, and drops it for a new one", () => {
    notice.offerInstallRestart({ ...backendChange, reason: "count-timeout" });
    notice.offerInstallRestart({ ...backendChange });
    expect(render()).toContain("couldn&#x27;t check");

    notice.offerInstallRestart({
      next: { ...NEW_BACKEND, convexUrl: "https://ops2.example.org" },
      namespaceChange: true,
    });
    expect(render()).not.toContain("couldn&#x27;t check");
    expect(render()).toContain(READY);
  });
});

describe("after an unfinished Reload now", () => {
  it("says one more press applies the settings, reading the mark once per page load", () => {
    ui.takeUnfinished.mockReturnValue(true);
    notice.offerInstallRestart({ ...backendChange, reason: "not-requested" });
    const html = render();
    expect(html).toContain(UNFINISHED);
    expect(html.indexOf(READY)).toBeLessThan(html.indexOf(UNFINISHED));

    notice.offerInstallRestart({ ...backendChange, reason: "not-requested" });
    expect(ui.takeUnfinished).toHaveBeenCalledTimes(1);
    expect(render()).not.toContain(UNFINISHED);
  });

  it("never reads the mark for a change a refresh found", () => {
    ui.takeUnfinished.mockReturnValue(true);
    notice.offerInstallRestart(backendChange);
    expect(ui.takeUnfinished).not.toHaveBeenCalled();
    expect(render()).not.toContain(UNFINISHED);
  });

  it("drops the line once a refresh offers a newer change", () => {
    ui.takeUnfinished.mockReturnValue(true);
    notice.offerInstallRestart({ ...backendChange, reason: "not-requested" });
    notice.offerInstallRestart({
      next: { ...NEW_BACKEND, convexUrl: "https://ops2.example.org" },
      namespaceChange: true,
    });
    expect(render()).not.toContain(UNFINISHED);
  });
});
