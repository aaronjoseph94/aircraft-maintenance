/**
 * Responsibility: The permission group cards both Administration views
 *   share: each group in plain words (what its members can do, on which
 *   aircraft, and who is in it) with its Edit and Delete buttons; a retired
 *   board group with Delete only; and where focus goes after a deletion.
 * Layer: UI. Describes groups already in the snapshot; the group form and
 *   the server change them.
 * Dependencies: react, @phosphor-icons/react, src/domain (adminOverview,
 *   groupAircraft, model), ./DataTable, ./DeleteGroupButton, ./design,
 *   src/styles/screens/admin.css.
 */
import { useEffect, useRef } from "react";
import { FolderLock } from "@phosphor-icons/react";
import {
  activeGroupMembers,
  groupAircraftNames,
} from "../domain/adminOverview";
import { groupAircraftLabel, listsAllAircraft } from "../domain/groupAircraft";
import {
  RETIRED_BOARD_LABEL,
  RETIRED_BOARD_MEANS,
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
  means: RETIRED_BOARD_MEANS,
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
  const { rootRef, onDeleting, onDeleteFailed } = useFocusAfterDeletion(
    paged.items,
  );
  return (
    <div
      ref={rootRef}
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
            onDeleting={onDeleting}
            onDeleteFailed={onDeleteFailed}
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
type CardProps = CardContext & {
  group: Group;
  members: Member[];
  onDeleting: (id: string) => void;
  onDeleteFailed: () => void;
};

function GroupCard(props: CardProps) {
  const { group, enabled, onEdit, onDeleting, onDeleteFailed } = props;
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
        <DeleteGroupButton
          group={group}
          onDeleting={onDeleting}
          onDeleteFailed={onDeleteFailed}
        />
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

const ANNOUNCER_ID = "group-deleted-announcer";
const ANNOUNCE_DELAY_MS = 50;

/** Where focus was when a group was confirmed for deletion. */
type PendingDeletion = {
  id: string;
  name: string;
  index: number;
  heading: HTMLElement | null;
};

// Deleting removes the card that held focus, which would leave it on the
// page's body. Focus moves to the control of the card that takes its place,
// or to the section's heading when no card is left (the list is gone by then,
// so that is done as it unmounts), and a status line says which group went.
function useFocusAfterDeletion(items: readonly Group[]) {
  const rootRef = useRef<HTMLDivElement>(null);
  const pending = useRef<PendingDeletion | null>(null);
  useEffect(() => {
    const p = pending.current;
    if (!p || items.some((g) => g.id === p.id)) return;
    pending.current = null;
    focusCardAt(rootRef.current, p);
    announce(`Permission group ${p.name} deleted.`);
  }, [items]);
  useEffect(
    () => () => {
      const p = pending.current;
      if (!p) return;
      focusHeading(p.heading);
      announce(`Permission group ${p.name} deleted.`);
    },
    [],
  );
  function onDeleting(id: string) {
    const index = items.findIndex((g) => g.id === id);
    pending.current = {
      id,
      name: items[index]?.name ?? "",
      index,
      heading: headingOf(rootRef.current),
    };
  }
  return {
    rootRef,
    onDeleting,
    onDeleteFailed: () => (pending.current = null),
  };
}

/**
 * The status line that says which permission group was deleted. Render it
 * once, empty, with the Administration page: a live region added just before
 * its text is often not spoken, and one left on the body would keep a stale
 * message after the person leaves.
 */
export function DeletionAnnouncer() {
  return <p id={ANNOUNCER_ID} className="sr-only" role="status" />;
}

// An unchanged line is not read again, so it is emptied first and set a
// moment later. Nothing is said when the page that holds the line is gone.
function announce(text: string) {
  const line = document.getElementById(ANNOUNCER_ID);
  if (!line) return;
  line.textContent = "";
  window.setTimeout(() => {
    if (line.isConnected) line.textContent = text;
  }, ANNOUNCE_DELAY_MS);
}

function focusCardAt(root: HTMLElement | null, p: PendingDeletion) {
  const cards = root?.querySelectorAll<HTMLElement>("article.adm-group");
  const card = cards?.[Math.min(p.index, cards.length - 1)];
  const button = card?.querySelector<HTMLElement>("button:not(:disabled)");
  if (button) button.focus();
  else focusHeading(p.heading);
}

function headingOf(root: HTMLElement | null): HTMLElement | null {
  return (
    root?.closest("section")?.querySelector<HTMLElement>("h2, h3") ??
    document.querySelector<HTMLElement>("main h1")
  );
}

function focusHeading(heading: HTMLElement | null) {
  if (!heading) return;
  heading.tabIndex = -1;
  heading.focus();
}
