/**
 * Responsibility: The people list both Administration views share: its
 *   search and filters, the sortable, paged table of accounts with their
 *   permission groups and status, and the member avatar.
 * Layer: UI. Arranges accounts already in the snapshot; changes nothing.
 * Dependencies: react, src/domain (adminOverview, model), ./DataTable,
 *   ./design, src/styles/screens/admin.css.
 */
import { useMemo, useState, type ReactNode } from "react";
import {
  filterPeople,
  hasNoGroup,
  memberStatus,
  peopleFilterCounts,
  type MemberStatus,
  type PeopleFilter,
} from "../domain/adminOverview";
import { RETIRED_BOARD_LABEL, type Group, type Member } from "../domain/model";
import { Pager, SortableTh, useTableView, type TableSorts } from "./DataTable";
import {
  EmptyState,
  SearchField,
  Segmented,
  StatusPill,
  Toolbar,
  type Tone,
} from "./design";
import "../styles/screens/admin.css";

/** The search text, filter and matching people of one people list. */
export type PeopleView = ReturnType<typeof usePeopleView>;

const FILTER_LABELS: Record<PeopleFilter, string> = {
  all: "All",
  active: "Active",
  admins: "Administrators",
  nogroup: "No group",
  disabled: "Disabled",
};
const ALL_FILTERS = Object.keys(FILTER_LABELS) as PeopleFilter[];
const STATUS: Record<MemberStatus, { tone: Tone; label: string }> = {
  disabled: { tone: "neutral", label: "Disabled" },
  administrator: { tone: "blue", label: "Administrator" },
  active: { tone: "good", label: "Active" },
};
const PEOPLE_SORTS: TableSorts<Member, "name" | "status"> = {
  name: { type: "text", value: (m) => m.name },
  status: { type: "text", value: (m) => STATUS[memberStatus(m)].label },
};
const AVATAR_INITIALS = 2;

/**
 * A member's initials (at most two) in a circle, filled blue for an
 * administrator. Decorative: the name always renders beside it.
 *
 * @param props.admin - Whether the member is a system administrator.
 */
export function MemberAvatar({
  name,
  admin = false,
}: {
  name: string;
  admin?: boolean;
}) {
  return (
    <span
      className={"adm-avatar" + (admin ? " adm-avatar-admin" : "")}
      aria-hidden="true"
    >
      {name
        .split(" ")
        .map((p) => p[0])
        .slice(0, AVATAR_INITIALS)
        .join("")}
    </span>
  );
}

/**
 * Holds a people list's search text and filter.
 *
 * @param members - The people listed.
 * @param groups - Every group they could belong to: the search reads the
 *   names, and "No group" means none of these.
 * @returns The state, its setters, a count per filter, the matching people in
 *   list order, and `clear`, which shows everyone again.
 */
export function usePeopleView(members: Member[], groups: Group[]) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<PeopleFilter>("all");
  const counts = useMemo(
    () => peopleFilterCounts(members, groups),
    [members, groups],
  );
  const shown = useMemo(
    () => filterPeople(members, groups, { filter, query }),
    [members, groups, filter, query],
  );
  const clear = () => {
    setQuery("");
    setFilter("all");
  };
  return { query, setQuery, filter, setFilter, counts, shown, groups, clear };
}

/**
 * The search field and filter chips above a people list.
 *
 * @param props.filters - The filters offered, in order; all five by default.
 */
export function PeopleToolbar({
  view,
  filters,
}: {
  view: PeopleView;
  filters?: PeopleFilter[];
}) {
  return (
    <Toolbar className="adm-toolbar">
      <PeopleFilters view={view} filters={filters} />
      <PeopleSearch view={view} />
    </Toolbar>
  );
}

/**
 * The people a view matches, ten to a page: who they are, their permission
 * groups, their status, and the caller's buttons. Name and status sort.
 *
 * @param props.label - Names the list's region; omit inside a section that
 *   already has a heading.
 * @param props.actions - The buttons for one person's row.
 */
export function PeopleTable({
  view,
  label,
  actions,
}: {
  view: PeopleView;
  label?: string;
  actions: (member: Member) => ReactNode;
}) {
  const table = useTableView(view.shown, PEOPLE_SORTS, {
    resetKey: view.filter + "\n" + view.query,
  });
  if (!view.shown.length) return <NoMatch view={view} />;
  return (
    <div
      className="adm-list"
      role={label ? "region" : undefined}
      aria-label={label}
    >
      <table className="adm-table">
        <thead>
          <tr>
            <SortableTh {...table.th("name")}>User</SortableTh>
            <SortableTh>Groups</SortableTh>
            <SortableTh {...table.th("status")}>Status</SortableTh>
            <SortableTh className="adm-th-actions">Actions</SortableTh>
          </tr>
        </thead>
        <tbody key={table.motionKey} className="dt-body">
          {table.rows.map((m) => (
            <PersonRow key={m.id} member={m} groups={view.groups}>
              {actions(m)}
            </PersonRow>
          ))}
        </tbody>
      </table>
      <Pager {...table.pager} label="Users pages" className="adm-pager" />
    </div>
  );
}

/**
 * The filter chips of a people list, each with how many people it matches.
 *
 * @param props.filters - The filters offered, in order; all five by default.
 */
function PeopleFilters({
  view,
  filters = ALL_FILTERS,
}: {
  view: PeopleView;
  filters?: PeopleFilter[];
}) {
  return (
    <Segmented
      label="Show users"
      className="adm-filters"
      options={filters.map((f) => ({
        value: f,
        label: FILTER_LABELS[f],
        count: view.counts[f],
      }))}
      value={view.filter}
      onChange={(f) => view.setFilter(f as PeopleFilter)}
    />
  );
}

/** The search field of a people list: it reads names, emails and groups. */
function PeopleSearch({ view }: { view: PeopleView }) {
  return (
    <SearchField
      label="Search users"
      placeholder="Search name, email or group"
      className="adm-search"
      value={view.query}
      onChange={view.setQuery}
    />
  );
}

function NoMatch({ view }: { view: PeopleView }) {
  return (
    <EmptyState
      title="No users match"
      className="adm-empty"
      action={
        <button type="button" className="button small" onClick={view.clear}>
          Show all users
        </button>
      }
    >
      Nobody matches this search and filter.
    </EmptyState>
  );
}

function PersonRow({
  member: m,
  groups,
  children,
}: {
  member: Member;
  groups: Group[];
  children: ReactNode;
}) {
  const status = STATUS[memberStatus(m)];
  return (
    <tr className="adm-row list-row">
      <td>
        <div className="adm-lead">
          <MemberAvatar name={m.name} admin={m.active && m.isAdmin} />
          <div className="adm-text">
            <strong className="adm-name">{m.name}</strong>
            <span className="adm-sub">{m.email}</span>
          </div>
        </div>
      </td>
      <td data-label="Groups">
        <MemberGroups member={m} groups={groups} />
      </td>
      <td>
        <StatusPill tone={status.tone} className="adm-badge">
          {status.label}
        </StatusPill>
      </td>
      <td className="adm-cell-actions">
        <div className="adm-actions">{children}</div>
      </td>
    </tr>
  );
}

// A system administrator's access does not come from groups, so "no group"
// is a gap only for an ordinary active account. A retired board group is
// listed as what it is, never by its bare name, and does not end the gap
// (ADR-0026).
function MemberGroups({ member, groups }: { member: Member; groups: Group[] }) {
  const mine = groups.filter((g) => member.groupIds.includes(g.id));
  const gap = hasNoGroup(member, groups);
  if (mine.length)
    return (
      <>
        <ul className="adm-chips">
          {mine.map((g) => (
            <li key={g.id}>
              {g.board ? `${g.name} (${RETIRED_BOARD_LABEL})` : g.name}
            </li>
          ))}
        </ul>
        {gap && (
          <StatusPill tone="warn">No Flight Program groups assigned</StatusPill>
        )}
      </>
    );
  if (gap)
    return (
      <StatusPill tone="warn">No Flight Program groups assigned</StatusPill>
    );
  return (
    <span className="adm-none">
      {member.active
        ? "No groups: administrators reach everything"
        : "No Flight Program groups assigned"}
    </span>
  );
}
