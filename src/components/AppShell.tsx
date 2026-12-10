/**
 * Responsibility: The application shell on the header band: the top bar
 *   with the menu capsule and account panel (≥760px), the phone top bar,
 *   bottom tab bar and "All sections" sheet (<760px), and the footer.
 * Layer: UI. React components around the routed screens.
 * Dependencies: react, @tanstack/react-router, @phosphor-icons/react,
 *   src/data/store, src/domain (navigation, ownerView, boardView, legalTexts,
 *   settingsAnchors, model), ./MainMenu, ./AccountMenu, ./shellData,
 *   ./Alerts, ./AskAI, ./FlightForm, ./LogbookPhotos, ./OutboxLine,
 *   ./installBranding, ./brandingImages, ./ui, ./design, src/styles/shell.css.
 */
import { useState, type ReactNode } from "react";
import { Link, rootRouteId, useRouterState } from "@tanstack/react-router";
import {
  CloudCheck,
  CloudSlash,
  List,
  Moon,
  Plus,
  Sun,
} from "@phosphor-icons/react";
import { useWorkspace } from "../data/store";
import { isOwnerView } from "../domain/ownerView";
import { isBoardView } from "../domain/boardView";
import { OVERVIEW_PATH } from "../domain/navigation";
import { ABOUT_PATH } from "../domain/settingsAnchors";
import { LEGAL_KINDS, LEGAL_PATHS, LEGAL_TITLES } from "../domain/legalTexts";
import { can, type Snapshot } from "../domain/model";
import {
  AccountMenu,
  DemoSection,
  Profile,
  ProgramSwitcher,
  ReducedViewNote,
} from "./AccountMenu";
import { AlertBell } from "./Alerts";
import { AskAIButton, AskAIHost } from "./AskAI";
import { FlightForm } from "./FlightForm";
import { LogbookPhotoPrompt, type LogbookPhotoTarget } from "./LogbookPhotos";
import { MainMenu, MenuColumns, MenuLink } from "./MainMenu";
import { OutboxLine } from "./OutboxLine";
import {
  isReducedView,
  navGroups,
  useCounts,
  useNavigation,
  type NavItem,
} from "./shellData";
import { useBrandingImageSrc } from "./brandingImages";
import {
  useInstallAppName,
  useInstallTitle,
  useProfileBranding,
} from "./installBranding";
import { Modal } from "./ui";
import { Dialog, Wordmark, useBreakpoint, useTheme } from "./design";
import "../styles/shell.css";

// Screens reached from inside other screens, for the page title.
const EXTRA_TITLES: [RegExp, string][] = [
  [/^\/aircraft\/setup/, "Set up an aircraft"],
  [/^\/manuals\//, "Reference library"],
  [/^\/inspection-templates/, "Inspection templates"],
  [/^\/task-cards/, "Job cards"],
  [/^\/components\//, "Components"],
];
const GLOSSARY_PATH = "/glossary";
const ABOUT_TITLE = "About these records";
const FOOTER_YEAR = new Date().getFullYear();

/** The id of the main landmark, which the skip link jumps to. */
export const MAIN_CONTENT_ID = "main-content";

/**
 * The sun or moon button that switches between the light and dark themes.
 *
 * @param props.className - Defaults to "icon-button".
 * @returns The button, named for the theme it switches to.
 */
function ThemeToggle({ className = "icon-button" }: { className?: string }) {
  const { theme, toggle } = useTheme();
  return (
    <button
      type="button"
      className={className}
      aria-label={
        theme === "dark" ? "Switch to light theme" : "Switch to dark theme"
      }
      onClick={toggle}
    >
      {theme === "dark" ? (
        <Sun size={22} aria-hidden="true" />
      ) : (
        <Moon size={22} aria-hidden="true" />
      )}
    </button>
  );
}

/**
 * The shell around the routed screens, laid out by breakpoint: a top bar
 * with the menu capsule and the account panel on tablets and desktops
 * (compact on tablets), and on phones a tab bar with the "All sections"
 * sheet. The top bar sits on the header band that each screen's page header
 * continues.
 *
 * @param props.exit - Signs out, from the account panel or the sheet.
 * @param props.children - The current screen.
 * @returns The layout around the menu `menuPaths` gives: owners and board
 *   members keep their one view, and their account panel and "All sections"
 *   sheet say where the theme and their account are changed instead. Every
 *   width offers Log flight to anyone who may log one, and a flight saved
 *   from it offers the logbook-photo notice above the screen. While
 *   mounted, the page takes the profile's name and accent. The Ask AI
 *   sidebar's open state is held here, above both top bars.
 */
export function AppShell(props: ShellProps) {
  return (
    <AskAIHost>
      <ShellLayout {...props} />
    </AskAIHost>
  );
}

// The Ask AI sidebar's state is held around the layout, not in either top
// bar, so it survives the swap of one bar for the other.
type ShellProps = { exit: () => void; children: ReactNode };

function ShellLayout({ exit, children }: ShellProps) {
  useProfileBranding();
  const s = useWorkspace((x) => x.snapshot)!;
  const items = useNavigation();
  const breakpoint = useBreakpoint();
  const [more, setMore] = useMoreSheet(breakpoint);
  const flightLog = useShellFlightLog();
  const onLog = canLogFlight(s) ? flightLog.open : undefined;
  useInstallTitle(useShellTitle(items));
  return (
    <div className={"app-layout " + breakpoint}>
      <SkipLink />
      <div className="main-area">
        {breakpoint === "phone" ? (
          <PhoneBar />
        ) : (
          <DesktopBar items={items} exit={exit} onLog={onLog} />
        )}
        <OutboxLine />
        <ShellFlightLog {...flightLog.view} />
        {children}
        <AppFooter />
      </div>
      {breakpoint === "phone" && (
        <TabBar items={items} onMore={() => setMore(true)} onLog={onLog} />
      )}
      {breakpoint === "phone" && (
        <MoreSheet
          open={more}
          items={items}
          onClose={() => setMore(false)}
          exit={exit}
        />
      )}
    </div>
  );
}

/**
 * The current screen's name, for the document title: its menu label, the
 * section a nested screen belongs to, "Page not found", or the one view of
 * an owner or board member. The Glossary, About these records and the
 * privacy and terms pages are named for themselves in every view.
 *
 * @param items - The person's menu, as `useNavigation` gives.
 * @returns The title, without the install's name.
 */
export function useShellTitle(items: NavItem[]): string {
  const s = useWorkspace((x) => x.snapshot)!;
  const pathname = useRouterState({ select: (r) => r.location.pathname });
  const unknown = useRouterState({
    select: (r) => r.matches.at(-1)?.routeId === rootRouteId,
  });
  return unknown ? "Page not found" : shellTitle(s, items, pathname);
}

// The sheet only exists on phones. Close it when the window grows past
// them (e.g. a phone rotating), rather than only hiding it, so it does not
// reopen by itself when the window narrows again.
function useMoreSheet(breakpoint: string) {
  const [more, setMore] = useState(false);
  if (more && breakpoint !== "phone") setMore(false);
  return [more, setMore] as const;
}

function DesktopBar(props: {
  items: NavItem[];
  exit: () => void;
  onLog?: () => void;
}) {
  const s = useWorkspace((x) => x.snapshot)!;
  const count = useCounts();
  return (
    <header className="topbar">
      <Brand className="topbar-brand" size="md" />
      <MainMenu items={props.items} count={count} />
      <div className="topbar-status">
        <ConnectionStatus />
        <AskAIButton />
        {!isReducedView(s) && <AlertBell />}
        <ThemeToggle />
        {props.onLog && (
          <button type="button" className="topbar-log" onClick={props.onLog}>
            <Plus size={18} aria-hidden="true" />
            <span className="topbar-log-label">Log flight</span>
          </button>
        )}
        <AccountMenu exit={props.exit} />
      </div>
    </header>
  );
}

function PhoneBar() {
  const reduced = isReducedView(useWorkspace((x) => x.snapshot)!);
  return (
    <header className="topbar">
      <div className="topbar-title">
        <Brand size="sm" />
      </div>
      <div className="topbar-status">
        <ConnectionStatus />
        <AskAIButton />
        {!reduced && <AlertBell />}
        <ThemeToggle />
      </div>
    </header>
  );
}

// The install's own name or logo, white on the band; it links to Overview.
function Brand(props: { className?: string; size: "sm" | "md" }) {
  const appName = useInstallAppName();
  const logo = useBrandingImageSrc("logo");
  return (
    <Link
      to={OVERVIEW_PATH}
      className={props.className}
      aria-label={`${appName}: overview`}
    >
      <Wordmark
        size={props.size}
        className="topbar-wordmark"
        name={appName}
        logo={logo}
      />
    </Link>
  );
}

function TabBar({
  items,
  onMore,
  onLog,
}: {
  items: NavItem[];
  onMore: () => void;
  onLog?: () => void;
}) {
  const tab = (path: string) => items.find((i) => i.path === path);
  return (
    <nav className="tabbar" aria-label="Primary">
      <TabLink item={tab(OVERVIEW_PATH)} />
      <TabLink item={tab("/flights")} />
      {onLog && (
        <button type="button" className="tab-log" onClick={onLog}>
          <span className="tab-icon">
            <Plus size={24} aria-hidden="true" />
          </span>
          <span>Log flight</span>
        </button>
      )}
      <TabLink item={tab("/inspections")} />
      <button
        type="button"
        aria-haspopup="dialog"
        className="tab-more"
        onClick={onMore}
      >
        <span className="tab-icon">
          <List size={22} aria-hidden="true" />
        </span>
        <span>More</span>
      </button>
    </nav>
  );
}

function TabLink({ item }: { item: NavItem | undefined }) {
  if (!item) return null;
  const Icon = item.icon;
  return (
    <Link
      to={item.path}
      activeOptions={{ exact: true }}
      activeProps={{ className: "active" }}
    >
      <span className="tab-icon">
        <Icon size={22} aria-hidden="true" />
      </span>
      <span>{item.label}</span>
    </Link>
  );
}

type MoreSheetProps = {
  items: NavItem[];
  onClose: () => void;
  exit: () => void;
};

function MoreSheet({ open, ...props }: MoreSheetProps & { open: boolean }) {
  return (
    <Dialog
      open={open}
      title="All sections"
      onClose={props.onClose}
      className="more-sheet"
      closeLabel="Close"
    >
      <MoreSheetBody {...props} />
    </Dialog>
  );
}

// Its own component, so the counts are worked out only while the sheet is
// shown.
function MoreSheetBody({ items, onClose, exit }: MoreSheetProps) {
  const count = useCounts();
  const reduced = isReducedView(useWorkspace((x) => x.snapshot)!);
  const overview = items.find((item) => item.path === OVERVIEW_PATH);
  return (
    <>
      <ProgramSwitcher />
      {overview && <MenuLink item={overview} onNavigate={onClose} />}
      {navGroups(items).map((group) => (
        <section className="sheet-group" key={group.key}>
          <h3>{group.label}</h3>
          <nav aria-label={group.label}>
            <MenuColumns group={group} count={count} onNavigate={onClose} />
          </nav>
        </section>
      ))}
      <Profile exit={exit} />
      <DemoSection onPreview={onClose} />
      {reduced && <ReducedViewNote />}
    </>
  );
}

// WCAG 2.4.1: the first tab stop, so keyboard users can pass the top bar.
// Focusing the main landmark by hand keeps the router out of a
// "#main-content" address and moves the next Tab into the page.
function SkipLink() {
  return (
    <a
      className="skip-link"
      href={`#${MAIN_CONTENT_ID}`}
      onClick={(e) => {
        e.preventDefault();
        document.getElementById(MAIN_CONTENT_ID)?.focus();
      }}
    >
      Skip to main content
    </a>
  );
}

// The waiting-entry count lives in the OutboxLine under the top bar; this
// says only whether the app is connected. Connected is the usual state, so
// it is a quiet icon beside the bell; Offline is a chip with its word, as it
// changes what can be saved. The two icons differ in shape, not only colour.
function ConnectionStatus() {
  const live = useWorkspace((x) => x.online && x.connected);
  const offlineReady = useWorkspace((x) => x.offlineReady);
  const label = connectionLabel(live, offlineReady);
  const Icon = live ? CloudCheck : CloudSlash;
  return (
    <span className={"connection " + (live ? "live" : "offline")} title={label}>
      <Icon size={20} aria-hidden="true" />
      <span className="connection-label">{label}</span>
    </span>
  );
}

function connectionLabel(live: boolean, offlineReady: boolean) {
  if (!live) return "Offline";
  return offlineReady ? "Connected · Ready offline" : "Connected";
}

function AppFooter() {
  const appName = useInstallAppName();
  return (
    <footer className="app-footer">
      <span>{appName.toUpperCase()}</span>
      <Link to={ABOUT_PATH} className="standalone-link">
        {ABOUT_TITLE}
      </Link>
      <span>{FOOTER_YEAR} · Aircraft operations</span>
    </footer>
  );
}

/**
 * The shell's Log flight form and, once a flight from it is saved, the offer
 * to photograph its logbook line: the same notice the Overview's cards and
 * the Flight log give their own flights, so each path offers it once.
 *
 * @param props.logging - Shows the flight form; false closes it, with its
 *   exit animation.
 * @param props.saved - The flight just saved from the form, which may still
 *   be in the outbox; shows the notice while set.
 * @param props.onSaved - Receives the saved flight as the notice's target.
 * @param props.onClose - Closes the form.
 * @param props.onDismiss - Closes the notice.
 */
export function ShellFlightLog(props: {
  logging: boolean;
  saved: LogbookPhotoTarget | null;
  onSaved: (target: LogbookPhotoTarget) => void;
  onClose: () => void;
  onDismiss: () => void;
}) {
  const { logging, saved, onSaved, onClose, onDismiss } = props;
  return (
    <>
      {saved && <LogbookPhotoPrompt target={saved} onDismiss={onDismiss} />}
      <Modal title="Log a flight" open={logging} onClose={onClose}>
        <FlightForm
          onSaved={(f) =>
            onSaved({
              aircraftUuid: f.aircraftUuid,
              linkedKind: "flight",
              linkedUuid: f.uuid,
            })
          }
          onDone={onClose}
          onCancel={onClose}
        />
      </Modal>
    </>
  );
}

// Dismissing the notice puts focus at the start of the page, where reading
// continues, rather than leaving it on a button that no longer exists.
function useShellFlightLog() {
  const [logging, setLogging] = useState(false);
  const [saved, setSaved] = useState<LogbookPhotoTarget | null>(null);
  const dismiss = () => {
    setSaved(null);
    document.getElementById(MAIN_CONTENT_ID)?.focus();
  };
  return {
    open: () => setLogging(true),
    view: {
      logging,
      saved,
      onSaved: setSaved,
      onClose: () => setLogging(false),
      onDismiss: dismiss,
    },
  };
}

// The shell's Log flight opens the flight form for any aircraft the person
// may log a flight on: flight permission on at least one aircraft.
function canLogFlight(s: Snapshot) {
  return !isReducedView(s) && s.aircraft.some((a) => can(s, a.uuid, "flight"));
}

// The Glossary, About these records and the privacy and terms pages open
// for every view, so their title names the page, never the owner's or board
// member's one view.
function shellTitle(s: Snapshot, items: NavItem[], pathname: string) {
  if (pathname === GLOSSARY_PATH) return "Glossary";
  if (pathname === ABOUT_PATH) return ABOUT_TITLE;
  const legal = LEGAL_KINDS.find((kind) => LEGAL_PATHS[kind] === pathname);
  if (legal) return LEGAL_TITLES[legal];
  return reducedViewTitle(s) ?? topBarTitle(items, pathname);
}

// Owners and board members see their one view on every route.
function reducedViewTitle(s: Snapshot) {
  if (isBoardView(s) && !isOwnerView(s)) return "Board view";
  return isOwnerView(s) ? "Owner portal" : undefined;
}

function topBarTitle(items: NavItem[], pathname: string) {
  return (
    items.find((i) => i.path === pathname)?.label ??
    EXTRA_TITLES.find(([re]) => re.test(pathname))?.[1] ??
    (pathname === "/alerts" ? "Alerts" : "Overview")
  );
}
