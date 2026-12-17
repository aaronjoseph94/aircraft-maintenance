/**
 * Responsibility: The Administration screen for system administrators: the
 *   overview, then users, permission groups and aircraft access as tabs, and
 *   the dialogs that change them.
 * Layer: UI. React components; the server enforces every permission shown.
 * Dependencies: react, @tanstack/react-router, @phosphor-icons/react,
 *   src/data/store.ts, src/data/backend.ts (types), src/domain (programs,
 *   model, groupAccessReview, accountRules, usersByGroup),
 *   ./AdminOverview, ./AdminPeople, ./AdminGroupCards, ./AdminAircraftAccess,
 *   ./CertificateApprovals, ./PermissionGroupForm, ./GroupAccessReview,
 *   ./ProgramUsers, ./UserProfile, ./Fleet, ./charts, ./ui, ./design,
 *   src/styles/screens/admin.css.
 *
 * Each task has one place: people under Users, what a group grants under
 * Permission groups, who reaches an aircraft under Aircraft. The overview
 * above the tabs points at what needs attention.
 */
import { AdminOverview } from "./AdminOverview";
import { AircraftAccessTable } from "./AdminAircraftAccess";
import { DeletionAnnouncer, GroupCards } from "./AdminGroupCards";
import { PeopleTable, PeopleToolbar, usePeopleView } from "./AdminPeople";
import { CertificateApprovals } from "./CertificateApprovals";
import { GroupForm } from "./PermissionGroupForm";
import { GroupAccessNotice, useGroupAccessReview } from "./GroupAccessReview";
import { ProgramUsers } from "./ProgramUsers";
import { BarChart } from "./charts";
import { usersByGroup } from "../domain/usersByGroup";
import { programPermission } from "../domain/programs";
import { UserProfileForm } from "./UserProfile";
import { AircraftForm } from "./Fleet";
import { useMemo, useState } from "react";
import {
  AirplaneTilt,
  FolderLock,
  Info,
  Key,
  PencilSimple,
  Plus,
  Users,
  WifiSlash,
} from "@phosphor-icons/react";
import { useWorkspace } from "../data/store";
import type { Backend } from "../data/backend";
import type { Group, Member, Snapshot } from "../domain/model";
import type { GroupAccessReport } from "../domain/groupAccessReview";
import { AsyncForm, Field, Modal, errorText } from "./ui";
import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
} from "../domain/accountRules";
import {
  EmptyState,
  NoticeBar,
  PageHeader,
  SectionHeading,
  Segmented,
} from "./design";
import "../styles/screens/admin.css";

type AdminTab = "users" | "groups" | "aircraft";
type NewDialog = "user" | "group" | "aircraft";
type AdminDialog = NewDialog | Member | Group;
type UserActions = {
  enabled: boolean;
  demo: boolean;
  onEdit: (member: Member) => void;
  onReset: (member: Member) => void;
};
type Dialogs = ReturnType<typeof useAdminDialogs>;
type Screen = ReturnType<typeof useAdminScreen>;
type FormProps = {
  dialog: AdminDialog;
  reports: GroupAccessReport[];
  onClose: () => void;
  onGroupDone: () => void;
};

const TABS = [
  { value: "users", label: "Users", icon: Users },
  { value: "groups", label: "Permission groups", icon: FolderLock },
  { value: "aircraft", label: "Aircraft", icon: AirplaneTilt },
];
const USER_SERIES = [{ key: "users", label: "Active users" }];
const CHART_HEIGHT = 180;
// People come in whole numbers: an axis tick between two counts shows no
// label.
const wholeUsers = (count: number) =>
  Number.isInteger(count) ? String(count) : "";
const ADD_BUTTON: Record<AdminTab, { label: string; dialog: NewDialog }> = {
  users: { label: "Add user", dialog: "user" },
  groups: { label: "Add group", dialog: "group" },
  aircraft: { label: "Add aircraft", dialog: "aircraft" },
};

/**
 * Administration decides who can do what: users, permission groups and
 * aircraft access; Settings holds how the app behaves. A program
 * administrator who is not an app administrator sees the program's users
 * instead. Every change needs a connection.
 */
export function Administration() {
  const s = useWorkspace().snapshot!;
  if (s.user.isAdmin) return <SystemAdministration s={s} />;
  return programPermission(s, "admin") ? (
    <ProgramUsers key={s.activeProgramUuid} />
  ) : (
    <EmptyState title="Administrator access required" />
  );
}

function SystemAdministration({ s }: { s: Snapshot }) {
  const { backend, demo } = useWorkspace();
  const screen = useAdminScreen(s);
  const { tab, enabled, dialogs, access } = screen;
  return (
    <div className="adm-page">
      <DeletionAnnouncer />
      <AdminHeader
        tab={tab}
        enabled={enabled}
        demo={demo}
        onAdd={() => dialogs.setDialog(ADD_BUTTON[tab].dialog)}
      />
      <AdminOverview
        members={s.members}
        groups={screen.groups}
        allGroups={s.groups}
        onShowUngrouped={screen.showUngrouped}
        onShowGroups={() => screen.setTab("groups")}
      />
      <CertificateApprovals />
      <AdminTabs s={s} screen={screen} demo={demo} backend={backend} />
      <AdminDialogs {...dialogs} reports={access.reports} enabled={enabled} />
    </div>
  );
}

// One card holds the tab bar, a line on what the tab shows, and the tab's
// list, so the list reads as part of the tab that chose it.
function AdminTabs({
  s,
  screen,
  demo,
  backend,
}: {
  s: Snapshot;
  screen: Screen;
  demo: boolean;
  backend: Backend | null | undefined;
}) {
  const { tab } = screen;
  return (
    <>
      <div className="adm-card">
        <Segmented
          label="Administration sections"
          className="adm-tabs"
          options={TABS}
          value={tab}
          onChange={(t) => screen.setTab(t as AdminTab)}
        />
        {/* Keyed by tab, so each tab's content eases in when it is chosen. */}
        <div key={tab} className="adm-panel">
          <p className="adm-intro">
            <TabIntro s={s} screen={screen} />
          </p>
          {tab === "users" && <UsersPanel screen={screen} demo={demo} />}
          {tab === "groups" && (
            <GroupsPanel s={s} screen={screen} backend={backend} />
          )}
          {tab === "aircraft" && <AircraftPanel s={s} screen={screen} />}
        </div>
      </div>
      {tab === "users" && <UsersByGroup s={s} />}
    </>
  );
}

// The screen's state: the tab, the open dialog, the people search, and the
// group access check, which is asked only while its tab shows and only for a
// system administrator.
function useAdminScreen(s: Snapshot) {
  const { online, connected } = useWorkspace();
  const [tab, setTab] = useState<AdminTab>("users");
  const dialogs = useAdminDialogs();
  const people = usePeopleView(s.members, s.groups);
  const enabled = online && connected;
  const access = useGroupAccessReview(
    s.user.isAdmin && tab === "groups" && enabled,
    dialogs.groupSaves,
  );
  const groups = s.groups.filter((g) => g.programUuid === s.activeProgramUuid);
  const showUngrouped = () => {
    people.setQuery("");
    people.setFilter("nogroup");
    setTab("users");
  };
  return {
    tab,
    setTab,
    dialogs,
    people,
    enabled,
    access,
    groups,
    showUngrouped,
  };
}

function useAdminDialogs() {
  const [dialog, setDialog] = useState<AdminDialog | null>(null),
    [reset, setReset] = useState<Member | null>(null),
    // Bumped when a group form closes, so the access check runs again even
    // when a save left the group's fields as they were.
    [groupSaves, setGroupSaves] = useState(0);
  const groupDone = () => {
    setDialog(null);
    setGroupSaves((n) => n + 1);
  };
  return {
    dialog,
    setDialog,
    reset,
    setReset,
    groupSaves,
    groupDone,
  };
}

function AdminDialogs({
  reports,
  enabled,
  ...d
}: Dialogs & { reports: GroupAccessReport[]; enabled: boolean }) {
  return (
    <>
      {d.dialog && (
        <AdminForm
          dialog={d.dialog}
          reports={reports}
          onClose={() => d.setDialog(null)}
          onGroupDone={d.groupDone}
        />
      )}
      {d.reset && (
        <ResetPassword
          member={d.reset}
          enabled={enabled}
          onClose={() => d.setReset(null)}
        />
      )}
    </>
  );
}

// A group in another program is edited with that program active, so its
// aircraft can be listed. A failed switch shows as the workspace error.
async function editReviewed(
  report: GroupAccessReport,
  s: Snapshot,
  backend: Backend | null | undefined,
  onGroup: (group: Group) => void,
) {
  try {
    if (report.programUuid !== s.activeProgramUuid)
      await backend!.selectProgram(report.programUuid);
    const group = useWorkspace
      .getState()
      .snapshot?.groups.find((g) => g.id === report.groupId);
    if (group) onGroup(group);
  } catch (error) {
    useWorkspace.setState({
      error: errorText(error, "Unable to switch Flight Program."),
    });
  }
}

function AdminHeader({
  tab,
  enabled,
  demo,
  onAdd,
}: {
  tab: AdminTab;
  enabled: boolean;
  demo: boolean;
  onAdd: () => void;
}) {
  return (
    <>
      <PageHeader
        eyebrow="WORKSPACE MANAGEMENT"
        title="Administration"
        description="Who can do what, on which aircraft."
        actions={
          <button
            className="button primary adm-primary"
            disabled={!enabled}
            onClick={onAdd}
          >
            <Plus size={18} aria-hidden="true" />
            {ADD_BUTTON[tab].label}
          </button>
        }
      />
      <AdminNotices enabled={enabled} demo={demo} />
    </>
  );
}

function AdminNotices({ enabled, demo }: { enabled: boolean; demo: boolean }) {
  return (
    <>
      {!enabled && (
        <NoticeBar tone="neutral" icon={WifiSlash}>
          Administration requires a connection.
        </NoticeBar>
      )}
      {demo && (
        <NoticeBar tone="warn" icon={Info}>
          <strong>Local demo.</strong> Browser-only; no sign-in or stored
          passwords.
        </NoticeBar>
      )}
    </>
  );
}

function UsersPanel({ screen, demo }: { screen: Screen; demo: boolean }) {
  const { people, dialogs, enabled } = screen;
  const actions = {
    enabled,
    demo,
    onEdit: dialogs.setDialog,
    onReset: dialogs.setReset,
  };
  return (
    <>
      <PeopleToolbar view={people} />
      <PeopleTable
        view={people}
        label="Users"
        actions={(user) => <UserButtons user={user} {...actions} />}
      />
    </>
  );
}

function GroupsPanel({
  s,
  screen,
  backend,
}: {
  s: Snapshot;
  screen: Screen;
  backend: Backend | null | undefined;
}) {
  const { enabled, access } = screen;
  const onEdit = screen.dialogs.setDialog;
  return (
    <>
      <GroupAccessNotice
        {...access}
        activeProgramUuid={s.activeProgramUuid}
        disabled={!enabled}
        onEdit={(r) => void editReviewed(r, s, backend, onEdit)}
      />
      <GroupList s={s} screen={screen} />
    </>
  );
}

function GroupList({ s, screen }: { s: Snapshot; screen: Screen }) {
  if (!screen.groups.length) {
    return (
      <EmptyState title="No permission groups">
        Create a group, set its access, then add people.
      </EmptyState>
    );
  }
  return (
    <GroupCards
      groups={screen.groups}
      members={s.members}
      aircraft={s.aircraft}
      label="Permission groups"
      enabled={screen.enabled}
      onEdit={screen.dialogs.setDialog}
    />
  );
}

function AircraftPanel({ s, screen }: { s: Snapshot; screen: Screen }) {
  if (!s.aircraft.length)
    return (
      <EmptyState title="Add your first aircraft">
        Use verified opening meter readings and counters.
      </EmptyState>
    );
  return (
    <AircraftAccessTable
      aircraft={s.aircraft}
      groups={screen.groups}
      members={s.members}
      label="Aircraft"
    />
  );
}

function TabIntro({ s, screen }: { s: Snapshot; screen: Screen }) {
  if (screen.tab === "users")
    return <>People get access through their permission groups.</>;
  if (screen.tab === "groups") {
    const program = s.programs?.find((p) => p.uuid === s.activeProgramUuid);
    return (
      <>
        Permission groups in {program?.name ?? "this Flight Program"}, each
        covering some or all aircraft.
      </>
    );
  }
  return <AircraftIntro onEditGroup={() => screen.setTab("groups")} />;
}

function AircraftIntro({ onEditGroup }: { onEditGroup: () => void }) {
  return (
    <>
      Who reaches each aircraft. To change it,{" "}
      <button type="button" className="text-button" onClick={onEditGroup}>
        edit a permission group
      </button>
      .
    </>
  );
}

// Shown once any group exists. admin.css hides it on a phone, where each
// user's row already names their groups.
function UsersByGroup({ s }: { s: Snapshot }) {
  const rows = useMemo(
    () =>
      usersByGroup(s.members, s.groups, s.programs).map((g) => ({
        label: g.label,
        values: { users: g.users },
      })),
    [s.members, s.groups, s.programs],
  );
  if (!rows.length) return null;
  return (
    <section className="ds-section adm-chart">
      <SectionHeading
        title="Users by permission group"
        note="Active accounts; a user in two groups counts in both"
      />
      <div className="ds-card">
        <BarChart
          label="Active users by permission group"
          categoryLabel="Permission group"
          rows={rows}
          series={USER_SERIES}
          format={wholeUsers}
          wholeNumbers
          height={CHART_HEIGHT}
        />
      </div>
    </section>
  );
}

function UserButtons({ user, ...a }: UserActions & { user: Member }) {
  return (
    <>
      <button
        className="button small adm-button"
        disabled={!a.enabled}
        onClick={() => a.onEdit(user)}
      >
        <PencilSimple size={15} aria-hidden="true" />
        Edit access
      </button>
      <button
        className="button small adm-button"
        disabled={!a.enabled || a.demo}
        onClick={() => a.onReset(user)}
      >
        <Key size={15} aria-hidden="true" />
        Reset password
      </button>
    </>
  );
}

function AdminForm(props: FormProps) {
  return (
    <Modal title={dialogTitle(props.dialog)} onClose={props.onClose}>
      <DialogForm {...props} />
    </Modal>
  );
}

function dialogTitle(dialog: AdminDialog) {
  if (dialog === "user") return "Create user";
  if (dialog === "aircraft") return "Add aircraft";
  if (dialog === "group") return "Create permission group";
  return "email" in dialog ? "Edit user access" : "Edit permission group";
}

function DialogForm({ dialog, reports, onClose, onGroupDone }: FormProps) {
  if (dialog === "user") return <UserProfileForm onDone={onClose} />;
  if (dialog === "aircraft") return <AircraftForm onDone={onClose} />;
  if (typeof dialog === "object" && "email" in dialog)
    return <UserProfileForm initial={dialog} onDone={onClose} />;
  const group = dialog === "group" ? undefined : dialog;
  return (
    <GroupForm
      initial={group}
      review={group && reports.find((r) => r.groupId === group.id)}
      onDone={onGroupDone}
      onCancel={onClose}
    />
  );
}

function ResetPassword({
  member,
  enabled,
  onClose,
}: {
  member: Member;
  enabled: boolean;
  onClose: () => void;
}) {
  const { backend } = useWorkspace();
  return (
    <Modal title={`Reset password · ${member.name}`} onClose={onClose}>
      <AsyncForm
        disabled={!enabled}
        submitLabel="Reset password"
        onSubmit={async (data) => {
          await backend!.resetPassword(
            member.id,
            String(data.get("password") ?? ""),
          );
          onClose();
        }}
      >
        <NewPasswordField />
        <p className="muted">
          Existing sessions will be revoked when the device reconnects.
        </p>
      </AsyncForm>
    </Modal>
  );
}

function NewPasswordField() {
  return (
    <Field
      label="New password"
      hint={`At least ${PASSWORD_MIN_LENGTH} characters; common passwords are refused.`}
    >
      <input
        type="password"
        name="password"
        minLength={PASSWORD_MIN_LENGTH}
        maxLength={PASSWORD_MAX_LENGTH}
        required
        autoComplete="new-password"
      />
    </Field>
  );
}
