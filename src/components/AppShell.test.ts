/**
 * Responsibility: Pins who sees which navigation links in the app shell, the
 *   sidebar's counts and remembered groups, the top-bar title, the footer's
 *   About these records link and the phone's Log flight button.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/AppShell.tsx, src/data/demo.ts
 *   (demoSnapshot), tests/fixtures/menuRoles.ts, react-dom/server.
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
import { AppShell } from "./AppShell";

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
    children: ReactNode | ((state: { isActive: boolean }) => ReactNode);
  }) =>
    createElement(
      "a",
      { href: props.to, className: props.className },
      typeof props.children === "function"
        ? props.children({ isActive: false })
        : props.children,
    ),
}));
vi.mock("./design", async (original) => ({
  ...(await original<typeof import("./design")>()),
  useBreakpoint: () => view.breakpoint,
}));
vi.mock("./Alerts", () => ({
  AlertBell: () => null,
  useUnreadAlertCount: () => view.unread,
}));
vi.mock("./UserProfile", () => ({ MyCertifications: () => null }));
vi.mock("./FlightForm", () => ({ FlightForm: () => null }));
const base = demoSnapshot();
const workspace = {
  snapshot: base as Snapshot,
  online: true,
  connected: true,
  demo: false,
  queue: [] as unknown[],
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
const board = { ...owners, id: "board", owner: false, board: true };
const asUser = (
  id: "admin" | "pilot" | "owner" | "mechanic" | "board",
): Snapshot => {
  if (id === "admin") return base;
  const pilot = base.members[1];
  if (id === "pilot") return { ...base, user: { ...pilot } } as Snapshot;
  const groupId = { owner: "owners", mechanic: "mechanics", board: "board" }[
    id
  ];
  const user = { ...pilot, groupIds: [groupId] };
  const groups = [...base.groups, owners, mechanics, board];
  return { ...base, groups, user } as Snapshot;
};
// The screen is passed as a child; the props type still names it.
const SHELL_PROPS = { exit: () => {} } as ComponentProps<typeof AppShell>;
const render = (s: Snapshot = base) => {
  workspace.snapshot = s;
  return renderToStaticMarkup(createElement(AppShell, SHELL_PROPS, "Screen"));
};
const links = (html: string) =>
  [...html.matchAll(/<span class="nav-text">([^<]+)<\/span>/g)].map(
    (m) => m[1],
  );

describe("AppShell", () => {
  afterEach(() => {
    Object.assign(view, {
      path: "/",
      routeId: "/",
      breakpoint: "desktop",
      unread: 0,
    });
    shell.appName = undefined;
    vi.unstubAllGlobals();
  });

  // charAt(0) would split an emoji into half a surrogate pair.
  it("starts the rail with the install name's first character, whole", () => {
    view.breakpoint = "tablet";
    shell.appName = "\u{1F6E9} Skyline";
    expect(render()).toMatch(/class="rail-brand"[^>]*>\u{1F6E9}<\/a>/u);
  });

  it("lets each role reach exactly its recorded screens, in menu order", () => {
    for (const role of MENU_ROLES) {
      const html = render(roleSnapshot(role));
      const nav = html.match(/<nav aria-label="Main">(.*?)<\/nav>/)?.[1] ?? "";
      const paths = [...nav.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
      expect([role, [...new Set(paths)]]).toEqual([
        role,
        REACHABLE_SCREENS[role],
      ]);
    }
  });

  it("gives administrators every link, ending with Administration, Costs, Board view, Glossary and Settings", () => {
    const shown = links(render(asUser("admin")));
    expect(shown).toContain("Inventory");
    expect(shown.slice(-5)).toEqual([
      "Administration",
      "Costs",
      "Board view",
      "Glossary",
      "Settings",
    ]);
  });

  it("keeps inventory and purchasing links for program administrators", () => {
    const shown = links(render(asUser("mechanic")));
    expect(shown).toContain("Work orders");
    for (const link of ["Inventory", "Purchase orders", "Vendors", "Costs"])
      expect(shown).not.toContain(link);
  });

  it("shows pilots only pilot navigation, and owners only the overview, with the Glossary for both", () => {
    const pilot = links(render(asUser("pilot")));
    expect(pilot).toContain("Flight log");
    expect(pilot).not.toContain("Work orders");
    expect(pilot).not.toContain("Administration");
    expect(pilot.slice(-2)).toEqual(["Glossary", "Settings"]);
    expect(links(render(asUser("owner")))).toEqual(["Overview", "Glossary"]);
  });

  it("shows sidebar counts above 99 as 99+", () => {
    view.unread = 120;
    expect(render()).toContain('<span class="nav-count">99+</span>');
  });

  it("remembers closed sidebar groups, and opens them all after bad storage", () => {
    const closed = (stored: string) => {
      vi.stubGlobal("localStorage", { getItem: () => stored });
      return render().match(/class="nav-group closed"/g)?.length ?? 0;
    };
    expect(closed('["fly","unknown"]')).toBe(1);
    expect(closed("not json")).toBe(0);
  });

  it("titles nested screens by their section, unknown ones Page not found, and reduced views by their name", () => {
    view.breakpoint = "tablet";
    view.path = "/manuals/abc";
    expect(render()).toContain("<span>Reference library</span>");
    view.path = "/aircraft/setup/abc";
    expect(render()).toContain("<span>Set up an aircraft</span>");
    view.path = "/nowhere";
    view.routeId = "__root__";
    expect(render()).toContain("<span>Page not found</span>");
    view.path = "/settings";
    view.routeId = "/settings";
    expect(render(asUser("owner"))).toContain("<span>Owner portal</span>");
    view.path = "/glossary";
    view.routeId = "/glossary";
    expect(render(asUser("owner"))).toContain("<span>Glossary</span>");
  });

  it("titles About these records the same for every view, and links it from the footer", () => {
    view.breakpoint = "tablet";
    view.path = "/about";
    view.routeId = "/about";
    for (const role of ["admin", "pilot", "owner", "board"] as const) {
      const html = render(asUser(role));
      expect(html).toContain("<span>About these records</span>");
      expect(html).toMatch(
        /<footer class="app-footer">.*<a href="\/about" class="standalone-link">About these records<\/a>/,
      );
    }
  });

  it("titles the privacy notice and terms of use pages the same for every view", () => {
    view.breakpoint = "tablet";
    const pages = [
      ["/privacy", "Privacy notice"],
      ["/terms", "Terms of use"],
    ];
    for (const [path, title] of pages)
      for (const role of ["admin", "pilot", "owner", "board"] as const) {
        view.path = path;
        view.routeId = path;
        expect(render(asUser(role))).toContain(`<span>${title}</span>`);
      }
  });

  it("labels the sidebar profile with the role Settings shows", () => {
    expect(render(asUser("admin"))).toContain(
      "<small>System administrator</small>",
    );
    expect(render(asUser("mechanic"))).toContain("<small>Mechanic</small>");
  });

  it("offers Log flight on phones only to those who may log a flight", () => {
    view.breakpoint = "phone";
    expect(render(asUser("pilot"))).toContain("Log flight");
    expect(render(asUser("owner"))).not.toContain("Log flight");
  });
});
