/**
 * Responsibility: The aircraft access table both Administration views share:
 *   for each aircraft, how many people can see it, add flights and manage
 *   its maintenance, and through which permission groups.
 * Layer: UI. Describes access the groups already grant; changes nothing.
 * Dependencies: react, @phosphor-icons/react, src/domain (adminOverview,
 *   model), ./DataTable, ./design, src/styles/screens/admin.css.
 */
import { useMemo, type ReactNode } from "react";
import { AirplaneTilt } from "@phosphor-icons/react";
import { aircraftAccess, type AircraftAccess } from "../domain/adminOverview";
import {
  aircraftMeterLabels,
  type Aircraft,
  type Group,
  type Member,
} from "../domain/model";
import { Pager, SortableTh, useTableView, type TableSorts } from "./DataTable";
import { IconTile, StatusPill } from "./design";
import "../styles/screens/admin.css";

type Row = { aircraft: Aircraft; access: AircraftAccess };
type SortKey = "registration" | "see" | "fly" | "maintain";
type TableView = ReturnType<typeof useTableView<Row, SortKey>>;

const SORTS: TableSorts<Row, SortKey> = {
  registration: { type: "text", value: (r) => r.aircraft.registration },
  see: { type: "number", value: (r) => r.access.see },
  fly: { type: "number", value: (r) => r.access.fly },
  maintain: { type: "number", value: (r) => r.access.maintain },
};
// Each count column: its sort key, its header, and the label a phone shows
// beside the number once the header row is gone.
const COUNTS = [
  ["see", "See records", "Can see records"],
  ["fly", "Add flights", "Can add flights"],
  ["maintain", "Maintain", "Can manage maintenance"],
] as const;

/**
 * Lists the aircraft with who can reach each one today, ten to a page; every
 * column but the groups sorts. System administrators reach every aircraft
 * without a group and are counted only through their groups.
 *
 * @param props.aircraft - The aircraft to list.
 * @param props.groups - Every group; only those reaching an aircraft count.
 * @param props.members - Every account; disabled ones are not counted.
 * @param props.label - Names the list's region; omit inside a section that
 *   already has a heading.
 * @param props.actions - The buttons for one aircraft's row; no Actions
 *   column without it.
 */
export function AircraftAccessTable({
  aircraft,
  groups,
  members,
  label,
  actions,
}: {
  aircraft: Aircraft[];
  groups: Group[];
  members: Member[];
  label?: string;
  actions?: (aircraft: Aircraft) => ReactNode;
}) {
  const rows = useAccessRows(aircraft, groups, members);
  const table = useTableView(rows, SORTS);
  return (
    <div
      className="adm-list"
      role={label ? "region" : undefined}
      aria-label={label}
    >
      <table className="adm-table">
        <AccessHead th={table.th} actions={Boolean(actions)} />
        <tbody key={table.motionKey} className="dt-body">
          {table.rows.map((row) => (
            <AircraftRow key={row.aircraft.uuid} row={row}>
              {actions?.(row.aircraft)}
            </AircraftRow>
          ))}
        </tbody>
      </table>
      <Pager {...table.pager} label="Aircraft pages" className="adm-pager" />
    </div>
  );
}

function useAccessRows(
  aircraft: Aircraft[],
  groups: Group[],
  members: Member[],
): Row[] {
  return useMemo(
    () =>
      aircraft.map((a) => ({
        aircraft: a,
        access: aircraftAccess(a, groups, members),
      })),
    [aircraft, groups, members],
  );
}

function AccessHead({
  th,
  actions,
}: {
  th: TableView["th"];
  actions: boolean;
}) {
  return (
    <thead>
      <tr>
        <SortableTh {...th("registration")}>Registration</SortableTh>
        {COUNTS.map(([key, header]) => (
          <SortableTh key={key} numeric {...th(key)}>
            {header}
          </SortableTh>
        ))}
        <SortableTh>Through groups</SortableTh>
        {actions && <SortableTh className="adm-th-actions">Actions</SortableTh>}
      </tr>
    </thead>
  );
}

function AircraftRow({ row, children }: { row: Row; children?: ReactNode }) {
  const { aircraft: a, access } = row;
  return (
    <tr className="adm-row list-row">
      <td>
        <div className="adm-lead">
          <IconTile icon={AirplaneTilt} tone="neutral" />
          <div className="adm-text">
            <strong className="adm-name">{a.registration}</strong>
            <span className="adm-sub">
              {a.make} {a.model} · {a.serial}
            </span>
            <StatusPill dot={false} tone="neutral" className="adm-meter">
              {aircraftMeterLabels[a.meter]} tracking
            </StatusPill>
          </div>
        </div>
      </td>
      {COUNTS.map(([key, , phoneLabel]) => (
        <td key={key} className="dt-num adm-count-cell" data-label={phoneLabel}>
          {people(access[key])}
        </td>
      ))}
      <td data-label="Through groups">
        <AccessGroups groups={access.groups} />
      </td>
      {children && (
        <td className="adm-cell-actions">
          <div className="adm-actions">{children}</div>
        </td>
      )}
    </tr>
  );
}

function AccessGroups({ groups }: { groups: Group[] }) {
  if (!groups.length)
    return <StatusPill tone="warn">No group covers it</StatusPill>;
  return (
    <ul className="adm-chips">
      {groups.map((g) => (
        <li key={g.id}>{g.name}</li>
      ))}
    </ul>
  );
}

function people(count: number): string {
  return count === 1 ? "1 person" : `${count} people`;
}
