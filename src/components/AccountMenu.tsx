/**
 * Responsibility: The signed-in person's corner of the shell: the avatar
 *   button and the account panel it opens on desktops, and the pieces the
 *   phone's "All sections" sheet shares with it (Flight Program switcher,
 *   profile, demo previews, sign out).
 * Layer: UI. React components for the application shell.
 * Dependencies: react, @tanstack/react-router, @phosphor-icons/react,
 *   src/data/store, src/domain (memberRole, model), ./UserProfile, ./ui,
 *   ./design, ./popover, ./shellData.
 *
 * The Flight Program and the person's own facts live here, not across the
 * top bar, so the bar's right side stays a short row of controls.
 */
import { useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import {
  Buildings,
  CaretDown,
  Certificate,
  GearSix,
  SignOut,
} from "@phosphor-icons/react";
import {
  previewDemoBoard,
  previewDemoOwner,
  useWorkspace,
} from "../data/store";
import { memberRoleLabel } from "../domain/memberRole";
import type { Snapshot } from "../domain/model";
import { StatusPill, usePresence, type Presence } from "./design";
import { usePanelDismiss } from "./popover";
import { isReducedView } from "./shellData";
import { errorText } from "./ui";
import { MyCertifications } from "./UserProfile";

const PANEL_ID = "account-panel";
const INITIALS_SHOWN = 2;
const ROW_ICON_SIZE = 20;
const REDUCED_VIEW_NOTE =
  "Theme: the sun and moon button. Other changes: ask an administrator.";

/**
 * The avatar button on the tablet and desktop top bar and the account panel
 * it opens: who is signed in, the Flight Program switcher, My certifications
 * and Settings (owners and board members get {@link ReducedViewNote}
 * instead), the demo's previews, and Sign out. Escape, a click outside or
 * tabbing out closes the panel. The button is named "Account: <name>
 * (<initials>)", so the initials it shows are in its name (WCAG 2.5.3).
 *
 * @param props.exit - Signs out.
 */
export function AccountMenu({ exit }: { exit: () => void }) {
  const s = useWorkspace((x) => x.snapshot)!;
  const container = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const presence = usePresence(open);
  const shown = initials(s.user.name);
  const close = (returnFocus: boolean) => {
    if (returnFocus) trigger.current?.focus();
    setOpen(false);
  };
  usePanelDismiss(container, open, close);
  return (
    <div className="account" ref={container}>
      <button
        ref={trigger}
        type="button"
        className="account-button"
        aria-label={`Account: ${s.user.name} (${shown})`}
        aria-expanded={open}
        aria-controls={open ? PANEL_ID : undefined}
        onClick={() => setOpen(!open)}
      >
        <span className="avatar" aria-hidden="true">
          {shown}
        </span>
      </button>
      {presence.mounted && (
        <AccountPanel
          key={presence.generation}
          exit={exit}
          onNavigate={() => close(false)}
          presence={presence}
        />
      )}
    </div>
  );
}

/**
 * The account panel's contents, top to bottom: who is signed in, the Flight
 * Program switcher, the rows for My certifications and Settings (or
 * {@link ReducedViewNote}), the demo's previews, then Sign out.
 *
 * @param props.exit - Signs out.
 * @param props.onNavigate - Called when Settings or a demo preview is opened.
 * @param props.presence - Plays the exit animation while it closes.
 */
export function AccountPanel({
  exit,
  onNavigate,
  presence,
}: {
  exit: () => void;
  onNavigate?: () => void;
  presence?: Presence;
}) {
  const reduced = isReducedView(useWorkspace((x) => x.snapshot)!);
  return (
    <div
      id={PANEL_ID}
      className={presence?.closing ? "account-panel closing" : "account-panel"}
      role="group"
      aria-label="Account"
      {...presence?.exitProps}
    >
      <Identity />
      <ProgramSwitcher />
      {reduced ? (
        <ReducedViewNote />
      ) : (
        <div className="account-rows">
          <CertificationsRow />
          <Link to="/settings" className="account-row" onClick={onNavigate}>
            <GearSix size={ROW_ICON_SIZE} aria-hidden="true" />
            Settings
          </Link>
        </div>
      )}
      <DemoSection onPreview={onNavigate} />
      <SignOutRow exit={exit} />
    </div>
  );
}

/**
 * Tells owners and board members, who have no Settings page, where the theme
 * and their account settings are.
 */
export function ReducedViewNote() {
  return <p className="muted sheet-note">{REDUCED_VIEW_NOTE}</p>;
}

/**
 * The local demo's note and its owner-portal and board-view previews (not
 * for owners and board members, who leave a preview from its banner).
 * Renders nothing outside the demo.
 *
 * @param props.onPreview - Called when a preview starts, to close the panel.
 */
export function DemoSection({ onPreview }: { onPreview?: () => void }) {
  const demo = useWorkspace((x) => x.demo);
  const reduced = isReducedView(useWorkspace((x) => x.snapshot)!);
  if (!demo) return null;
  return (
    <div className="account-demo">
      <StatusPill dot={false}>Local demo</StatusPill>
      {!reduced && <DemoPreviews onPreview={onPreview} />}
    </div>
  );
}

/**
 * Who is signed in, for the phone's "All sections" sheet: initials, name and
 * role, a My certifications row (not for owners and board members) and
 * Sign out.
 *
 * @param props.exit - Signs out.
 */
export function Profile({ exit }: { exit: () => void }) {
  const reduced = isReducedView(useWorkspace((x) => x.snapshot)!);
  return (
    <div className="profile">
      <Identity />
      {!reduced && (
        <div className="account-rows">
          <CertificationsRow />
        </div>
      )}
      <SignOutRow exit={exit} />
    </div>
  );
}

/**
 * The Flight Program selector. Choosing a program switches the workspace to
 * it; a failure shows in the app's error banner and the selector keeps the
 * active program. Disabled while offline or disconnected.
 */
export function ProgramSwitcher() {
  const s = useWorkspace((x) => x.snapshot)!;
  const online = useWorkspace((x) => x.online);
  const connected = useWorkspace((x) => x.connected);
  return (
    <label className="program-switcher">
      <span className="program-switcher-label" aria-hidden="true">
        Flight program
      </span>
      <span className="program-switcher-field">
        <Buildings size={18} aria-hidden="true" />
        <select
          aria-label="Active Flight Program"
          value={s.activeProgramUuid ?? ""}
          disabled={!online || !connected}
          onChange={(e) => switchProgram(e.target.value)}
        >
          <ProgramOptions s={s} />
        </select>
        <CaretDown size={14} aria-hidden="true" className="program-caret" />
      </span>
    </label>
  );
}

function Identity() {
  const s = useWorkspace((x) => x.snapshot)!;
  return (
    <div className="account-identity">
      <span className="avatar" aria-hidden="true">
        {initials(s.user.name)}
      </span>
      <div className="profile-text">
        <strong>{s.user.name}</strong>
        <small>{memberRoleLabel(s)}</small>
      </div>
    </div>
  );
}

function CertificationsRow() {
  return (
    <MyCertifications
      className="account-row"
      label={
        <>
          <Certificate size={ROW_ICON_SIZE} aria-hidden="true" />
          My certifications
        </>
      }
    />
  );
}

// A quiet last row behind a divider rather than a button, so ending the
// session is never the most prominent thing in the panel or sheet.
function SignOutRow({ exit }: { exit: () => void }) {
  return (
    <div className="account-signout">
      <button type="button" className="account-row" onClick={exit}>
        <SignOut size={ROW_ICON_SIZE} aria-hidden="true" />
        Sign out
      </button>
    </div>
  );
}

// The demo's two buttons that switch the workspace to the owner portal or
// the board view; a failure shows in the app's error banner.
function DemoPreviews({ onPreview }: { onPreview?: () => void }) {
  return (
    <>
      <button
        type="button"
        className="button small owner-preview-button"
        onClick={() => {
          onPreview?.();
          showFailure(() => previewDemoOwner(true), "preview the owner portal");
        }}
      >
        Preview owner portal
      </button>
      <button
        type="button"
        className="button small owner-preview-button"
        onClick={() => {
          onPreview?.();
          showFailure(() => previewDemoBoard(true), "preview the board view");
        }}
      >
        Preview board view
      </button>
    </>
  );
}

function ProgramOptions({ s }: { s: Snapshot }) {
  return (
    <>
      {s.user.isAdmin && <option value="">Unassigned records</option>}
      {!s.user.isAdmin && !s.programs?.length && (
        <option value="">No Flight Program assigned</option>
      )}
      {s.programs?.map((p) => (
        <option key={p.uuid} value={p.uuid}>
          {p.name}
        </option>
      ))}
    </>
  );
}

function switchProgram(programUuid: string) {
  return showFailure(
    () => useWorkspace.getState().backend!.selectProgram(programUuid),
    "switch Flight Program",
  );
}

async function showFailure(work: () => Promise<unknown>, doing: string) {
  try {
    await work();
  } catch (error) {
    // Shown in the app's error banner; the screen stays as it was.
    useWorkspace.setState({ error: errorText(error, `Unable to ${doing}.`) });
  }
}

function initials(name: string) {
  return name
    .split(" ")
    .map((part) => part[0])
    .slice(0, INITIALS_SHOWN)
    .join("");
}
