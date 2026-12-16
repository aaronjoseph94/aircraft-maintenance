/**
 * Responsibility: The menu on the tablet and desktop top bar: the capsule
 *   (Overview, Fly, Maintain, Manage) and the panel a group opens, with its
 *   screens in named columns; also the menu link and columns the phone's
 *   "All sections" sheet reuses.
 * Layer: UI. React components for the application shell.
 * Dependencies: react, @tanstack/react-router, @phosphor-icons/react,
 *   src/domain/navigation, ./shellData, ./popover, ./design.
 *
 * A closed panel is not rendered (while its exit plays it is inert), so its
 * links are neither focusable nor in the accessibility tree; the group's
 * button says whether it is open.
 */
import { useEffect, useId, useRef, useState, type RefObject } from "react";
import { Link, useRouterState } from "@tanstack/react-router";
import { CaretDown, X } from "@phosphor-icons/react";
import { OVERVIEW_PATH, type MenuSection } from "../domain/navigation";
import { useArrowKeys, usePanelDismiss } from "./popover";
import { usePresence, type Presence } from "./design";
import {
  countLabel,
  navGroups,
  type NavGroup,
  type NavItem,
} from "./shellData";

// Administration and Costs stay highlighted on their sub-pages.
const ACTIVE_ON_SUBPAGES = new Set(["/admin", "/costs"]);
const MENU_LINK_SELECTOR = "a.menu-link";
const TAB_ICON_SIZE = 18;
const LINK_ICON_SIZE = 20;

type Count = (path: string) => number;

/**
 * The top bar's menu: a link to Overview and a button for each group that has
 * a screen to show. A button opens its group's panel under the bar and dims
 * the page; choosing a screen, Escape, the close button, a click outside or
 * tabbing out closes it. Focus moves into the panel when it opens, and
 * returns to the button when the panel closes by Escape, the close button or
 * a choice.
 *
 * @param props.items - The person's menu, as `useNavigation` gives.
 * @param props.count - The count to show beside a screen, by path.
 */
export function MainMenu({ items, count }: { items: NavItem[]; count: Count }) {
  const container = useRef<HTMLElement>(null);
  const pathname = useRouterState({ select: (r) => r.location.pathname });
  const groups = navGroups(items);
  const overview = items.find((item) => item.path === OVERVIEW_PATH);
  const menu = useOpenGroup(container);
  const { presence, shown } = useShownPanel(groups, menu.open);
  return (
    <nav aria-label="Main" className="menu" ref={container}>
      {shown && (
        <div
          className={presence.closing ? "menu-scrim closing" : "menu-scrim"}
          aria-hidden="true"
          onClick={() => menu.close(true)}
        />
      )}
      <div className="menu-capsule">
        {overview && <OverviewTab item={overview} onNavigate={menu.close} />}
        {groups.map((group) => (
          <GroupTab
            key={group.key}
            group={group}
            open={menu.open === group.key}
            current={holdsScreen(group, pathname)}
            onToggle={() => menu.toggle(group.key)}
          />
        ))}
      </div>
      {shown && (
        <MenuPanel
          key={`${shown.key}-${presence.generation}`}
          group={shown}
          count={count}
          onClose={() => menu.close(true)}
          presence={presence}
        />
      )}
    </nav>
  );
}

/**
 * A group's open panel: its name and intro, a close button, and its screens
 * in named columns. Arrow keys, Home and End move between the screens.
 *
 * @param props.group - The group, with only the columns and screens the
 *   person may see.
 * @param props.count - The count to show beside a screen, by path.
 * @param props.onClose - Called by the close button and when a screen is
 *   chosen.
 * @param props.presence - Plays the exit animation while it closes.
 */
export function MenuPanel({
  group,
  count,
  onClose,
  presence,
}: {
  group: NavGroup;
  count: Count;
  onClose: () => void;
  presence?: Presence;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useEffect(() => focusPanel(panel.current), []);
  useArrowKeys(panel, MENU_LINK_SELECTOR);
  return (
    <div
      ref={panel}
      id={panelId(group.key)}
      className={presence?.closing ? "menu-panel closing" : "menu-panel"}
      role="group"
      aria-labelledby={titleId}
      {...presence?.exitProps}
    >
      <PanelHead group={group} titleId={titleId} onClose={onClose} />
      <MenuColumns group={group} count={count} onNavigate={onClose} />
    </div>
  );
}

/**
 * A group's screens in its named columns, each a list under its title.
 *
 * @param props.group - The group, with only the columns and screens the
 *   person may see.
 * @param props.count - The count to show beside a screen, by path.
 * @param props.onNavigate - Called when a screen is chosen.
 */
export function MenuColumns({
  group,
  count,
  onNavigate,
}: {
  group: NavGroup;
  count: Count;
  onNavigate: () => void;
}) {
  const id = useId();
  return (
    <div className="menu-columns">
      {group.columns.map((column, index) => (
        <div className="menu-column" key={column.title}>
          <p className="menu-column-title" id={`${id}-${index}`}>
            {column.title}
          </p>
          <ul aria-labelledby={`${id}-${index}`}>
            {column.items.map((item) => (
              <li key={item.path}>
                <MenuLink
                  item={item}
                  count={count(item.path)}
                  onNavigate={onNavigate}
                />
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

/**
 * A menu link: the screen's icon, its name and its count. The link is named
 * by the screen (and the count); the router marks the current screen's link
 * with aria-current="page".
 *
 * @param props.item - The screen: its path, name and icon.
 * @param props.count - Shown when above zero, as "99+" above 99.
 * @param props.onNavigate - Called when the link is followed.
 */
export function MenuLink({
  item,
  count = 0,
  onNavigate,
}: {
  item: NavItem;
  count?: number;
  onNavigate?: () => void;
}) {
  const id = useId();
  const names = count > 0 ? `${id}-name ${id}-count` : `${id}-name`;
  return (
    <Link
      to={item.path}
      className="menu-link"
      activeOptions={{ exact: !ACTIVE_ON_SUBPAGES.has(item.path) }}
      activeProps={{ className: "active" }}
      aria-labelledby={names}
      onClick={onNavigate}
    >
      <span className="menu-link-icon">
        <item.icon size={LINK_ICON_SIZE} aria-hidden="true" />
      </span>
      <span className="menu-link-text">
        <span className="menu-link-name" id={`${id}-name`}>
          {item.label}
        </span>
      </span>
      {count > 0 && (
        <span className="nav-count" id={`${id}-count`}>
          {countLabel(count)}
        </span>
      )}
    </Link>
  );
}

// Which group's panel is open, if any. Closing can hand focus back to the
// group's button, so a keyboard user carries on from where they opened it.
function useOpenGroup(container: RefObject<HTMLElement | null>) {
  const [open, setOpen] = useState<MenuSection | null>(null);
  const close = (returnFocus: boolean) => {
    if (returnFocus && open) document.getElementById(tabId(open))?.focus();
    setOpen(null);
  };
  usePanelDismiss(container, open !== null, close);
  const toggle = (key: MenuSection) => setOpen(open === key ? null : key);
  return { open, toggle, close };
}

// The group whose panel shows, with the panel's presence: the open group, or
// while the panel plays its exit, the one that was open.
function useShownPanel(groups: NavGroup[], open: MenuSection | null) {
  const presence = usePresence(open !== null);
  const [last, setLast] = useState(open);
  if (open !== null && open !== last) setLast(open);
  const key = open ?? last;
  const shown = presence.mounted
    ? groups.find((group) => group.key === key)
    : undefined;
  return { presence, shown };
}

function OverviewTab(props: {
  item: NavItem;
  onNavigate: (returnFocus: boolean) => void;
}) {
  const Icon = props.item.icon;
  return (
    <Link
      to={props.item.path}
      className="menu-tab"
      activeOptions={{ exact: true }}
      activeProps={{ className: "active" }}
      onClick={() => props.onNavigate(false)}
    >
      <Icon size={TAB_ICON_SIZE} aria-hidden="true" />
      <span>{props.item.label}</span>
    </Link>
  );
}

function PanelHead(props: {
  group: NavGroup;
  titleId: string;
  onClose: () => void;
}) {
  return (
    <div className="menu-panel-head">
      <div>
        <p className="menu-panel-title" id={props.titleId}>
          {props.group.label}
        </p>
        <p className="menu-panel-about">{props.group.description}</p>
      </div>
      <button
        type="button"
        className="ds-round-button"
        aria-label="Close menu"
        onClick={props.onClose}
      >
        <X size={TAB_ICON_SIZE} aria-hidden="true" />
      </button>
    </div>
  );
}

function GroupTab(props: {
  group: NavGroup;
  open: boolean;
  current: boolean;
  onToggle: () => void;
}) {
  const { group, open, current } = props;
  const Icon = group.icon;
  return (
    <button
      type="button"
      id={tabId(group.key)}
      className={"menu-tab" + (current ? " active" : "")}
      aria-expanded={open}
      aria-controls={open ? panelId(group.key) : undefined}
      aria-current={current ? "true" : undefined}
      onClick={props.onToggle}
    >
      <Icon size={TAB_ICON_SIZE} aria-hidden="true" />
      <span>{group.label}</span>
      <CaretDown size={14} aria-hidden="true" />
    </button>
  );
}

const tabId = (key: MenuSection) => `menu-tab-${key}`;
const panelId = (key: MenuSection) => `menu-panel-${key}`;

// The screen being shown belongs to the group, so its button reads current.
function holdsScreen(group: NavGroup, pathname: string) {
  return group.columns.some((column) =>
    column.items.some(
      (item) => pathname === item.path || pathname.startsWith(item.path + "/"),
    ),
  );
}

// Keyboard and screen-reader users land on the current screen's link, or
// the first one, without hunting for the panel after pressing the button.
function focusPanel(panel: HTMLElement | null) {
  const link =
    panel?.querySelector<HTMLElement>('a[aria-current="page"]') ??
    panel?.querySelector<HTMLElement>(MENU_LINK_SELECTOR);
  link?.focus();
}
