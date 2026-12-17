/**
 * Responsibility: The Settings page: how the app behaves, in the My account,
 *   Alerts, This device, AI, Flight Program, Organization and System
 *   sections, each a heading over cards of rows.
 * Layer: UI. React components; Administration (Admin.tsx) decides who can do
 *   what.
 * Dependencies: react, @tanstack/react-router, @phosphor-icons/react,
 *   src/data (store, pendingEntries), src/domain (alerts, certifications,
 *   costs, emailSettings, memberRole, model, programs, recordsDay,
 *   recordsSettings, recordsTimeZone, settingsAnchors), the
 *   panels it embeds (./AddressVerificationSettings, ./AircraftSpruce,
 *   ./AssistantSettings, ./ChangePassword, ./DemoBackup, ./DeviceAlerts,
 *   ./EmailSendingSettings, ./ExpiringDates, ./FaaKeySettings, ./Fleet,
 *   ./LargeText, ./McpConnections, ./SettingsExtracts, ./SettingsOrganization,
 *   ./SettingsSystem, ./TrackingSettings, ./UserProfile),
 *   ./SettingsBlock, ./useDeploymentFeatures, ./design, ./ui,
 *   src/styles/screens/settings.css.
 *
 * Every signed-in user except the owner view reaches this page;
 * each section repeats the permission check of the screen its panels came
 * from, so moving a panel here never changes who can use it:
 *   My account, Alerts, This device — everyone;
 *   AI — everyone but an owner view for their own AI tool connections;
 *     the Ask AI settings and the MCP switch inside it, system
 *     administrators only;
 *   Flight Program — Flight Program administrators (and system
 *     administrators, for whom programPermission(…, "admin") is true);
 *   Organization and System — system administrators only.
 * Sections are deep-linkable: /settings#account, #alerts, #device, #ai,
 * #program, #organization, #system; so are the blocks
 * src/domain/settingsAnchors.ts names, such as #organization-flight-types.
 */
import {
  useEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";
import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import {
  ArrowRight,
  ArrowsClockwise,
  Bell,
  Buildings,
  CircleHalf,
  CloudCheck,
  DeviceMobile,
  HardDrives,
  IdentificationCard,
  Info,
  Moon,
  PencilSimple,
  Sparkle,
  Sun,
  TreeStructure,
  UserCircle,
  WifiSlash,
} from "@phosphor-icons/react";
import { useWorkspace } from "../data/store";
import { ownEntries } from "../data/pendingEntries";
import { OFFLINE_WINDOW, readsProgram, type Snapshot } from "../domain/model";
import { activeProgram, programPermission } from "../domain/programs";
import { memberRoleLabel } from "../domain/memberRole";
import { jobTimeText } from "../domain/recordsDay";
import { recordsZoneOf } from "../domain/recordsSettings";
import { deviceOffsetNote } from "../domain/recordsTimeZone";
import {
  IMMEDIATE_EMAILS_PER_DAY,
  wantsAlertEmails,
  wantsUrgentAlertEmails,
} from "../domain/alerts";
import {
  certificateSummary,
  certificationLabels,
  normalizeCertifications,
} from "../domain/certifications";
import {
  formatCents,
  laborRate,
  MAX_RATE_CENTS,
  parseCents,
} from "../domain/costs";
import { CENTS_PER_DOLLAR } from "../domain/costs/units";
import { certificationsEffect } from "../domain/taskCards";
import { emailKeyUnreadable } from "../domain/emailSettings";
import { isOwnerView } from "../domain/ownerView";
import {
  ABOUT_PATH,
  AI_ANCHORS,
  ORGANIZATION_ANCHORS,
  SYSTEM_ANCHORS,
} from "../domain/settingsAnchors";
import { AsyncForm, Field, errorText, safeHref, value } from "./ui";
import {
  Facts,
  IconTile,
  NoticeBar,
  PageHeader,
  Segmented,
  Switch,
  useTheme,
  type IconType,
  type ThemeChoice,
} from "./design";
import { MyCertifications } from "./UserProfile";
import { PasswordBlock } from "./ChangePassword";
import { ProgramDialog } from "./Fleet";
import { AircraftSpruceAccount } from "./AircraftSpruce";
import { FaaKeySettings } from "./FaaKeySettings";
import { AddressVerificationSettings } from "./AddressVerificationSettings";
import { TrackingSettings } from "./TrackingSettings";
import { AssistantSettings } from "./AssistantSettings";
import { McpConnectionsBlock, McpSwitchBlock } from "./McpConnections";
import { DemoBackup } from "./DemoBackup";
import { DeviceAlertsBlock } from "./DeviceAlerts";
import { LargeTextBlock } from "./LargeText";
import { ExpiringDates } from "./ExpiringDates";
import { ProgramExtract, SystemExtract } from "./SettingsExtracts";
import { DeploymentStatus, OffsiteBackups } from "./SettingsSystem";
import { EmailSendingSettings, useEmailSettings } from "./EmailSendingSettings";
import { OrganizationBlocks } from "./SettingsOrganization";
import { Block, Embed, Group, settingsDateTime } from "./SettingsBlock";
import {
  useDeploymentFeatures,
  type DeploymentFeatures,
} from "./useDeploymentFeatures";
import "../styles/screens/settings.css";

type SectionKey =
  | "account"
  | "alerts"
  | "device"
  | "ai"
  | "program"
  | "organization"
  | "system";
const SECTION_META: Record<SectionKey, { label: string; icon: IconType }> = {
  account: { label: "My account", icon: UserCircle },
  alerts: { label: "Alerts", icon: Bell },
  device: { label: "This device", icon: DeviceMobile },
  ai: { label: "AI", icon: Sparkle },
  program: { label: "Flight Program", icon: Buildings },
  organization: { label: "Organization", icon: TreeStructure },
  system: { label: "System", icon: HardDrives },
};
// The block anchors each section holds, so a link to a block marks its
// section current.
const BLOCK_ANCHORS: Partial<Record<SectionKey, readonly string[]>> = {
  ai: AI_ANCHORS,
  organization: ORGANIZATION_ANCHORS,
  system: SYSTEM_ANCHORS,
};
const SECTION_KEYS = Object.keys(SECTION_META) as SectionKey[];
// From just under the top bar and the list's 24px offset (--topbar-h 64px)
// down to 40% of the window: the section crossing it is the one being read.
const SECTION_SPY_TOP_PX = 88;
const SECTION_SPY_BAND = `-${SECTION_SPY_TOP_PX}px 0px -60% 0px`;
// Fractional scroll positions leave the end of the page a pixel short.
const END_OF_PAGE_SLACK_PX = 2;

const MS_PER_DAY = 86_400_000;
const OFFLINE_DAYS = OFFLINE_WINDOW / MS_PER_DAY;

type Program = NonNullable<Snapshot["programs"]>[number];

/**
 * The Settings page: section links (a sticky side column from 1024px wide, a
 * row on top below that), then My account, Alerts and This device for
 * everyone, AI for everyone who may connect an AI tool (and, for system
 * administrators, set up Ask AI and the MCP switch), Flight Program for its
 * administrators, and Organization and System for system administrators.
 * Opening /settings#<section> or /settings#<block anchor> scrolls to it and
 * marks its section current, and the list marks the section being read as
 * the page scrolls.
 *
 * @returns The page; it needs a loaded snapshot.
 */
export function Settings() {
  const s = useWorkspace((x) => x.snapshot)!;
  const hash = useRouterState({ select: (r) => r.location.hash });
  const features = useDeploymentFeatures();
  const sections = visibleSections(s);
  // A password change makes the server forget this device's alerts; keying the
  // alerts block by this count remounts it, so its switch reads what is true.
  const [alertReads, setAlertReads] = useState(0);
  useScrollToHash(hash, hashSection(hash, sections));
  const inView = useSectionInView(sections, hash);
  const current = sectionOf(inView ?? hash, sections);
  return (
    <div className="set-page">
      <PageHeader eyebrow="PREFERENCES" title="Settings" />
      <div className="set-layout">
        <SectionLinks sections={sections} current={current} />
        <div className="set-sections">
          <AccountSection
            onPasswordChanged={() => setAlertReads((n) => n + 1)}
          />
          <AlertsSection email={features.email} alertReads={alertReads} />
          <DeviceSection />
          {sections.includes("ai") && <AiSection />}
          {sections.includes("program") && <ProgramSection />}
          {sections.includes("organization") && (
            <Section id="organization">
              <OrganizationBlocks />
            </Section>
          )}
          {sections.includes("system") && <SystemSection features={features} />}
        </div>
      </div>
    </div>
  );
}

// Plain anchors: a router <Link> to /settings marks every one of them
// aria-current="page" while this page is open.
function SectionLinks({
  sections,
  current,
}: {
  sections: SectionKey[];
  current: SectionKey;
}) {
  const navigate = useNavigate();
  return (
    <nav aria-label="Settings sections" className="ds-segmented set-jump">
      {sections.map((key) => {
        const Icon = SECTION_META[key].icon;
        return (
          <a
            key={key}
            href={`#${key}`}
            aria-current={key === current ? "location" : undefined}
            onClick={(e) => jumpTo(e, key, navigate)}
          >
            <Icon size={17} weight="regular" aria-hidden="true" />
            {SECTION_META[key].label}
          </a>
        );
      })}
    </nav>
  );
}

// The router scrolls to a hash on navigation, but this screen loads on
// demand, so a deep link (or a link from another screen) can arrive before
// the section exists. Scroll once the section is rendered. A block the person
// may not see has no element: its section still opens.
function useScrollToHash(hash: string, section: SectionKey | undefined) {
  useEffect(() => {
    if (!hash) return;
    (
      document.getElementById(hash) ??
      (section && document.getElementById(section))
    )?.scrollIntoView();
  }, [hash, section]);
}

/**
 * The topmost section in the reading band under the top bar, so the section
 * list follows the page as it scrolls. A new hash (a click or a deep link)
 * clears it, so the hash selects until a section next crosses the band. At
 * the end of the page the hash's own section wins while it is on screen: the
 * last sections are too short to scroll up into the band.
 */
function useSectionInView(sections: SectionKey[], hash: string) {
  const [inView, setInView] = useState<SectionKey>();
  const [seenHash, setSeenHash] = useState(hash);
  if (hash !== seenHash) {
    setSeenHash(hash);
    setInView(undefined);
  }
  const shown = sections.join(" ");
  const linked = hashSection(hash, sections);
  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;
    const inBand = new Set<string>();
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((e) => trackInBand(inBand, e));
        const first = SECTION_KEYS.find((k) => inBand.has(k));
        const next = linked && endShows(linked) ? linked : first;
        if (next) setInView(next);
      },
      { rootMargin: SECTION_SPY_BAND },
    );
    for (const key of SECTION_KEYS) {
      const section = document.getElementById(key);
      if (section) observer.observe(section);
    }
    return () => observer.disconnect();
  }, [shown, linked]);
  return inView;
}

// Scrolled as far as the page goes, with the section on screen: below the top
// bar and the band's top, since a section hidden under the bar is not read.
function endShows(key: SectionKey) {
  if (typeof window === "undefined") return false;
  const atEnd =
    window.innerHeight + window.scrollY >=
    document.documentElement.scrollHeight - END_OF_PAGE_SLACK_PX;
  const box = document.getElementById(key)?.getBoundingClientRect();
  return (
    atEnd &&
    !!box &&
    box.bottom > SECTION_SPY_TOP_PX &&
    box.top < window.innerHeight
  );
}

function trackInBand(inBand: Set<string>, e: IntersectionObserverEntry) {
  if (e.isIntersecting) inBand.add(e.target.id);
  else inBand.delete(e.target.id);
}

/** One settings section: an h2 over its cards, deep-linkable by id. */
function Section({ id, children }: { id: SectionKey; children: ReactNode }) {
  const { label } = SECTION_META[id];
  return (
    <section id={id} className="set-section" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>{label}</h2>
      {children}
    </section>
  );
}

/* ─────────────────────────── My account ─────────────────────────── */

function AccountSection({
  onPasswordChanged,
}: {
  onPasswordChanged: () => void;
}) {
  const s = useWorkspace((x) => x.snapshot)!;
  return (
    <Section id="account">
      <Group>
        <AccountFacts s={s} />
      </Group>
      <Group>
        <PasswordBlock onChanged={onPasswordChanged} />
        <CertificationsBlock s={s} />
        <HelpBlock />
      </Group>
    </Section>
  );
}

function HelpBlock() {
  return (
    <Block title="Help">
      <nav aria-label="Help pages" className="set-links">
        <SettingsLink
          to={ABOUT_PATH}
          icon={Info}
          title="About these records"
          sub="How this install keeps its maintenance records."
        />
      </nav>
    </Block>
  );
}

function AccountFacts({ s }: { s: Snapshot }) {
  const program = s.programs?.find((p) => p.uuid === s.activeProgramUuid);
  // A retired board group gives its member nothing (ADR-0026), so it is not
  // listed as one of the groups their access comes from.
  const groups = s.groups
    .filter(
      (g) =>
        s.user.groupIds.includes(g.id) &&
        g.programUuid === s.activeProgramUuid &&
        readsProgram(g),
    )
    .map((g) => g.name);
  return (
    <Block>
      <Facts
        bare
        className="set-facts"
        facts={[
          { label: "Name", value: s.user.name },
          { label: "Email", value: s.user.email },
          {
            label: "Role",
            value: (
              <>
                {memberRoleLabel(s)}
                {groups.length > 0 && (
                  <small>
                    {groups.join(", ")}
                    {program ? ` · ${program.name}` : ""}
                  </small>
                )}
              </>
            ),
          },
        ]}
      />
      <p className="set-hint">
        Your name and email are set by a system administrator; your access by
        your Flight Program administrator.
      </p>
    </Block>
  );
}

function CertificationsBlock({ s }: { s: Snapshot }) {
  const certifications = normalizeCertifications(s.user.certifications ?? []);
  return (
    <Block
      title="Certifications"
      description={`Printed on logbook entries you sign. ${certificationsEffect}`}
      side={
        <MyCertifications
          className="button small"
          label={
            <>
              <PencilSimple size={15} aria-hidden="true" />
              Edit my certifications
            </>
          }
        />
      }
    >
      {certifications.length ? (
        <ul className="set-certs">
          {certifications.map((c) => (
            <li key={c.kind}>
              <IconTile icon={IdentificationCard} size="sm" />
              <span>
                <strong>{certificationLabels[c.kind]}</strong>
                <small>{certificateSummary(c)}</small>
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="set-empty">{legacyLicense(s.user)}</p>
      )}
    </Block>
  );
}

/* ───────────────────────────── Alerts ───────────────────────────── */

function AlertsSection({
  email,
  alertReads,
}: {
  email?: boolean;
  alertReads: number;
}) {
  return (
    <Section id="alerts">
      <Group>
        <AlertEmailBlock email={email} />
        <DeviceAlertsBlock key={alertReads} />
      </Group>
    </Section>
  );
}

// The only place alert email is chosen; online only. The urgent switch
// defaults on for administrators and maintenance members
// (wantsUrgentAlertEmails). A deployment without email shows why instead.
function AlertEmailBlock({ email }: { email?: boolean }) {
  const s = useWorkspace((x) => x.snapshot)!;
  const demo = useWorkspace((x) => x.demo);
  const zone = recordsZoneOf(s);
  const digestTime = zone
    ? `${jobTimeText("digest", zone)}, the records time zone`
    : jobTimeText("digest");
  return (
    <Block
      title="Alert email"
      description="Alerts always appear under the bell. Email can bring them to you too."
    >
      <AlertEmailHint zone={zone} demo={demo} />
      {email === false ? (
        <p className="set-empty">
          Email alerts are not turned on for this deployment. Alerts still
          appear under the bell; a system administrator can set up email under
          Settings → System → Email sending.
        </p>
      ) : (
        <AlertEmailSwitches digestTime={digestTime} />
      )}
    </Block>
  );
}

// The demo sends nothing, so its hours mean nothing; elsewhere a device on
// another offset is told whose "today" the emails judge by.
function AlertEmailHint({ zone, demo }: { zone?: string; demo: boolean }) {
  const [now] = useState(Date.now);
  if (demo)
    return <p className="set-hint">Alert emails run only on a live install.</p>;
  const device = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const note = zone && deviceOffsetNote(zone, now, device);
  return note ? <p className="set-hint">{note}</p> : null;
}

function AlertEmailSwitches({ digestTime }: { digestTime: string }) {
  const s = useWorkspace((x) => x.snapshot)!;
  const { backend, online, connected } = useWorkspace();
  const live = online && connected;
  const digest = useEmailChoice(
    wantsAlertEmails(s.user, s.groups, s.activeProgramUuid),
    (next) => backend!.setAlertEmails(next),
  );
  const urgent = useEmailChoice(
    wantsUrgentAlertEmails(s.user, s.groups, s.activeProgramUuid),
    (next) => backend!.setUrgentAlertEmails(next),
  );
  return (
    <>
      <div className="set-switches">
        <EmailSwitch
          name="emailAlerts"
          label="Email me a daily alert digest"
          hint={`New alerts for your Flight Program once a day at ${digestTime}.`}
          choice={digest}
          live={live}
        />
        <EmailSwitch
          name="urgentAlertEmails"
          label="Email me urgent alerts at once"
          hint={`Urgent ones (a grounded aircraft, an overdue inspection or AD, a component past its limit, an expired date) as soon as they arise. Urgent emails stop at ${IMMEDIATE_EMAILS_PER_DAY} a day for the whole deployment, shared equally between its Flight Programs; past that they come in the next digest.`}
          choice={urgent}
          live={live}
        />
      </div>
      <EmailChoiceNotes live={live} errors={[digest.error, urgent.error]} />
    </>
  );
}

function EmailSwitch({
  name,
  label,
  hint,
  choice,
  live,
}: {
  name: string;
  label: string;
  hint: string;
  choice: ReturnType<typeof useEmailChoice>;
  live: boolean;
}) {
  return (
    <div className="set-switch-row">
      <Switch
        name={name}
        label={label}
        checked={choice.checked}
        disabled={!live || choice.saving}
        onChange={choice.save}
      />
      <p className="set-hint">{hint}</p>
    </div>
  );
}

function EmailChoiceNotes({
  live,
  errors,
}: {
  live: boolean;
  errors: string[];
}) {
  return (
    <>
      {!live && (
        <p className="set-hint set-offline">
          <WifiSlash size={16} aria-hidden="true" /> Reconnect to change alert
          email.
        </p>
      )}
      {errors.filter(Boolean).map((error) => (
        <p role="alert" className="error" key={error}>
          {error}
        </p>
      ))}
    </>
  );
}

// Shows the choice until the snapshot catches up with it, and the stored
// preference again if saving fails.
function useEmailChoice(
  stored: boolean,
  persist: (next: boolean) => Promise<unknown>,
) {
  const [pending, setPending] = useState<{ value: boolean; was: boolean }>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  async function save(next: boolean) {
    setError("");
    setSaving(true);
    setPending({ value: next, was: stored });
    try {
      await persist(next);
    } catch (e) {
      setPending(undefined);
      setError(errorText(e, "Unable to save this setting."));
    } finally {
      setSaving(false);
    }
  }
  const checked = pending && pending.was === stored ? pending.value : stored;
  return { checked, saving, error, save };
}

/* ─────────────────────────── This device ────────────────────────── */

function DeviceSection() {
  const s = useWorkspace((x) => x.snapshot)!;
  const queue = useWorkspace((x) => x.queue);
  const pending = ownEntries(queue, s.user.id).length;
  return (
    <Section id="device">
      <Group>
        <ThemeBlock />
        <LargeTextBlock />
      </Group>
      <Group>
        <OfflineDataBlock s={s} pending={pending} />
      </Group>
    </Section>
  );
}

function ThemeBlock() {
  const { choice, setTheme } = useTheme();
  return (
    <Block
      title="Theme"
      description="Match this device follows its light or dark setting as it changes. The top bar's sun and moon switch it too."
      side={
        <Segmented
          label="Theme"
          className="set-theme"
          options={[
            { value: "light", label: "Light", icon: Sun },
            { value: "dark", label: "Dark", icon: Moon },
            { value: "system", label: "Match this device", icon: CircleHalf },
          ]}
          value={choice}
          onChange={(t) => setTheme(t as ThemeChoice)}
        />
      }
    />
  );
}

function OfflineDataBlock({ s, pending }: { s: Snapshot; pending: number }) {
  return (
    <Block
      title="Offline data"
      description="Flights and discrepancies recorded without a connection wait on this device until they sync."
      side={
        <Link to="/sync" className="button small">
          Open Sync center
          <ArrowRight size={15} aria-hidden="true" />
        </Link>
      }
    >
      <p className="set-hint">
        Offline access on this device lasts until{" "}
        <strong>{settingsDateTime(s.authenticatedAt + OFFLINE_WINDOW)}</strong>{" "}
        ({OFFLINE_DAYS} days after you signed in). Sign in again online before
        then to keep working offline.
      </p>
      <div className="set-offline-row">
        <IconTile
          icon={pending ? ArrowsClockwise : CloudCheck}
          size="sm"
          tone={pending ? "warn" : "good"}
        />
        <p>
          Last snapshot <strong>{settingsDateTime(s.syncedAt)}</strong>
          <span aria-hidden="true"> · </span>
          <strong>
            {pending} pending {pending === 1 ? "entry" : "entries"}
          </strong>
        </p>
      </div>
    </Block>
  );
}

/* ─────────────────────────────── AI ─────────────────────────────── */

// Everyone offered the section manages their own AI tool tokens here; system
// administrators also get the deployment-wide Ask AI and MCP settings above
// them. Each block still checks its own permission, and the server decides.
function AiSection() {
  const isAdmin = useWorkspace((x) => x.snapshot!.user.isAdmin);
  return (
    <Section id="ai">
      {isAdmin && (
        <Group>
          <Embed id="ask-ai">
            <AssistantSettings />
          </Embed>
          <McpSwitchBlock />
        </Group>
      )}
      <Group>
        <McpConnectionsBlock />
      </Group>
    </Section>
  );
}

/* ────────────────────────── Flight Program ───────────────────────── */

function ProgramSection() {
  const s = useWorkspace((x) => x.snapshot)!;
  const [editing, setEditing] = useState(false);
  const programUuid = activeProgram(s);
  const program = s.programs?.find((p) => p.uuid === programUuid);
  return (
    <Section id="program">
      {!program ? (
        <Group>
          <Block>
            <NoticeBar icon={Info} tone="neutral" className="set-inline-notice">
              Choose a Flight Program in the program selector.
            </NoticeBar>
          </Block>
        </Group>
      ) : (
        <ProgramBlocks
          s={s}
          program={program}
          onEdit={() => setEditing(true)}
        />
      )}
      {editing && program && (
        <ProgramDialog program={program} onClose={() => setEditing(false)} />
      )}
    </Section>
  );
}

function ProgramBlocks({
  s,
  program,
  onEdit,
}: {
  s: Snapshot;
  program: Program;
  onEdit: () => void;
}) {
  return (
    <>
      <Group>
        <ProgramDetails s={s} program={program} onEdit={onEdit} />
        <LaborRateSettings s={s} />
      </Group>
      <Group>
        <ExpiringDates scope="program" />
      </Group>
      <Group>
        <Embed>
          <AircraftSpruceAccount />
        </Embed>
        <ProgramExtract s={s} programUuid={program.uuid} />
      </Group>
    </>
  );
}

// The same rule as Flight Programs' "Edit Flight Program details" button.
function ProgramDetails({
  s,
  program,
  onEdit,
}: {
  s: Snapshot;
  program: Program;
  onEdit: () => void;
}) {
  const { online, connected } = useWorkspace();
  const canEdit =
    s.user.isAdmin ||
    (program.uuid === s.activeProgramUuid && programPermission(s, "admin"));
  return (
    <Block
      title="Program details"
      side={
        canEdit && (
          <button
            type="button"
            className="button small"
            disabled={!online || !connected}
            onClick={onEdit}
          >
            <PencilSimple size={15} aria-hidden="true" />
            Edit Flight Program details
          </button>
        )
      }
    >
      <ProgramFacts program={program} />
    </Block>
  );
}

function ProgramFacts({ program }: { program: Program }) {
  const website = safeHref(program.website);
  return (
    <Facts
      bare
      className="set-facts"
      facts={[
        { label: "Name", value: program.name },
        {
          label: "Address",
          value: factLines(postalLines(program), "No address recorded"),
        },
        {
          label: "Contact",
          value: factLines(contactLines(program), "No contact recorded"),
        },
        {
          label: "Website",
          value: website ? (
            <a
              href={website}
              className="standalone-link"
              target="_blank"
              rel="noreferrer"
            >
              {program.website}
            </a>
          ) : (
            "No website recorded"
          ),
        },
      ]}
    />
  );
}

function SettingsLink({
  to,
  icon,
  title,
  sub,
}: {
  to: typeof ABOUT_PATH;
  icon: IconType;
  title: string;
  sub: string;
}) {
  return (
    <Link to={to} className="set-link">
      <IconTile icon={icon} size="sm" />
      <span className="set-link-text">
        <strong>{title}</strong>
        <small>{sub}</small>
      </span>
      <ArrowRight size={18} className="set-link-caret" aria-hidden="true" />
    </Link>
  );
}

/** The active program's default labor rate: the figure, and a form that
 * opens in its place to change it. The backend's settings.laborRate command
 * requires program-admin permission. */
function LaborRateSettings({ s }: { s: Snapshot }) {
  const { online, connected } = useWorkspace();
  // "closed" is idle after the form closed: the Change rate button then takes
  // focus back, so the keyboard stays where the form was.
  const [mode, setMode] = useState<"idle" | "editing" | "closed">("idle");
  const change = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (mode === "closed") change.current?.focus();
  }, [mode]);
  const rate = laborRate(s);
  return (
    <section className="set-block" aria-labelledby="labor-rate-heading">
      <div className="set-block-text">
        <h3 id="labor-rate-heading">Default labor rate</h3>
        <RateFigure rate={rate} />
        <p className="set-hint">
          Applied to labor that maintenance users record. Existing entries keep
          the rate they were recorded with.
        </p>
      </div>
      <div className="set-block-side set-inline-form">
        {mode === "editing" ? (
          <LaborRateForm rate={rate} onClose={() => setMode("closed")} />
        ) : (
          <button
            type="button"
            ref={change}
            className="button small"
            disabled={!online || !connected}
            onClick={() => setMode("editing")}
          >
            <PencilSimple size={15} aria-hidden="true" />
            Change rate
          </button>
        )}
      </div>
    </section>
  );
}

function RateFigure({ rate }: { rate: number | undefined }) {
  if (rate === undefined)
    return <p className="set-empty">No default rate set.</p>;
  return (
    <p className="set-rate">
      <strong>{formatCents(rate)}</strong> per hour
    </p>
  );
}

// Close drops what was typed; Save closes the form once the server has the
// rate, so the figure above is what the snapshot then says.
function LaborRateForm({
  rate,
  onClose,
}: {
  rate: number | undefined;
  onClose: () => void;
}) {
  const { backend, online, connected } = useWorkspace();
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => field.current?.focus(), []);
  return (
    <AsyncForm
      submitLabel="Save"
      disabled={!online || !connected}
      onClose={onClose}
      onSubmit={async (data) => {
        await backend!.costs({
          action: "settings.laborRate",
          laborRateCents: parseCents(value(data, "rate"), MAX_RATE_CENTS),
        });
        onClose();
      }}
    >
      <Field label="Rate per hour (USD)">
        <input
          name="rate"
          ref={field}
          required
          inputMode="decimal"
          defaultValue={
            rate === undefined ? "" : (rate / CENTS_PER_DOLLAR).toFixed(2)
          }
        />
      </Field>
    </AsyncForm>
  );
}

/* ───────────────────────────── System ───────────────────────────── */

function SystemSection({ features }: { features: DeploymentFeatures }) {
  const s = useWorkspace((x) => x.snapshot)!;
  const email = useEmailSettings();
  return (
    <Section id="system">
      <Group>
        <DeploymentStatus
          features={features}
          emailSource={email.status?.source}
          keyUnreadable={!!email.status && emailKeyUnreadable(email.status)}
        />
        <OffsiteBackups />
      </Group>
      <OutsideServicesGroup email={email} />
      <Group>
        <ExpiringDates scope="system" />
      </Group>
      <Group>
        <SystemExtract s={s} />
        <Embed>
          <DemoBackup />
        </Embed>
      </Group>
    </Section>
  );
}

// The outside services this install uses, one row each in one card, so they
// read as the same kind of setting.
function OutsideServicesGroup({
  email,
}: {
  email: ReturnType<typeof useEmailSettings>;
}) {
  return (
    <Group>
      <Embed>
        <FaaKeySettings level={3} />
      </Embed>
      <Embed>
        <AddressVerificationSettings />
      </Embed>
      <EmailSendingSettings email={email} />
      <Embed>
        <TrackingSettings />
      </Embed>
    </Group>
  );
}

// An administrator has the Ask AI settings and the MCP switch; everyone else
// has only their own connections, which an owner view never makes (it has no
// Settings page), so that account would be offered an empty section.
function showsAiSection(s: Snapshot) {
  return s.user.isAdmin || !isOwnerView(s);
}

function visibleSections(s: Snapshot): SectionKey[] {
  return [
    "account",
    "alerts",
    "device",
    ...(showsAiSection(s) ? (["ai"] as const) : []),
    ...(programPermission(s, "admin") ? (["program"] as const) : []),
    ...(s.user.isAdmin ? (["organization", "system"] as const) : []),
  ];
}

// The section a /settings#<hash> opens: the section itself, or the one that
// holds the block the anchor names; none for any other hash.
function hashSection(
  hash: string,
  sections: SectionKey[],
): SectionKey | undefined {
  return sections.find(
    (key) => key === hash || BLOCK_ANCHORS[key]?.includes(hash),
  );
}

// The section a hash opens, else the first.
function sectionOf(hash: string, sections: SectionKey[]): SectionKey {
  return hashSection(hash, sections) ?? sections[0];
}

// A modified or middle click keeps the browser's own behaviour (a new tab or
// window). Scrolling here too lets a tap on the current section, after
// scrolling away, still jump to it.
function jumpTo(
  e: MouseEvent<HTMLAnchorElement>,
  key: SectionKey,
  navigate: ReturnType<typeof useNavigate>,
) {
  if (e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  e.preventDefault();
  void navigate({ to: "/settings", hash: key, hashScrollIntoView: false });
  document.getElementById(key)?.scrollIntoView();
}

// A profile from before certifications were recorded keeps its license.
function legacyLicense(user: Snapshot["user"]) {
  if (!user.licenseNumber) return "No certifications recorded.";
  return `Existing profile license: ${user.certificateType ?? ""} ${user.licenseNumber}`.trim();
}

// A structured address first; a legacy one is its stored lines.
function postalLines(program: Program) {
  const a = program.addressDetails;
  if (!a) return program.address.split("\n").filter(Boolean);
  return [
    a.organization,
    a.street,
    a.street2,
    [a.city, a.region, a.postalCode].filter(Boolean).join(", "),
    a.country,
  ].filter(Boolean);
}

function contactLines(program: Program) {
  const a = program.addressDetails;
  return [
    program.contactName || a?.contactName,
    program.email || a?.email,
    a?.phone,
  ].filter(Boolean);
}

function factLines(lines: (string | undefined)[], empty: string) {
  if (!lines.length) return empty;
  return lines.map((line, i) => (
    <span className="set-line" key={i}>
      {line}
    </span>
  ));
}
