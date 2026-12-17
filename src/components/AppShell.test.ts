/**
 * Responsibility: Pins who reaches which screen through the app shell, the
 *   desktop menu's buttons, panels and counts, the account panel, the
 *   screen title, the footer, the Log flight button and its logbook-photo
 *   notice, and the Ask AI button every role has on the top bar, whose
 *   sidebar state is held around both bars.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/AppShell.tsx, MainMenu.tsx, AccountMenu.tsx,
 *   shellData.ts, src/data/demo.ts (demoSnapshot),
 *   tests/fixtures/menuRoles.ts, react-dom/server.
 */
// @vitest-environment node
import { createElement, type ComponentProps, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { demoSnapshot } from "../data/demo";
import type { Snapshot } from "../domain/model";
import {
  MENU_ROLES,
  REACHABLE_SCREENS,
  roleSnapshot,
} from "../../tests/fixtures/menuRoles";
import { AccountPanel } from "./AccountMenu";
import { AppShell, ShellFlightLog, useShellTitle } from "./AppShell";
import type { FlightForm } from "./FlightForm";
import { MenuPanel } from "./MainMenu";
import type { Presence } from "./presence";
import { navGroups, useNavigation } from "./shellData";

const view = { path: "/", routeId: "/", breakpoint: "desktop", unread: 0 };
vi.mock("@tanstack/react-router", () => ({
  rootRouteId: "__root__",
  useRouterState: (o: { select: (r: object) => string }) =>
    o.select({
      location: { pathname: view.path },
      matches: [{ routeId: "__root__" }, { routeId: view.routeId }],
    }),
  Link: (props: {
    to: string;
    className?: string;
    "aria-labelledby"?: string;
    children: ReactNode | ((state: { isActive: boolean }) => ReactNode);
  }) =>
    createElement(
      "a",
      {
        href: props.to,
        className: props.className,
        "aria-labelledby": props["aria-labelledby"],
      },
      typeof props.children === "function"
        ? props.children({ isActive: false })
        : props.children,
    ),
}));
vi.mock("./design", async (original) => ({
  ...(await original<typeof import("./design")>()),
  useBreakpoint: () => view.breakpoint,
}));
// Marks where the shell puts the host that holds the Ask AI sidebar's state.
vi.mock("./AskAI", async (original) => {
  const real = await original<typeof import("./AskAI")>();
  return {
    ...real,
    AskAIHost: (props: ComponentProps<typeof real.AskAIHost>) =>
      createElement(
        "div",
        { "data-ask-ai-host": "" },
        createElement(real.AskAIHost, props),
      ),
  };
});
vi.mock("./Alerts", () => ({
  AlertBell: () => null,
  useUnreadAlertCount: () => view.unread,
}));
vi.mock("./UserProfile", () => ({ MyCertifications: () => null }));
const flightForm = vi.hoisted(() => ({
  props: null as null | ComponentProps<typeof FlightForm>,
}));
vi.mock("./FlightForm", () => ({
  FlightForm: (props: ComponentProps<typeof FlightForm>) => {
    flightForm.props = props;
    return null;
  },
}));
const base = demoSnapshot();
const workspace = {
  snapshot: base as Snapshot,
  online: true,
  connected: true,
  demo: false,
  offlineReady: false,
  queue: [] as unknown[],
  pendingPhotos: [] as unknown[],
};
const shell = vi.hoisted(() => ({ appName: undefined as string | undefined }));
vi.mock("./installBranding", async (original) => {
  const real = await original<typeof import("./installBranding")>();
  return {
    ...real,
    useInstallAppName: () => shell.appName ?? real.useInstallAppName(),
  };
});
vi.mock("../data/store", () => ({
  useWorkspace: Object.assign(
    (select?: (w: typeof workspace) => unknown) =>
      select ? select(workspace) : workspace,
    { getState: () => workspace },
  ),
  previewDemoOwner: async () => {},
}));

const owners = {
  id: "owners",
  name: "Owners",
  programUuid: base.programs![0].uuid,
  permissions: ["read"],
  owner: true,
  aircraftIds: [base.aircraft[0].uuid],
};
const mechanics = {
  ...owners,
  id: "mechanics",
  owner: false,
  permissions: ["read", "maintenance"],
};
const retiredBoard = {
  ...owners,
  id: "retired-board",
  owner: false,
  board: true,
};
const asUser = (
  id: "admin" | "pilot" | "owner" | "mechanic" | "retiredBoard" | "noGroup",
): Snapshot => {
  if (id === "admin") return base;
  const pilot = base.members[1];
  if (id === "pilot") return { ...base, user: { ...pilot } } as Snapshot;
  const groupIds = {
    owner: ["owners"],
    mechanic: ["mechanics"],
    retiredBoard: ["retired-board"],
    noGroup: [],
  }[id];
  const user = { ...pilot, groupIds };
  const groups = [...base.groups, owners, mechanics, retiredBoard];
  return { ...base, groups, user } as Snapshot;
};
// The screen is passed as a child; the props type still names it.
const SHELL_PROPS = { exit: () => {} } as ComponentProps<typeof AppShell>;
const render = (s: Snapshot = base) => {
  workspace.snapshot = s;
  return renderToStaticMarkup(createElement(AppShell, SHELL_PROPS, "Screen"));
};
// The title the shell gives the document for the current address.
function Title() {
  return useShellTitle(useNavigation());
}
const title = (s: Snapshot = base) => {
  workspace.snapshot = s;
  return renderToStaticMarkup(createElement(Title));
};
const noCount = () => 0;
// Every group's panel as if opened, after the Overview link the bar shows.
function OpenPanels({ count = noCount }: { count?: (path: string) => number }) {
  return navGroups(useNavigation()).map((group) =>
    createElement(MenuPanel, { key: group.key, group, count, onClose() {} }),
  );
}
const renderPanels = (s: Snapshot, count?: (path: string) => number) => {
  workspace.snapshot = s;
  return renderToStaticMarkup(createElement(OpenPanels, { count }));
};
// A panel as a browser shows it once its overlay has been closed.
const CLOSING: Presence = {
  mounted: true,
  closing: true,
  generation: 0,
  exitProps: { inert: true, "aria-hidden": true, onAnimationEnd() {} },
};
type PanelType = (props: {
  presence?: Presence;
}) => ReturnType<typeof createElement>;
function FirstMenuPanel({ presence }: { presence?: Presence }) {
  const [group] = navGroups(useNavigation());
  return createElement(MenuPanel, {
    group,
    count: noCount,
    onClose() {},
    presence,
  });
}
function SignedInAccountPanel({ presence }: { presence?: Presence }) {
  return createElement(AccountPanel, { exit() {}, presence });
}
const PANELS: [PanelType, "menu" | "account"][] = [
  [FirstMenuPanel, "menu"],
  [SignedInAccountPanel, "account"],
];
const hrefs = (html: string) =>
  [...html.matchAll(/<a href="([^"]+)"/g)].map((m) => m[1]);
const names = (html: string) =>
  [...html.matchAll(/<span class="menu-link-name"[^>]*>([^<]+)</g)].map((m) =>
    m[1].replace("&amp;", "&"),
  );
const tabNames = (html: string) =>
  [...html.matchAll(/class="menu-tab[^>]*>.*?<span>([^<]+)<\/span>/g)].map(
    (m) => m[1],
  );
// The desktop menu in reading order: Overview, then each panel's screens.
const menu = (s: Snapshot) => [
  ...hrefs(render(s).match(/<nav aria-label="Main".*?<\/nav>/)?.[0] ?? ""),
  ...hrefs(renderPanels(s)),
];
const tabs = (s: Snapshot) =>
  hrefs(render(s).match(/<nav class="tabbar".*?<\/nav>/)?.[0] ?? "");

describe("AppShell", () => {
  afterEach(() => {
    Object.assign(view, {
      path: "/",
      routeId: "/",
      breakpoint: "desktop",
      unread: 0,
    });
    shell.appName = undefined;
    workspace.online = true;
    workspace.offlineReady = false;
  });

  it("lets each role reach exactly its recorded screens from the desktop menu", () => {
    for (const role of MENU_ROLES) {
      const shown = menu(roleSnapshot(role));
      expect([role, [...shown].sort()]).toEqual([
        role,
        [...REACHABLE_SCREENS[role]].sort(),
      ]);
      expect(new Set(shown).size).toBe(shown.length);
    }
  });

  it("puts only menu screens on the phone tab bar", () => {
    view.breakpoint = "phone";
    for (const role of MENU_ROLES)
      for (const path of tabs(roleSnapshot(role)))
        expect([role, REACHABLE_SCREENS[role]]).toEqual([
          role,
          expect.arrayContaining([path]),
        ]);
    expect(tabs(roleSnapshot("pilot"))).toEqual(["/", "/flights"]);
    expect(tabs(roleSnapshot("mechanic"))).toEqual([
      "/",
      "/flights",
      "/inspections",
    ]);
  });

  it("shows Overview and a button per group on the desktop bar, and no screen of a closed panel", () => {
    const bar = render(asUser("admin"));
    expect(tabNames(bar)).toEqual(["Overview", "Fly", "Maintain", "Manage"]);
    expect(bar).toContain(
      'id="menu-tab-fly" class="menu-tab" aria-expanded="false">',
    );
    expect(bar).not.toContain("menu-link");
    expect(bar).not.toContain("menu-panel-title");
  });

  it("gives tablets the desktop bar's menu and account button", () => {
    view.breakpoint = "tablet";
    expect(tabNames(render())).toEqual([
      "Overview",
      "Fly",
      "Maintain",
      "Manage",
    ]);
    expect(render()).toContain(`aria-label="Account: ${base.user.name} (AM)"`);
  });

  it("leaves out the button of a group with no screen to show", () => {
    expect(tabNames(render(asUser("owner")))).toEqual(["Overview", "Manage"]);
    expect(tabNames(render(asUser("retiredBoard")))).toEqual(
      tabNames(render(asUser("noGroup"))),
    );
    expect(tabNames(render(asUser("pilot")))).toEqual([
      "Overview",
      "Fly",
      "Manage",
    ]);
  });

  it("lays a panel out in named columns, each screen by its name only", () => {
    const panels = renderPanels(asUser("admin"));
    const columns = [...panels.matchAll(/menu-column-title"[^>]*>([^<]+)</g)];
    expect(columns.map((m) => m[1])).toEqual([
      "Plan",
      "Record",
      "Due and planned",
      "Work",
      "Parts",
      "Fleet and people",
      "Purchasing",
      "Records",
      "This device",
    ]);
    expect(panels).toContain('aria-label="Close menu"');
    expect(panels).toMatch(/menu-link-name"[^>]*>Flight log<\/span><\/span>/);
  });

  it("keeps purchasing, costs and administration links for program administrators", () => {
    const admin = names(renderPanels(asUser("admin")));
    for (const link of ["Inventory", "Vendors", "Purchase orders", "Costs"])
      expect(admin).toContain(link);
    const shown = names(renderPanels(asUser("mechanic")));
    expect(shown).toContain("Work orders");
    for (const link of ["Purchase orders", "Costs"])
      expect(shown).not.toContain(link);
  });

  it("gives members with maintenance permission the Inventory and Vendors links, and no one else", () => {
    const mechanic = names(renderPanels(asUser("mechanic")));
    expect(mechanic).toContain("Inventory");
    expect(mechanic).toContain("Vendors");
    for (const role of ["pilot", "owner", "retiredBoard", "noGroup"] as const) {
      const shown = names(renderPanels(asUser(role)));
      expect(shown).not.toContain("Inventory");
      expect(shown).not.toContain("Vendors");
    }
  });

  it("shows pilots only pilot navigation, and owners only the overview, with the Glossary for both", () => {
    const pilot = names(renderPanels(asUser("pilot")));
    expect(pilot).toContain("Flight log");
    expect(pilot).not.toContain("Work orders");
    expect(pilot).not.toContain("Administration");
    expect(pilot.slice(-3)).toEqual(["Glossary", "Sync center", "Settings"]);
    expect(names(renderPanels(asUser("owner")))).toEqual(["Glossary"]);
  });

  it("counts unread alerts and waiting entries on their links, as 99+ above 99", () => {
    const counts = (path: string) =>
      ({ "/alerts": 120, "/sync": 2 })[path] ?? 0;
    const panels = renderPanels(asUser("admin"), counts);
    expect(panels).toMatch(/<span class="nav-count"[^>]*>99\+<\/span>/);
    expect(panels).toMatch(/<span class="nav-count"[^>]*>2<\/span>/);
    expect(panels.match(/nav-count/g)).toHaveLength(2);
  });

  it("names a counted link by its screen and its count", () => {
    const panels = renderPanels(asUser("admin"), (path) =>
      path === "/alerts" ? 3 : 0,
    );
    const alerts = panels.match(/<a href="\/alerts"[^>]*>/)?.[0] ?? "";
    const [nameId, countId] = (
      alerts.match(/aria-labelledby="([^"]+)"/)?.[1] ?? ""
    ).split(" ");
    expect(panels).toContain(`id="${nameId}">Alerts<`);
    expect(panels).toContain(`id="${countId}">3<`);
  });

  it("marks the group that holds the screen being shown", () => {
    view.path = "/work-orders/abc";
    const current = render().match(/<button[^>]*aria-current="true"[^>]*>/g);
    expect(current).toHaveLength(1);
    expect(current?.[0]).toContain('id="menu-tab-maintain"');
  });

  it("links the install's whole name, emoji included, to the overview", () => {
    shell.appName = "\u{1F6E9} Skyline";
    for (const breakpoint of ["desktop", "phone"]) {
      view.breakpoint = breakpoint;
      expect(render()).toMatch(
        /<a href="\/"[^>]*><span class="ds-wordmark[^"]*topbar-wordmark">\u{1F6E9} Skyline<\/span><\/a>/u,
      );
    }
  });

  it("says Connected, Ready offline once cached, and Offline in words", () => {
    const connection = () =>
      render()
        .match(/<span class="connection [^"]*" title="([^"]+)"/)
        ?.slice(1);
    expect(connection()).toEqual(["Connected"]);
    workspace.offlineReady = true;
    expect(connection()).toEqual(["Connected · Ready offline"]);
    workspace.online = false;
    expect(render()).toContain('class="connection offline" title="Offline"');
    expect(render()).toContain('<span class="connection-label">Offline</span>');
  });

  it("titles nested screens by their section, unknown ones Page not found, and reduced views by their name", () => {
    view.path = "/manuals/abc";
    expect(title()).toBe("Reference library");
    view.path = "/aircraft/setup/abc";
    expect(title()).toBe("Set up an aircraft");
    view.path = "/nowhere";
    view.routeId = "__root__";
    expect(title()).toBe("Page not found");
    view.path = "/settings";
    view.routeId = "/settings";
    expect(title(asUser("owner"))).toBe("Owner portal");
    view.path = "/glossary";
    view.routeId = "/glossary";
    expect(title(asUser("owner"))).toBe("Glossary");
  });

  it("titles About these records the same for every view, and links it from the footer", () => {
    view.path = "/about";
    view.routeId = "/about";
    for (const role of ["admin", "pilot", "owner", "retiredBoard"] as const) {
      expect(title(asUser(role))).toBe("About these records");
      expect(render(asUser(role))).toMatch(
        /<footer class="app-footer">.*<a href="\/about" class="standalone-link">About these records<\/a>/,
      );
    }
  });

  it("titles the privacy notice and terms of use pages the same for every view", () => {
    const pages = [
      ["/privacy", "Privacy notice"],
      ["/terms", "Terms of use"],
    ];
    for (const [path, name] of pages)
      for (const role of ["admin", "pilot", "owner", "retiredBoard"] as const) {
        view.path = path;
        view.routeId = path;
        expect(title(asUser(role))).toBe(name);
      }
  });

  it("shows no keyboard shortcut hint in the footer", () => {
    expect(render()).not.toMatch(/shortcut/i);
  });

  it("labels the account panel's profile with the role Settings shows", () => {
    const panel = (s: Snapshot) => {
      workspace.snapshot = s;
      return renderToStaticMarkup(createElement(AccountPanel, { exit() {} }));
    };
    expect(panel(asUser("admin"))).toContain(
      "<small>System administrator</small>",
    );
    expect(panel(asUser("mechanic"))).toContain("<small>Mechanic</small>");
    expect(panel(asUser("mechanic"))).toContain('href="/settings"');
    expect(panel(asUser("owner"))).not.toContain('href="/settings"');
    expect(panel(asUser("owner"))).toContain(
      "Other changes: ask an administrator.",
    );
  });

  it("offers Log flight at every width only to those who may log a flight", () => {
    for (const breakpoint of ["desktop", "tablet", "phone"]) {
      view.breakpoint = breakpoint;
      expect(render(asUser("pilot"))).toContain("Log flight");
      expect(render(asUser("owner"))).not.toContain("Log flight");
    }
  });

  it("puts one Ask AI button on the top bar at every width, for every role", () => {
    for (const breakpoint of ["desktop", "tablet", "phone"]) {
      view.breakpoint = breakpoint;
      for (const role of MENU_ROLES) {
        const html = render(roleSnapshot(role));
        expect([breakpoint, role, html.match(/aria-label="Ask AI"/g)]).toEqual([
          breakpoint,
          role,
          ['aria-label="Ask AI"'],
        ]);
      }
    }
  });

  it("holds the Ask AI sidebar's state around both top bars, so crossing 760px keeps it", () => {
    // A state held in either bar would be lost when the shell swaps them.
    for (const breakpoint of ["desktop", "tablet", "phone"]) {
      view.breakpoint = breakpoint;
      const html = render();
      expect([breakpoint, html.match(/data-ask-ai-host/g)]).toEqual([
        breakpoint,
        ["data-ask-ai-host"],
      ]);
      expect(html).toMatch(
        /^<div data-ask-ai-host=""><div class="app-layout [a-z]+">.*<header class="topbar">.*<\/header>.*<\/div><\/div>$/s,
      );
    }
  });

  it("marks a menu or account panel closing, inert and hidden while its exit plays", () => {
    workspace.snapshot = base;
    const tag = (panel: PanelType, presence?: Presence) =>
      renderToStaticMarkup(createElement(panel, { presence })).match(
        /^<div[^>]*>/,
      )?.[0];
    for (const [panel, name] of PANELS) {
      expect(tag(panel)).toContain(`class="${name}-panel"`);
      expect(tag(panel)).not.toMatch(/inert|aria-hidden/);
      const exiting = tag(panel, CLOSING);
      expect(exiting).toContain(`class="${name}-panel closing"`);
      expect(exiting).toContain('inert=""');
      expect(exiting).toContain('aria-hidden="true"');
    }
  });

  it("offers the logbook photo once for a flight saved from the shell", () => {
    const saved: ComponentProps<typeof ShellFlightLog>["saved"][] = [];
    const log = (props: Partial<ComponentProps<typeof ShellFlightLog>>) =>
      renderToStaticMarkup(
        createElement(ShellFlightLog, {
          logging: false,
          saved: null,
          onSaved: (t) => saved.push(t),
          onClose() {},
          onDismiss() {},
          ...props,
        }),
      );
    const form = () => flightForm.props;
    flightForm.props = null;
    expect(log({})).toBe("");
    expect(form()).toBeNull();
    log({ logging: true });
    form()?.onSaved?.({ uuid: "f-1", aircraftUuid: "ac-1" });
    expect(saved).toEqual([
      { aircraftUuid: "ac-1", linkedKind: "flight", linkedUuid: "f-1" },
    ]);
    const notice = log({ saved: saved[0] });
    // Its sentence follows after mount, so a static render shows the frame.
    expect(notice.match(/lp-prompt"/g)).toHaveLength(1);
    expect(notice).toContain(">Done</button>");
    expect(render(asUser("pilot"))).not.toContain("lp-prompt");
  });
});
