/**
 * Responsibility: The screens the shell's menus can show, the groups and
 *   columns they are laid out in, and which of them each role sees.
 * Layer: Domain. Pure data and functions; no I/O, no React.
 * Dependencies: ./model (types), ./programs, ./pilotView, ./ownerView,
 *   ./boardView, ./trackingAccess.
 *
 * The menu only tidies the way in: permissions and the owner and board views
 * decide what a person reads, and each screen checks its own access.
 */
import type { Snapshot } from "./model";
import { programPermission } from "./programs";
import { isPilotView, pilotNavigation } from "./pilotView";
import { isOwnerView } from "./ownerView";
import { isBoardView } from "./boardView";
import { trackingScreenShown } from "./trackingAccess";

const BOARD_PATH = "/board";
const GLOSSARY_PATH = "/glossary";
const SETTINGS_PATH = "/settings";
const TRACKING_PATH = "/tracking";
// Administration and Costs follow their own rule: every program
// administrator sees them, an administrator in an owner view included.
const MANAGEMENT_PATHS = new Set(["/admin", "/costs"]);

/** A group of the menu: Fly, Maintain or Manage. */
export type MenuSection = "fly" | "maintain" | "manage";

/** The menu's groups, in order, each with its heading and one-line intro. */
export const MENU_SECTIONS: readonly {
  key: MenuSection;
  label: string;
  description: string;
}[] = [
  {
    key: "fly",
    label: "Fly",
    description: "Plan a flight and record it afterwards.",
  },
  {
    key: "maintain",
    label: "Maintain",
    description: "Keep every aircraft inside its limits.",
  },
  {
    key: "manage",
    label: "Manage",
    description: "Fleet, purchasing, records and people.",
  },
];

/** A screen a menu can link to, named by its route path. */
export interface MenuScreen {
  path: string;
  label: string;
  section: MenuSection;
  /** Shown only to Flight Program administrators. */
  adminOnly?: boolean;
}

/** A named column of a menu group, listing its screens' paths in order. */
export interface MenuColumn {
  section: MenuSection;
  title: string;
  paths: readonly string[];
}

/** One group of a person's menu: its columns, each with screens to show. */
export interface MenuGroup {
  key: MenuSection;
  label: string;
  description: string;
  columns: { title: string; screens: MenuScreen[] }[];
}

/** Overview: a menu entry of its own, in no group. */
export const OVERVIEW_PATH = "/";

/**
 * The columns the menu groups are laid out in. Every screen but Overview,
 * which is a menu entry of its own, is in exactly one column of its section.
 */
export const MENU_COLUMNS: readonly MenuColumn[] = [
  { section: "fly", title: "Plan", paths: ["/flight-plans", "/checklists"] },
  { section: "fly", title: "Record", paths: ["/flights", "/discrepancies"] },
  { section: "fly", title: "Track", paths: [TRACKING_PATH] },
  {
    section: "maintain",
    title: "Due and planned",
    paths: [
      "/inspections",
      "/planning",
      "/planning/calendar",
      "/airworthiness",
    ],
  },
  {
    section: "maintain",
    title: "Work",
    paths: ["/work-orders", "/task-cards"],
  },
  {
    section: "maintain",
    title: "Parts",
    paths: ["/parts-requests", "/components", "/inventory", "/scan"],
  },
  {
    section: "manage",
    title: "Fleet and people",
    paths: ["/aircraft", "/programs", "/admin", BOARD_PATH],
  },
  {
    section: "manage",
    title: "Purchasing",
    paths: ["/purchase-orders", "/costs", "/vendors", "/saved-addresses"],
  },
  {
    section: "manage",
    title: "Records",
    paths: ["/history", "/manuals", GLOSSARY_PATH],
  },
  {
    section: "manage",
    title: "This device",
    paths: ["/sync", "/alerts", SETTINGS_PATH],
  },
];

/**
 * Every screen a menu can show, in the order a person's menu lists them;
 * {@link MENU_COLUMNS} sets where each sits in the menu.
 */
export const MENU_SCREENS: readonly MenuScreen[] = [
  { path: OVERVIEW_PATH, label: "Overview", section: "fly" },
  { path: "/flight-plans", label: "Flight plans", section: "fly" },
  { path: "/checklists", label: "Checklists", section: "fly" },
  { path: "/flights", label: "Flight log", section: "fly" },
  { path: "/discrepancies", label: "Discrepancies", section: "fly" },
  // Shown only while trackingScreenShown allows it: tracking stays off until
  // a system administrator switches a provider on.
  { path: TRACKING_PATH, label: "Flight tracking", section: "fly" },
  { path: "/inspections", label: "Inspections", section: "maintain" },
  { path: "/planning", label: "Planning", section: "maintain" },
  {
    path: "/planning/calendar",
    label: "Maintenance calendar",
    section: "maintain",
  },
  {
    path: "/airworthiness",
    label: "Airworthiness directives",
    section: "maintain",
  },
  { path: "/work-orders", label: "Work orders", section: "maintain" },
  // Readable by every workspace member, like Work orders; creating,
  // editing and signing check maintenance access on the aircraft.
  { path: "/task-cards", label: "Job cards", section: "maintain" },
  {
    path: "/parts-requests",
    label: "Parts & repair requests",
    section: "maintain",
  },
  { path: "/components", label: "Components", section: "maintain" },
  { path: "/scan", label: "Scan label", section: "maintain" },
  {
    path: "/inventory",
    label: "Inventory",
    section: "maintain",
    adminOnly: true,
  },
  { path: "/programs", label: "Flight Programs", section: "manage" },
  { path: "/aircraft", label: "Aircraft", section: "manage" },
  {
    path: "/purchase-orders",
    label: "Purchase orders",
    section: "manage",
    adminOnly: true,
  },
  { path: "/vendors", label: "Vendors", section: "manage", adminOnly: true },
  { path: "/saved-addresses", label: "Saved addresses", section: "manage" },
  { path: "/manuals", label: "Reference library", section: "manage" },
  { path: "/sync", label: "Sync center", section: "manage" },
  { path: "/history", label: "Change history", section: "manage" },
  { path: "/alerts", label: "Alerts", section: "manage" },
  {
    path: "/admin",
    label: "Administration",
    section: "manage",
    adminOnly: true,
  },
  { path: "/costs", label: "Costs", section: "manage", adminOnly: true },
  // A board member's own view; administrators reach it from the workspace.
  { path: BOARD_PATH, label: "Board view", section: "manage" },
  // Plain explanations of the app's words, for every signed-in role.
  { path: GLOSSARY_PATH, label: "Glossary", section: "manage" },
  // Account, device, program and system settings; each section inside
  // checks its own permission. Owners have no Settings page.
  { path: SETTINGS_PATH, label: "Settings", section: "manage" },
];

/**
 * The screens the signed-in user's menu shows in the active Flight Program.
 * Board members see only Board view; owners only Overview, plus Board view
 * when they also sit on the board. Pilots see only pilot navigation, and
 * administrator screens need program administration (Administration and
 * Costs even in an owner view). Flight tracking shows only while
 * `trackingScreenShown` allows it. Everyone gets the Glossary, and everyone
 * but owners gets Settings.
 *
 * @param s - The snapshot, with the user and their groups.
 * @returns Route paths in {@link MENU_SCREENS} order, each once.
 */
export function menuPaths(s: Snapshot): string[] {
  const owner = isOwnerView(s);
  const board = isBoardView(s);
  if (board && !owner) return [BOARD_PATH, GLOSSARY_PATH];
  const role: MenuRole = {
    admin: programPermission(s, "admin"),
    pilot: isPilotView(s),
    owner,
    board,
    tracking: trackingScreenShown(s),
  };
  return MENU_SCREENS.filter((screen) => shownTo(screen, role)).map(
    (screen) => screen.path,
  );
}

/**
 * Lays a person's menu out in its groups and named columns.
 *
 * @param paths - The screens the person may see, as {@link menuPaths} gives.
 * @returns The groups in menu order, each column's screens in column order.
 *   Columns with no screen to show are left out, and so are groups with no
 *   column. Overview is in no group: it is a menu entry of its own.
 */
export function menuGroups(paths: readonly string[]): MenuGroup[] {
  return MENU_SECTIONS.map((section) => ({
    ...section,
    columns: MENU_COLUMNS.filter((column) => column.section === section.key)
      .map((column) => shownColumn(column, paths))
      .filter((column) => column.screens.length > 0),
  })).filter((group) => group.columns.length > 0);
}

interface MenuRole {
  admin: boolean;
  pilot: boolean;
  owner: boolean;
  board: boolean;
  tracking: boolean;
}

function shownTo(screen: MenuScreen, role: MenuRole): boolean {
  const { path } = screen;
  if (path === GLOSSARY_PATH) return true;
  if (path === SETTINGS_PATH) return !role.owner;
  if (path === BOARD_PATH) return role.admin || role.board;
  if (MANAGEMENT_PATHS.has(path)) return role.admin;
  if (path === TRACKING_PATH && !role.tracking) return false;
  if (screen.adminOnly && !role.admin) return false;
  if (role.owner) return path === OVERVIEW_PATH;
  return !role.pilot || pilotNavigation.has(path);
}

function shownColumn(column: MenuColumn, paths: readonly string[]) {
  const screens = column.paths
    .filter((path) => paths.includes(path))
    .map((path) => MENU_SCREENS.find((screen) => screen.path === path))
    .filter((screen): screen is MenuScreen => !!screen);
  return { title: column.title, screens };
}
