/**
 * Responsibility: What the shell's menus show for the signed-in person: each
 *   screen's link with its icon, the groups and columns they sit in, and the
 *   counts on Alerts and Sync center.
 * Layer: UI. Hooks and data shared by the shell's menus; no markup.
 * Dependencies: @phosphor-icons/react, src/data (store, pendingEntries),
 *   src/domain (navigation, ownerView, boardView, model), ./Alerts, ./design.
 */
import {
  Airplane,
  AirplaneTakeoff,
  AirplaneTilt,
  ArrowsClockwise,
  Bell,
  BookOpen,
  BookOpenText,
  Books,
  Broadcast,
  Buildings,
  CalendarBlank,
  CalendarDots,
  Cards,
  ClipboardText,
  ClockCounterClockwise,
  Cube,
  CurrencyCircleDollar,
  GearSix,
  ListChecks,
  MapPin,
  Package,
  Presentation,
  Receipt,
  Scan,
  ShieldCheck,
  SquaresFour,
  Stack,
  Storefront,
  Users,
  Warning,
  Wrench,
} from "@phosphor-icons/react";
import { ownEntries } from "../data/pendingEntries";
import { useWorkspace } from "../data/store";
import { isBoardView } from "../domain/boardView";
import type { Snapshot } from "../domain/model";
import {
  MENU_SCREENS,
  menuGroups,
  menuPaths,
  type MenuSection,
} from "../domain/navigation";
import { isOwnerView } from "../domain/ownerView";
import { useUnreadAlertCount } from "./Alerts";
import type { IconType } from "./design";

/** A menu link: a screen with its icon. */
export interface NavItem {
  path: string;
  label: string;
  icon: IconType;
}

/** One group of the person's menu, its columns holding links to show. */
export interface NavGroup {
  key: MenuSection;
  label: string;
  description: string;
  icon: IconType;
  columns: { title: string; items: NavItem[] }[];
}

/** Counts above this show as "99+". */
const MAX_NAV_COUNT = 99;
const SYNC_PATH = "/sync";
const ALERTS_PATH = "/alerts";

// Read through menuIcon, which refuses a screen missing here.
const SCREEN_ICONS: Record<string, IconType> = {
  "/": SquaresFour,
  "/flight-plans": AirplaneTakeoff,
  "/checklists": ListChecks,
  "/flights": BookOpen,
  "/discrepancies": Warning,
  "/tracking": Broadcast,
  "/inspections": ClipboardText,
  "/planning": CalendarDots,
  "/planning/calendar": CalendarBlank,
  "/airworthiness": ShieldCheck,
  "/work-orders": Wrench,
  "/task-cards": Cards,
  "/parts-requests": Package,
  "/components": Cube,
  "/scan": Scan,
  "/inventory": Stack,
  "/programs": Buildings,
  "/aircraft": Airplane,
  "/purchase-orders": Receipt,
  "/vendors": Storefront,
  "/saved-addresses": MapPin,
  "/manuals": Books,
  "/sync": ArrowsClockwise,
  "/history": ClockCounterClockwise,
  "/alerts": Bell,
  "/admin": Users,
  "/costs": CurrencyCircleDollar,
  "/board": Presentation,
  "/glossary": BookOpenText,
  "/settings": GearSix,
};
const SECTION_ICONS: Record<MenuSection, IconType> = {
  fly: AirplaneTilt,
  maintain: Wrench,
  manage: Buildings,
};
// Built when the module loads, so a menu screen without an icon fails every
// test that imports the shell instead of rendering an undefined icon.
const NAV_ITEMS: NavItem[] = MENU_SCREENS.map((screen) => ({
  path: screen.path,
  label: screen.label,
  icon: menuIcon(screen.path),
}));

/**
 * A menu screen's icon.
 *
 * @param path - The screen's path, as in `MENU_SCREENS`.
 * @returns The screen's Phosphor icon.
 * @throws Error "Menu screen <path> has no icon." for a path with none.
 */
export function menuIcon(path: string): IconType {
  const icon = SCREEN_ICONS[path];
  if (!icon) throw new Error(`Menu screen ${path} has no icon.`);
  return icon;
}

/**
 * The signed-in user's menu in the active Flight Program (`menuPaths`); the
 * menu panels, tab bar and "All sections" sheet show it.
 *
 * @returns The menu's links, in MENU_SCREENS order.
 */
export function useNavigation(): NavItem[] {
  const s = useWorkspace((x) => x.snapshot)!;
  const paths = menuPaths(s);
  return NAV_ITEMS.filter((item) => paths.includes(item.path));
}

/**
 * Lays menu links out in Fly, Maintain and Manage and their named columns.
 *
 * @param items - The person's menu, as {@link useNavigation} gives.
 * @returns The groups in menu order, without empty columns or groups, and
 *   without Overview, which the shell links by itself.
 */
export function navGroups(items: NavItem[]): NavGroup[] {
  const byPath = new Map(items.map((item) => [item.path, item]));
  return menuGroups([...byPath.keys()]).map((group) => ({
    key: group.key,
    label: group.label,
    description: group.description,
    icon: SECTION_ICONS[group.key],
    columns: group.columns.map((column) => ({
      title: column.title,
      items: column.screens.map((screen) => byPath.get(screen.path)!),
    })),
  }));
}

/**
 * The counts shown beside menu links: the user's entries waiting to send on
 * Sync center and their unread alerts on Alerts.
 *
 * @returns A function from a screen's path to its count; 0 for the rest.
 */
export function useCounts(): (path: string) => number {
  const s = useWorkspace((x) => x.snapshot)!;
  const queue = useWorkspace((x) => x.queue);
  const pending = ownEntries(queue, s.user.id).length;
  const unread = useUnreadAlertCount();
  return (path) => {
    if (path === SYNC_PATH) return pending;
    return path === ALERTS_PATH ? unread : 0;
  };
}

/**
 * A menu count as shown.
 *
 * @param count - A positive number of entries or alerts.
 * @returns The number, or "99+" above 99.
 */
export function countLabel(count: number): string {
  return count > MAX_NAV_COUNT ? `${MAX_NAV_COUNT}+` : String(count);
}

/**
 * Tells whether the person reads only their one view (an owner or a board
 * member): no settings, alerts, certifications or flight logging, whose
 * calls the server refuses anyway.
 *
 * @param s - The snapshot, with the user and their groups.
 */
export function isReducedView(s: Snapshot): boolean {
  return isOwnerView(s) || isBoardView(s);
}
