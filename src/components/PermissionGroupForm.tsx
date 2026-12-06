/**
 * Responsibility: The permission group form: name, Flight Program, what
 *   members can do (permissions, or an owner, board or administrator role),
 *   aircraft access, a summary of the effect before saving, and the warning
 *   against removing your own administrator access.
 * Layer: UI. React components; its checks are a preview, and convex/admin.ts
 *   applies the same rules on save.
 * Dependencies: src/data/store.ts, src/domain (model, groupAircraft,
 *   groupAccessReview, accountRules, adminOverview), ./ui.tsx,
 *   ./design.tsx, ./GroupAccessReview.tsx.
 */
import { useState } from "react";
import { Warning } from "@phosphor-icons/react";
import { useWorkspace } from "../data/store";
import type { Group, Permission, Snapshot } from "../domain/model";
import {
  assertGroupAircraftChoice,
  CHOOSE_GROUP_AIRCRAFT,
  listsAllAircraft,
} from "../domain/groupAircraft";
import type { GroupAccessReport } from "../domain/groupAccessReview";
import {
  endsOwnAdministration,
  OWN_ADMINISTRATION_REQUIRED,
} from "../domain/accountRules";
import { activeGroupMembers } from "../domain/adminOverview";
import { AsyncForm, Field, value } from "./ui";
import { NoticeBar } from "./design";
import { accessSummary } from "./GroupAccessReview";

// The limit convex/admin.ts enforces.
const GROUP_NAME_MAX_LENGTH = 100;
// Every group can read its aircraft; these are added to that. Each says, in
// plain words, what ticking it lets a member do.
const PERMISSION_CHOICES = [
  ["flight", "Add flights", "Log flights on the group's aircraft."],
  [
    "discrepancy",
    "Report discrepancies",
    "Report a problem found on an aircraft.",
  ],
  [
    "resolve",
    "Resolve discrepancies online",
    "Close reported discrepancies. Needs a connection.",
  ],
  [
    "maintenance",
    "Manage inspections and components online",
    "Record inspections, ADs and components. Needs a connection.",
  ],
  [
    "tracking",
    "See flight tracking",
    "See aircraft positions and routes once tracking is on, and start paid lookups.",
  ],
] as const;
const MEMBERS_NAMED = 3;

type AircraftScope = "all" | "selected" | "";
type GroupDraft = ReturnType<typeof useGroupDraft>;

/**
 * The form that creates or edits a permission group. "All aircraft in this
 * program" must be chosen explicitly (#34); owner groups name their aircraft
 * and read only; board groups read only. Saving checks the aircraft choice
 * first, as the server does.
 *
 * @param props.initial - The group to edit; a new group without it.
 * @param props.review - Set when the change log does not show that this
 *   group's all-aircraft access was chosen (groupAccessReview): the form asks
 *   for the choice again.
 * @param props.onDone - Called after the group is saved.
 * @param props.onCancel - Called by the footer's Close button, which leaves
 *   without saving; defaults to `onDone`. Escape, the scrim and Back still
 *   ask before discarding input (Dialog).
 * @throws From saving, shown in the form: CHOOSE_GROUP_AIRCRAFT without an
 *   aircraft choice, or a refusal from assertGroupAircraftChoice.
 */
export function GroupForm({
  initial,
  review,
  onDone,
  onCancel = onDone,
}: {
  initial?: Group;
  review?: GroupAccessReport;
  onDone: () => void;
  onCancel?: () => void;
}) {
  const { snapshot, backend, online, connected } = useWorkspace();
  const draft = useGroupDraft(snapshot!, initial, review);
  return (
    <AsyncForm
      disabled={!online || !connected}
      onClose={onCancel}
      onSubmit={async (data) => {
        await backend!.saveGroup(groupToSave(data, initial, draft));
        onDone();
      }}
    >
      <GroupNameField name={initial?.name} />
      <ProgramSelect draft={draft} locked={!!initial?.programUuid} />
      <PermissionsSection
        initial={initial}
        readOnly={draft.owner || draft.board}
      />
      <RoleFlags draft={draft} />
      {initial && endsOwnAccess(draft, initial) && <OwnAdministrationWarning />}
      <AircraftAccess draft={draft} review={review} />
      <BeforeSaving draft={draft} initial={initial} />
    </AsyncForm>
  );
}

/**
 * Warns, before saving, that a change would end the signed-in user's own
 * Flight Program administrator access, which the server refuses. The member
 * access form shows it too.
 */
export function OwnAdministrationWarning() {
  return (
    <NoticeBar tone="warn" icon={Warning} role="status">
      {OWN_ADMINISTRATION_REQUIRED}
    </NoticeBar>
  );
}

function useGroupDraft(
  s: Snapshot,
  initial?: Group,
  review?: GroupAccessReport,
) {
  const [programUuid, setProgramUuid] = useState(
    initial?.programUuid ?? s.activeProgramUuid ?? "",
  );
  const [owner, setOwner] = useState(!!initial?.owner);
  const [board, setBoard] = useState(!!initial?.board);
  const [programAdmin, setProgramAdmin] = useState(!!initial?.programAdmin);
  const [scope, setScope] = useState(initialScope(initial, review));
  const [selected, setSelected] = useState(initial?.aircraftIds ?? []);
  const access = aircraftAccess(s, initial, programUuid, selected);
  const toggle = (uuid: string, on: boolean) => {
    setSelected((ids) =>
      on ? [...ids, uuid] : ids.filter((id) => id !== uuid),
    );
    // Checking an aircraft is choosing selected aircraft.
    if (on && !owner) setScope("selected");
  };
  const state = { programUuid, owner, board, programAdmin, scope, selected };
  const setters = {
    setProgramUuid,
    setOwner,
    setBoard,
    setProgramAdmin,
    setScope,
  };
  const all = !owner && scope === "all";
  return { s, ...state, ...setters, ...access, toggle, all };
}

// "All aircraft in this program" is an explicit choice, never the result of
// an empty checklist (#34). A new group starts with neither chosen, and so
// does a group whose all-aircraft access the change log cannot confirm.
function initialScope(
  initial?: Group,
  review?: GroupAccessReport,
): AircraftScope {
  if (!initial || review) return "";
  return listsAllAircraft(initial) ? "all" : "selected";
}

// The snapshot holds the active program's fleet only. For a group of another
// program the group's aircraft cannot be shown, so they are kept for the
// server to check against that program. In the active program, ids no longer
// listed left it and are dropped.
function aircraftAccess(
  s: Snapshot,
  initial: Group | undefined,
  programUuid: string,
  selected: string[],
) {
  const listed = s.aircraft.filter((a) => a.programUuid === programUuid);
  const isListed = (id: string) => listed.some((a) => a.uuid === id);
  const fleetShown = !!programUuid && programUuid === s.activeProgramUuid;
  const kept = fleetShown
    ? []
    : (initial?.aircraftIds ?? []).filter((id) => !isListed(id));
  const checked = listed.filter((a) => selected.includes(a.uuid));
  const departed =
    fleetShown &&
    !!initial?.aircraftIds.length &&
    !initial.aircraftIds.some(isListed);
  const aircraftIds = [...checked.map((a) => a.uuid), ...kept];
  return { listed, fleetShown, checked, departed, aircraftIds };
}

// Whether the group's administrator, owner and board choices would end the
// signed-in user's own administrator access to its program. Every saved group
// keeps read access, so only these flags can.
function endsOwnAccess(draft: GroupDraft, initial: Group) {
  const { s, owner, board } = draft;
  const programAdmin = !owner && !board && draft.programAdmin;
  const edited = { ...initial, programAdmin, owner, board };
  const groups = s.groups.map((g) => (g.id === initial.id ? edited : g));
  return endsOwnAdministration(initial.programUuid ?? "", s, { ...s, groups });
}

function groupToSave(
  data: FormData,
  initial: Group | undefined,
  draft: GroupDraft,
) {
  const { owner, board, scope, all } = draft;
  const permissions = data.getAll("permissions").map(String) as Permission[];
  const readOnly = owner || board;
  const group = {
    id: initial?.id,
    programUuid: draft.programUuid,
    programAdmin: !readOnly && draft.programAdmin,
    owner,
    board,
    name: value(data, "name"),
    permissions: readOnly
      ? ["read" as const]
      : [...new Set<Permission>(["read", ...permissions])],
    aircraftIds: all ? [] : draft.aircraftIds,
    // Unset only while no choice was made (owners have none to make).
    allAircraft: owner || !scope ? undefined : all,
  };
  // An ordinary group always needs a choice here, even one the server would
  // still accept unchanged.
  if (!owner && !group.programAdmin && !scope)
    throw new Error(CHOOSE_GROUP_AIRCRAFT);
  // Same rule the server applies, shown before the round trip.
  assertGroupAircraftChoice(initial, group);
  return group;
}

function GroupNameField({ name }: { name?: string }) {
  return (
    <Field label="Group name">
      <input
        name="name"
        required
        maxLength={GROUP_NAME_MAX_LENGTH}
        defaultValue={name}
      />
    </Field>
  );
}

function ProgramSelect({
  draft: { s, programUuid, setProgramUuid },
  locked,
}: {
  draft: GroupDraft;
  locked: boolean;
}) {
  return (
    <Field label="Flight Program">
      <select
        value={programUuid}
        onChange={(e) => setProgramUuid(e.target.value)}
        disabled={locked}
        required
      >
        <option value="">Select Flight Program</option>
        {s.programs
          ?.filter((p) => s.user.isAdmin || p.uuid === s.activeProgramUuid)
          .map((p) => (
            <option key={p.uuid} value={p.uuid}>
              {p.name}
            </option>
          ))}
      </select>
    </Field>
  );
}

// A group is one reduced view at most: choosing owner or board clears the
// other, and either one rules out administrator rights.
function RoleFlags({ draft }: { draft: GroupDraft }) {
  const { owner, board, programAdmin } = draft;
  const readOnly = owner || board;
  return (
    <fieldset className="adm-checks">
      <legend>Special roles</legend>
      <p className="muted">
        Off for ordinary groups. Owner and board: read-only. Administrator:
        whole program.
      </p>
      <RoleCheck
        label="Aircraft owner (read-only owner portal)"
        checked={owner}
        onChange={(on) => {
          draft.setOwner(on);
          if (on) draft.setBoard(false);
        }}
      />
      <RoleCheck
        label="Board member (read-only board view)"
        checked={board}
        onChange={(on) => {
          draft.setBoard(on);
          if (on) draft.setOwner(false);
        }}
      />
      <RoleCheck
        label="Flight Program administrator"
        disabled={readOnly}
        checked={!readOnly && programAdmin}
        onChange={draft.setProgramAdmin}
      />
    </fieldset>
  );
}

function RoleCheck(props: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <label className="checkbox">
      <input
        type="checkbox"
        disabled={props.disabled}
        checked={props.checked}
        onChange={(e) => props.onChange(e.target.checked)}
      />
      {props.label}
    </label>
  );
}

function AircraftAccess({
  draft,
  review,
}: {
  draft: GroupDraft;
  review?: GroupAccessReport;
}) {
  return (
    <fieldset className="adm-checks">
      <legend>Aircraft access</legend>
      {!draft.owner && draft.programAdmin ? (
        <p className="muted">
          Flight Program administrators can access every aircraft in this
          program.
        </p>
      ) : (
        <>
          <ScopeChoice draft={draft} />
          <AccessNotices draft={draft} review={review} />
          <AircraftChecklist draft={draft} />
        </>
      )}
    </fieldset>
  );
}

function ScopeChoice({ draft }: { draft: GroupDraft }) {
  const { owner, scope, setScope } = draft;
  if (owner)
    return <p className="muted">Owners see only the aircraft checked here.</p>;
  return (
    <>
      <p className="muted">
        All aircraft includes aircraft added to the program later.
      </p>
      <label className="checkbox">
        <input
          type="radio"
          name="aircraftScope"
          checked={scope === "all"}
          onChange={() => setScope("all")}
        />
        All aircraft in this program
      </label>
      <label className="checkbox">
        <input
          type="radio"
          name="aircraftScope"
          checked={scope === "selected"}
          onChange={() => setScope("selected")}
        />
        Only selected aircraft
      </label>
    </>
  );
}

function AccessNotices({
  draft: { owner, scope, departed, checked },
  review,
}: {
  draft: GroupDraft;
  review?: GroupAccessReport;
}) {
  return (
    <>
      {review && !owner && (
        <NoticeBar tone="warn" icon={Warning}>
          <strong>Confirm aircraft access.</strong> This group covers every
          aircraft here with no logged choice. {accessSummary(review)} Choose
          selected or all aircraft.
        </NoticeBar>
      )}
      {departed && (owner || scope === "selected") && !checked.length && (
        <NoticeBar tone="warn" icon={Warning} role="status">
          <strong>No aircraft in this program.</strong> Its aircraft have left
          this Flight Program.{" "}
          {owner
            ? "Check the owner's aircraft."
            : "Choose aircraft or all aircraft."}
        </NoticeBar>
      )}
    </>
  );
}

function AircraftChecklist({ draft }: { draft: GroupDraft }) {
  const { listed, all, selected, fleetShown } = draft;
  return (
    <>
      {listed.map((a) => (
        <label className="checkbox" key={a.uuid}>
          <input
            type="checkbox"
            value={a.uuid}
            disabled={all}
            checked={!all && selected.includes(a.uuid)}
            onChange={(e) => draft.toggle(a.uuid, e.target.checked)}
          />
          {a.registration}
        </label>
      ))}
      {!fleetShown && (
        <p className="muted">
          Switch the active program to configure specific aircraft there.
        </p>
      )}
    </>
  );
}

// Owner and board groups read only, so every write permission is off for
// them; the server refuses one on save (ownerView, boardView).
function PermissionsSection({
  initial,
  readOnly,
}: {
  initial?: Group;
  readOnly: boolean;
}) {
  return (
    <>
      <h3>Permissions</h3>
      <p className="muted">
        What members can do. All groups can read their assigned aircraft.
      </p>
      {PERMISSION_CHOICES.map(([key, label, means]) => (
        <div key={key} className="adm-check">
          <label className="checkbox">
            <input
              type="checkbox"
              name="permissions"
              value={key}
              aria-describedby={`adm-means-${key}`}
              disabled={readOnly}
              defaultChecked={initial?.permissions.includes(key)}
            />
            {label}
          </label>
          <p id={`adm-means-${key}`} className="adm-check-means">
            {means}
          </p>
        </div>
      ))}
    </>
  );
}

// What saving will mean, in plain words, from the choices made so far: the
// reach of the group, and whose access changes with it.
function BeforeSaving({
  draft,
  initial,
}: {
  draft: GroupDraft;
  initial?: Group;
}) {
  const members = initial ? activeGroupMembers(initial, draft.s.members) : [];
  return (
    <div className="adm-before-saving">
      <h3>Before you save</h3>
      <ul>
        <li>{reachSummary(draft)}</li>
        <li>
          {membersSummary(
            members.map((m) => m.name),
            !!initial,
          )}
        </li>
      </ul>
    </div>
  );
}

function reachSummary(draft: GroupDraft): string {
  if (!draft.owner && !draft.board && draft.programAdmin)
    return "Members manage the whole program.";
  if (draft.all)
    return "These permissions apply to all aircraft, new ones too.";
  // Another program's fleet is not in the snapshot (aircraftAccess above).
  if (!draft.fleetShown)
    return "Its aircraft are in another program; switch to see them.";
  const names = draft.checked.map((a) => a.registration);
  if (!names.length)
    return draft.owner
      ? "No aircraft is checked, so owners in this group see none."
      : "No aircraft chosen yet; choose above.";
  const view = draft.owner ? "the owner portal for" : "these permissions on";
  return `Members get ${view} ${names.join(", ")} only.`;
}

function membersSummary(names: string[], existing: boolean): string {
  if (!existing)
    return "Nobody is in a new group: add people to it from Users afterwards.";
  if (!names.length) return "No active member is in this group yet.";
  const more = names.length - MEMBERS_NAMED;
  const named = names.slice(0, MEMBERS_NAMED).join(", ");
  return `Saving changes what ${named}${more > 0 ? ` and ${more} more` : ""} can do.`;
}
