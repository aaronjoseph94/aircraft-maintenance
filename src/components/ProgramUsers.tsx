/**
 * Responsibility: The Administration screen for a Flight Program
 *   administrator (what needs attention, the program's users, permission
 *   groups and aircraft access, and the forms that change them), plus the
 *   CSV export card Settings reuses.
 * Layer: UI. React components; the server enforces every permission shown.
 * Dependencies: react, @tanstack/react-router, @phosphor-icons/react,
 *   src/data/store.ts, src/domain (model, programs, accountRules),
 *   ./AdminOverview, ./AdminPeople, ./AdminGroupCards, ./AdminAircraftAccess,
 *   ./CertificateApprovals, ./PermissionGroupForm, ./Fleet, ./ui, ./design,
 *   src/styles/screens/admin.css (and settings.css for the CSV export card,
 *   which only Settings shows).
 */
import { AdminOverview } from "./AdminOverview";
import { AircraftAccessTable } from "./AdminAircraftAccess";
import { DeletionAnnouncer, GroupCards } from "./AdminGroupCards";
import { PeopleTable, PeopleToolbar, usePeopleView } from "./AdminPeople";
import { CertificateApprovals } from "./CertificateApprovals";
import { Link } from "@tanstack/react-router";
import { GroupForm, OwnAdministrationWarning } from "./PermissionGroupForm";
import { AircraftForm } from "./Fleet";
import {
  RETIRED_BOARD_LABEL,
  type Group,
  type Member,
  type Aircraft,
  type Snapshot,
} from "../domain/model";
import type { PeopleFilter } from "../domain/adminOverview";
import { useId, useState, type ReactNode } from "react";
import {
  Buildings,
  DownloadSimple,
  GearSix,
  Info,
  PencilSimple,
  Plus,
  UserPlus,
  WifiSlash,
} from "@phosphor-icons/react";
import type { Backend } from "../data/backend";
import { useWorkspace } from "../data/store";
import { activeProgram } from "../domain/programs";
import {
  ACCOUNT_NAME_MAX_LENGTH,
  endsOwnAdministration,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  isProgramMember,
} from "../domain/accountRules";
import { AsyncForm, Field, Modal, value } from "./ui";
import { NoticeBar, PageHeader } from "./design";
import "../styles/screens/admin.css";

export { MemberAvatar } from "./AdminPeople";

// Every member here is in a program group, so "No group" would stay empty;
// system administrators are told apart by their status instead.
const PEOPLE_FILTERS: PeopleFilter[] = ["all", "active", "disabled"];

/**
 * A card with an h3 title, optional text, and one download button per CSV
 * table, named "Download <file>.csv".
 *
 * @param props.tables - Table names, in button order.
 * @param props.fileNames - The file name shown for a table; the table name
 *   when absent.
 * @param props.onDownload - Called with the table whose button was pressed.
 */
export function CsvExportCard({
  title,
  children,
  tables,
  fileNames = {},
  onDownload,
}: {
  title: string;
  children?: ReactNode;
  tables: readonly string[];
  fileNames?: Partial<Record<string, string>>;
  onDownload: (table: string) => void;
}) {
  const titleId = useId();
  return (
    <section className="set-extract" aria-labelledby={titleId}>
      <div className="set-extract-head">
        <DownloadSimple size={20} aria-hidden="true" />
        <h3 id={titleId}>{title}</h3>
      </div>
      {children && <p className="set-extract-text">{children}</p>}
      <div className="ds-chips wrap">
        {tables.map((table) => {
          const file = `${fileNames[table] ?? table}.csv`;
          return (
            <button
              type="button"
              className="ds-chip"
              key={table}
              aria-label={`Download ${file}`}
              onClick={() => onDownload(table)}
            >
              {file}
            </button>
          );
        })}
      </div>
    </section>
  );
}

/**
 * The active Flight Program's administration screen: what needs attention,
 * then its users, permission groups and aircraft access, with forms to add a
 * user, add an existing account, edit a member's program access, and add or
 * edit a group or an aircraft. Every change needs a connection.
 *
 * @returns The screen. Saving calls `backend.createProgramUser`,
 *   `updateProgramAccess` or `addExistingProgramUser`, which the server audits;
 *   the group and aircraft forms save themselves.
 */
export function ProgramUsers() {
  const { snapshot: s, online, connected, demo } = useWorkspace();
  const dialogs = useDialogs();
  const enabled = online && connected;
  const props = { roster: programRoster(s!), enabled, dialogs };
  return (
    <div className="adm-page">
      <DeletionAnnouncer />
      <AdministrationHeader {...props} />
      <ConnectionNotices enabled={enabled} demo={demo} />
      <AdminOverview
        members={props.roster.members}
        groups={props.roster.groups}
      />
      <CertificateApprovals />
      <UsersSection {...props} />
      <GroupsSection {...props} />
      <AircraftSection {...props} />
      <SettingsMovedNotice />
      <AdministrationDialogs {...props} />
    </div>
  );
}

type Roster = ReturnType<typeof programRoster>;
type ScreenProps = {
  roster: Roster;
  enabled: boolean;
  dialogs: ReturnType<typeof useDialogs>;
};

function useDialogs() {
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Member | null>(null);
  const [existing, setExisting] = useState(false);
  const [notice, setNotice] = useState("");
  const [group, setGroup] = useState<Group | "new" | null>(null);
  const [aircraft, setAircraft] = useState<Aircraft | "new" | null>(null);
  return {
    ...{ open, setOpen, editing, setEditing, existing, setExisting },
    ...{ notice, setNotice, group, setGroup, aircraft, setAircraft },
  };
}

function programRoster(s: Snapshot) {
  const programUuid = activeProgram(s)!;
  return {
    programUuid,
    program: s.programs?.find((p) => p.uuid === programUuid),
    groups: s.groups.filter((g) => g.programUuid === programUuid),
    members: s.members.filter((m) =>
      isProgramMember(s.groups, m.groupIds, programUuid),
    ),
    aircraft: s.aircraft.filter((a) => a.programUuid === programUuid),
  };
}

function AdministrationHeader({ roster, enabled, dialogs }: ScreenProps) {
  return (
    <PageHeader
      title="Administration"
      eyebrow={roster.program?.name ?? "Flight Program"}
      description="Who can do what in this program."
      actions={
        <>
          <Link className="button adm-secondary" to="/settings" hash="program">
            <Buildings size={18} aria-hidden="true" />
            Flight Program settings
          </Link>
          <button
            className="button primary adm-primary"
            disabled={!enabled}
            onClick={() => dialogs.setOpen(true)}
          >
            <Plus size={18} aria-hidden="true" />
            Add user
          </button>
        </>
      }
    />
  );
}

function ConnectionNotices({
  enabled,
  demo,
}: {
  enabled: boolean;
  demo: boolean;
}) {
  return (
    <>
      {!enabled && (
        <NoticeBar tone="neutral" icon={WifiSlash}>
          Administration requires a connection.
        </NoticeBar>
      )}
      {demo && (
        <NoticeBar tone="warn" icon={Info}>
          <strong>Local demo.</strong> Browser-only; demo users cannot sign in.
        </NoticeBar>
      )}
    </>
  );
}

function UsersSection({ roster, enabled, dialogs }: ScreenProps) {
  const people = usePeopleView(roster.members, roster.groups);
  const action = <AddExistingButton enabled={enabled} dialogs={dialogs} />;
  return (
    <AdminSection
      title="Users"
      count={roster.members.length}
      action={action}
      intro="Everyone with access here, via their permission groups."
    >
      {dialogs.notice && (
        <NoticeBar tone="blue" icon={Info} role="status">
          {dialogs.notice}
        </NoticeBar>
      )}
      {roster.members.length > 0 && (
        <>
          <PeopleToolbar view={people} filters={PEOPLE_FILTERS} />
          <PeopleTable
            view={people}
            actions={(m) => (
              <EditButton
                enabled={enabled}
                onClick={() => dialogs.setEditing(m)}
              >
                Edit program access
              </EditButton>
            )}
          />
        </>
      )}
    </AdminSection>
  );
}

function AddExistingButton({
  enabled,
  dialogs,
}: Pick<ScreenProps, "enabled" | "dialogs">) {
  const addExisting = () => {
    dialogs.setNotice("");
    dialogs.setExisting(true);
  };
  return (
    <button
      className="button small adm-button"
      disabled={!enabled}
      onClick={addExisting}
    >
      <UserPlus size={16} aria-hidden="true" />
      Add existing user
    </button>
  );
}

function GroupsSection({ roster, enabled, dialogs }: ScreenProps) {
  const { groups } = roster;
  const action = (
    <AddButton enabled={enabled} onClick={() => dialogs.setGroup("new")}>
      Add group
    </AddButton>
  );
  return (
    <AdminSection
      title="Permission groups"
      count={groups.length}
      action={action}
      intro="Each grants permissions on some or all aircraft; access adds up across groups."
    >
      {groups.length > 0 && (
        <GroupCards
          groups={groups}
          members={roster.members}
          aircraft={roster.aircraft}
          enabled={enabled}
          onEdit={dialogs.setGroup}
        />
      )}
    </AdminSection>
  );
}

function AircraftSection({ roster, enabled, dialogs }: ScreenProps) {
  const { aircraft } = roster;
  const action = (
    <AddButton enabled={enabled} onClick={() => dialogs.setAircraft("new")}>
      Add aircraft
    </AddButton>
  );
  return (
    <AdminSection
      title="Aircraft"
      count={aircraft.length}
      action={action}
      intro="Who can reach each aircraft. Edit a group or person to change it."
    >
      {aircraft.length > 0 && (
        <AircraftAccessTable
          aircraft={aircraft}
          groups={roster.groups}
          members={roster.members}
          actions={(a) => (
            <EditButton
              enabled={enabled}
              onClick={() => dialogs.setAircraft(a)}
            >
              Edit aircraft
            </EditButton>
          )}
        />
      )}
    </AdminSection>
  );
}

type ButtonProps = {
  enabled: boolean;
  onClick: () => void;
  children: ReactNode;
};

function AddButton({ enabled, onClick, children }: ButtonProps) {
  return (
    <button
      className="button small adm-button"
      disabled={!enabled}
      onClick={onClick}
    >
      <Plus size={15} aria-hidden="true" />
      {children}
    </button>
  );
}

function EditButton({ enabled, onClick, children }: ButtonProps) {
  return (
    <button
      className="button small adm-button"
      disabled={!enabled}
      onClick={onClick}
    >
      <PencilSimple size={15} aria-hidden="true" />
      {children}
    </button>
  );
}

function SettingsMovedNotice() {
  return (
    <NoticeBar icon={GearSix} className="adm-moved">
      Program settings and exports moved to Settings → Flight Program.{" "}
      <Link to="/settings" hash="program">
        Open Flight Program settings
      </Link>
    </NoticeBar>
  );
}

function AdminSection({
  title,
  count,
  action,
  intro,
  children,
}: {
  title: string;
  count: number;
  action?: ReactNode;
  intro: string;
  children: ReactNode;
}) {
  const titleId = useId();
  return (
    <section className="adm-section" aria-labelledby={titleId}>
      <div className="adm-section-head">
        <h2 id={titleId}>{title}</h2>
        <span className="adm-count">{String(count).padStart(2, "0")}</span>
        {action && <div className="adm-section-action">{action}</div>}
      </div>
      <p className="adm-intro">{intro}</p>
      {children}
    </section>
  );
}

function AdministrationDialogs(props: ScreenProps) {
  const { group, aircraft, editing, existing, open } = props.dialogs;
  const { setGroup, setAircraft } = props.dialogs;
  return (
    <>
      {group && <GroupDialog group={group} onClose={() => setGroup(null)} />}
      {aircraft && (
        <AircraftDialog aircraft={aircraft} onClose={() => setAircraft(null)} />
      )}
      {(editing || existing) && <ProgramAccessDialog {...props} />}
      {open && <AddUserDialog {...props} />}
    </>
  );
}

function GroupDialog({
  group,
  onClose,
}: {
  group: Group | "new";
  onClose: () => void;
}) {
  const isNew = group === "new";
  return (
    <Modal
      title={isNew ? "Create permission group" : "Edit permission group"}
      onClose={onClose}
    >
      <GroupForm initial={isNew ? undefined : group} onDone={onClose} />
    </Modal>
  );
}

function AircraftDialog({
  aircraft,
  onClose,
}: {
  aircraft: Aircraft | "new";
  onClose: () => void;
}) {
  const isNew = aircraft === "new";
  return (
    <Modal title={isNew ? "Add aircraft" : "Edit aircraft"} onClose={onClose}>
      <AircraftForm initial={isNew ? undefined : aircraft} onDone={onClose} />
    </Modal>
  );
}

// Edits a member's groups in this program, or, with no member, gives an
// existing account the program's groups by email.
function ProgramAccessDialog({ roster, enabled, dialogs }: ScreenProps) {
  const { backend, snapshot } = useWorkspace();
  const member = dialogs.editing;
  const [locksOut, setLocksOut] = useState(false);
  const close = () => {
    dialogs.setEditing(null);
    dialogs.setExisting(false);
  };
  const submit = async (d: FormData) => {
    await saveProgramAccess(backend!, roster, member, d, dialogs.setNotice);
    close();
  };
  const title = member ? "Edit program access" : "Add existing user";
  return (
    <Modal title={title} onClose={close}>
      <AsyncForm
        disabled={!enabled}
        submitLabel="Save program access"
        onSubmit={submit}
        onChange={(d) =>
          setLocksOut(!!member && endsOwnAccess(snapshot!, roster, member, d))
        }
      >
        <ProgramLine name={roster.program?.name} />
        <MemberOrEmail member={member} />
        <fieldset className="adm-checks">
          <legend>Permission groups</legend>
          <GroupChoices groups={roster.groups} checked={member?.groupIds} />
        </fieldset>
        {member && <RemoveAccessChoice locksOut={locksOut} />}
        <p className="muted">
          Changes apply only to this Flight Program. Access to other programs
          and account credentials stay unchanged.
        </p>
      </AsyncForm>
    </Modal>
  );
}

// A member's remove choice, with the warning shown while the chosen access
// would end the signed-in user's own administrator access.
function RemoveAccessChoice({ locksOut }: { locksOut: boolean }) {
  return (
    <>
      <label className="checkbox adm-remove">
        <input type="checkbox" name="remove" />
        Remove access to this Flight Program
      </label>
      {locksOut && <OwnAdministrationWarning />}
    </>
  );
}

// Whether the access chosen in the form would end the signed-in user's own
// administrator access to the program, which the server refuses.
function endsOwnAccess(
  s: Snapshot,
  { programUuid, groups }: Roster,
  member: Member,
  d: FormData,
) {
  if (member.id !== s.user.id) return false;
  const local = new Set(groups.map((g) => g.id));
  const chosen = d.has("remove") ? [] : d.getAll("group").map(String);
  const groupIds = [
    ...s.user.groupIds.filter((id) => !local.has(id)),
    ...chosen,
  ];
  const user = { ...s.user, groupIds };
  return endsOwnAdministration(programUuid, s, { ...s, user });
}

async function saveProgramAccess(
  backend: Backend,
  { programUuid }: Roster,
  member: Member | null,
  d: FormData,
  onNotice: (notice: string) => void,
) {
  const ids = d.getAll("group").map(String);
  if (member)
    return backend.updateProgramAccess(
      member.id,
      programUuid,
      ids,
      d.has("remove"),
    );
  // The reply is the same whether or not the account exists, so the notice
  // never reveals which emails have accounts.
  onNotice(
    await backend.addExistingProgramUser(value(d, "email"), programUuid, ids),
  );
}

function MemberOrEmail({ member }: { member: Member | null }) {
  if (member)
    return (
      <p className="adm-form-member">
        {member.name} · {member.email}
      </p>
    );
  return (
    <Field label="Existing account email">
      <input type="email" name="email" required />
    </Field>
  );
}

function AddUserDialog({ roster, enabled, dialogs }: ScreenProps) {
  const { backend } = useWorkspace();
  const onClose = () => dialogs.setOpen(false);
  const submit = async (d: FormData) => {
    await backend!.createProgramUser(
      value(d, "email"),
      value(d, "name"),
      value(d, "password"),
      roster.programUuid,
      d.getAll("group").map(String),
    );
    onClose();
  };
  return (
    <Modal title="Add user" onClose={onClose}>
      <AsyncForm
        key={roster.programUuid}
        disabled={!enabled}
        submitLabel="Create account"
        onSubmit={submit}
      >
        <ProgramLine name={roster.program?.name} />
        <NewAccountFields />
        <fieldset className="adm-checks">
          <legend>Permission groups</legend>
          <p className="muted">
            If you select no groups, Observers provides read-only access. Select
            other groups for additional permissions.
          </p>
          <GroupChoices groups={roster.groups} />
        </fieldset>
      </AsyncForm>
    </Modal>
  );
}

function NewAccountFields() {
  return (
    <>
      <Field label="Full name">
        <input name="name" required maxLength={ACCOUNT_NAME_MAX_LENGTH} />
      </Field>
      <Field label="Email">
        <input name="email" type="email" required autoComplete="off" />
      </Field>
      <Field
        label="Initial password"
        hint={`At least ${PASSWORD_MIN_LENGTH} characters; common passwords are refused.`}
      >
        <input
          name="password"
          type="password"
          required
          minLength={PASSWORD_MIN_LENGTH}
          maxLength={PASSWORD_MAX_LENGTH}
          autoComplete="new-password"
        />
      </Field>
    </>
  );
}

function ProgramLine({ name }: { name: string | undefined }) {
  return (
    <p className="adm-form-program">
      Flight Program: <strong>{name}</strong>
    </p>
  );
}

function GroupChoices({
  groups,
  checked,
}: {
  groups: Group[];
  checked?: string[];
}) {
  return (
    <>
      {groups.map((g) => (
        <label key={g.id} className="checkbox">
          <input
            type="checkbox"
            name="group"
            value={g.id}
            defaultChecked={checked?.includes(g.id)}
          />
          {g.name}
          {groupNote(g)}
        </label>
      ))}
    </>
  );
}

// A retired board group grants nothing whatever else it stores (ADR-0026), so
// its note stands alone and never names a role it does not give.
function groupNote(g: Group): string {
  if (g.board) return ` (${RETIRED_BOARD_LABEL})`;
  const admin = g.programAdmin ? " (Flight Program administrator)" : "";
  return admin + (g.owner ? " (Aircraft owner, read-only)" : "");
}
