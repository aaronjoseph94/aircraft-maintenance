/**
 * Responsibility: The permission group cards both Administration views
 *   share: each group in plain words (what its members can do, on which
 *   aircraft, and who is in it) with its Edit and Delete buttons; a retired
 *   board group with Delete only.
 * Layer: UI. Describes groups already in the snapshot; the group form and
 *   the server change them.
 * Dependencies: @phosphor-icons/react, src/domain (adminOverview,
 *   groupAircraft, model), ./DataTable, ./DeleteGroupButton, ./design,
 *   src/styles/screens/admin.css.
 */
import { FolderLock } from "@phosphor-icons/react";
import {
  activeGroupMembers,
  groupAircraftNames,
} from "../domain/adminOverview";
import { groupAircraftLabel, listsAllAircraft } from "../domain/groupAircraft";
import {
  RETIRED_BOARD_LABEL,
  type Aircraft,
  type Group,
  type Member,
} from "../domain/model";
import { Pager, usePagedList } from "./DataTable";
import { DeleteGroupButton } from "./DeleteGroupButton";
import { IconTile, StatusPill } from "./design";
import "../styles/screens/admin.css";

const MEMBERS_NAMED = 5;

type Kind = { pill?: string; means: string; retired?: true };

const ADMINISTRATOR: Kind = {
  pill: "Flight Program administrator",
  means: "Members manage the whole program and every aircraft.",
};
const OWNER: Kind = {
  pill: "Aircraft owner",
  means: "Members get the read-only owner portal for these aircraft.",
};
// A board group stored before board groups were retired (ADR-0026): it grants
// nothing and cannot be edited, so the card says so and offers only Delete.
const RETIRED_BOARD: Kind = {
  pill: RETIRED_BOARD_LABEL,
  means: "Members get nothing from this group. Delete it.",
  retired: true,
};
const ORDINARY: Kind = {
  means: "Members can do the following on the aircraft this group covers.",
};

/**
 * One card per permission group, ten to a page.
 *
 * @param props.groups - The groups to show, all of one Flight Program.
 * @param props.members - Every account; a card names its active members.
 * @param props.aircraft - The program's fleet, to name a group's aircraft.
 * @param props.label - Names the list's region; omit inside a section that
 *   already has a heading.
 * @param props.enabled - False disables Edit group (no connection).
 * @param props.onEdit - Opens the group form for a group.
 */
export function GroupCards({
  groups,
  members,
  label,
  ...card
}: {
  groups: Group[];
  members: Member[];
  label?: string;
} & CardContext) {
  const paged = usePagedList(groups);
  return (
    <div
      className="adm-groups"
      role={label ? "region" : undefined}
      aria-label={label}
    >
      <div key={paged.motionKey} className="dt-body">
        {paged.items.map((group) => (
          <GroupCard
            key={group.id}
            group={group}
            members={activeGroupMembers(group, members)}
            {...card}
          />
        ))}
      </div>
      <Pager
        {...paged.pager}
        label="Permission group pages"
        className="adm-pager"
      />
    </div>
  );
}

/** What every card shares: the fleet, and whether and how a group is edited. */
type CardContext = {
  aircraft: Aircraft[];
  enabled: boolean;
  onEdit: (group: Group) => void;
};
type CardProps = CardContext & { group: Group; members: Member[] };

function GroupCard(props: CardProps) {
  const { group, enabled, onEdit } = props;
  return (
    <article className="adm-group list-row">
      <GroupSummary {...props} />
      <div className="adm-actions adm-group-actions">
        {!groupKind(group).retired && (
          <button
            className="button small adm-button"
            disabled={!enabled}
            onClick={() => onEdit(group)}
          >
            Edit group
          </button>
        )}
        <DeleteGroupButton group={group} />
      </div>
    </article>
  );
}

function GroupSummary({ group, members, aircraft }: CardProps) {
  const kind = groupKind(group);
  return (
    <>
      <div className="adm-group-head">
        <IconTile icon={FolderLock} size="md" />
        <strong className="adm-group-name">{group.name}</strong>
        {kind.pill && (
          <StatusPill tone={kind.retired ? "warn" : "blue"}>
            {kind.pill}
          </StatusPill>
        )}
        {!members.length && (
          <StatusPill tone="warn">No active members</StatusPill>
        )}
      </div>
      <p className="adm-group-means">{kind.means}</p>
      <dl className="adm-group-meta">
        <Fact label="Can">{groupCan(group)}</Fact>
        {!kind.retired && (
          <Fact label="Aircraft">{groupAircraft(group, aircraft)}</Fact>
        )}
        <Fact label="Members">{memberNames(members)}</Fact>
      </dl>
    </>
  );
}

function Fact({ label, children }: { label: string; children: string }) {
  return (
    <div className="adm-fact">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

// A stored board group is retired whatever else its flags say: it grants
// nothing even with owner or administrator set (readsProgram).
function groupKind(group: Group): Kind {
  if (group.board) return RETIRED_BOARD;
  if (group.owner) return OWNER;
  return group.programAdmin ? ADMINISTRATOR : ORDINARY;
}

// A program-administrator group grants every permission whatever it lists
// (programPermission), so its list would understate it.
function groupCan(group: Group): string {
  const kind = groupKind(group);
  if (kind === ADMINISTRATOR) return "Everything in this Flight Program";
  if (kind === RETIRED_BOARD) return "Nothing";
  return group.permissions.join(", ") || "No permissions";
}

function groupAircraft(group: Group, aircraft: Aircraft[]): string {
  if (groupKind(group) === ADMINISTRATOR) return "All program aircraft";
  const label = groupAircraftLabel(group, aircraft);
  if (listsAllAircraft(group)) return `${label}, including any added later`;
  const names = groupAircraftNames(group, aircraft);
  return names.length ? `${label}: ${names.join(", ")}` : label;
}

function memberNames(members: Member[]): string {
  if (!members.length) return "Nobody yet";
  const more = members.length - MEMBERS_NAMED;
  const named = members
    .slice(0, MEMBERS_NAMED)
    .map((m) => m.name)
    .join(", ");
  return `${members.length} active: ${named}${more > 0 ? ` and ${more} more` : ""}`;
}
