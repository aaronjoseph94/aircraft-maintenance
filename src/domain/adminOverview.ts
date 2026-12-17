/**
 * Responsibility: What Administration shows about access at a glance: each
 *   account's status, the people search and filters, groups nobody uses, and
 *   who can reach each aircraft.
 * Layer: Domain. Pure data shaping; no I/O, no React.
 * Dependencies: src/domain/model.ts (types and `readsProgram`),
 *   src/domain/programs.ts (groupCoversAircraft).
 *
 * Nothing here decides access: the server does, from the same groups. These
 * figures only describe what the groups already grant.
 */
import { readsProgram, type Aircraft, type Group, type Member } from "./model";
import { groupCoversAircraft } from "./programs";

type Person = Pick<
  Member,
  "id" | "name" | "email" | "active" | "isAdmin" | "groupIds"
>;
type GroupName = Pick<Group, "id" | "name" | "board" | "permissions">;

/** An account's standing, as its badge says it. */
export type MemberStatus = "disabled" | "administrator" | "active";

/** The filters above a list of people; "nogroup" is active accounts only. */
export type PeopleFilter = "all" | "active" | "admins" | "nogroup" | "disabled";

/** How many active people can do each thing on one aircraft, and through
 * which groups. */
export interface AircraftAccess {
  /** The groups that reach the aircraft, in the order given. */
  groups: Group[];
  see: number;
  fly: number;
  maintain: number;
}

/**
 * Tells an account's standing. A disabled account is "disabled" whatever its
 * role (#53): it can do nothing until it is enabled again.
 *
 * @param member - The account.
 * @returns "disabled", else "administrator" for a system administrator, else
 *   "active".
 */
export function memberStatus(
  member: Pick<Member, "active" | "isAdmin">,
): MemberStatus {
  if (!member.active) return "disabled";
  return member.isAdmin ? "administrator" : "active";
}

/**
 * Tells whether an account can sign in but reach nothing: active, not a
 * system administrator (whose access does not come from groups), and in no
 * group that reads a program (a retired board group gives nothing).
 *
 * @param member - The account.
 * @param groups - Every group the account could belong to.
 * @returns True when the account needs a permission group.
 */
export function hasNoGroup(
  member: Pick<Member, "active" | "isAdmin" | "groupIds">,
  groups: readonly Pick<Group, "id" | "board" | "permissions">[],
): boolean {
  return (
    member.active &&
    !member.isAdmin &&
    !groups.some((g) => member.groupIds.includes(g.id) && readsProgram(g))
  );
}

/**
 * Narrows a list of people by a filter and by search text.
 *
 * @param members - The people listed.
 * @param groups - The groups whose names the search reads and "nogroup"
 *   checks.
 * @param view - The filter, and text matched without regard to case against
 *   a person's name, email and group names; blank text matches everyone.
 * @returns The matching people, in the order given.
 */
export function filterPeople<T extends Person>(
  members: readonly T[],
  groups: readonly GroupName[],
  view: { filter: PeopleFilter; query: string },
): T[] {
  const text = view.query.trim().toLowerCase();
  return members.filter(
    (m) =>
      matchesFilter(m, view.filter, groups) &&
      (!text || searchText(m, groups).includes(text)),
  );
}

/**
 * Counts the people each filter would show, for the filter's labels.
 *
 * @param members - The people listed.
 * @param groups - The groups "nogroup" checks.
 * @returns One count per filter.
 */
export function peopleFilterCounts(
  members: readonly Person[],
  groups: readonly GroupName[],
): Record<PeopleFilter, number> {
  const count = (filter: PeopleFilter) =>
    members.filter((m) => matchesFilter(m, filter, groups)).length;
  return {
    all: members.length,
    active: count("active"),
    admins: count("admins"),
    nogroup: count("nogroup"),
    disabled: count("disabled"),
  };
}

/**
 * Lists a group's members who can use it. A disabled account cannot, so it is
 * left out.
 *
 * @param group - The group.
 * @param members - Every account.
 * @returns The active members, in the order given.
 */
export function activeGroupMembers<
  T extends Pick<Member, "active" | "groupIds">,
>(group: Pick<Group, "id">, members: readonly T[]): T[] {
  return members.filter((m) => m.active && m.groupIds.includes(group.id));
}

/**
 * Lists the groups nobody can use: those with no active member.
 *
 * @param groups - The groups to check.
 * @param members - Every account.
 * @returns Those groups, in the order given.
 */
export function unusedGroups<T extends Pick<Group, "id">>(
  groups: readonly T[],
  members: readonly Pick<Member, "active" | "groupIds">[],
): T[] {
  return groups.filter((g) => !activeGroupMembers(g, members).length);
}

/**
 * Lists the registrations of the aircraft a group names that are still in
 * its Flight Program. Aircraft that left the program grant nothing.
 *
 * @param group - The group.
 * @param aircraft - The fleet to look the aircraft up in.
 * @returns Registrations in fleet order; none for a group that names no
 *   aircraft.
 */
export function groupAircraftNames(
  group: Pick<Group, "aircraftIds" | "programUuid">,
  aircraft: readonly Pick<Aircraft, "uuid" | "programUuid" | "registration">[],
): string[] {
  return aircraft
    .filter(
      (a) =>
        a.programUuid === group.programUuid &&
        group.aircraftIds.includes(a.uuid),
    )
    .map((a) => a.registration);
}

/**
 * Counts who can reach an aircraft through permission groups. A group counts
 * only in the aircraft's Flight Program and with `read`, as on the server; a
 * program-administrator group grants everything. System administrators reach
 * every aircraft without a group and are counted only through their groups.
 * Someone whose read groups there are all owner groups gets the owner
 * portal, not the records, so is not counted as seeing records
 * (`reducedViewGroups` in programs.ts); a system administrator never gets a
 * reduced view, so is. A retired board group never reads (`readsProgram`),
 * so it reaches no aircraft and counts no one.
 *
 * @param aircraft - The aircraft.
 * @param groups - Every group.
 * @param members - Every account; disabled ones are not counted.
 * @returns The groups reaching the aircraft, and how many active people can
 *   see its records, add flights to it, and manage its maintenance; a person
 *   in two groups counts once.
 */
export function aircraftAccess(
  aircraft: Pick<Aircraft, "uuid" | "programUuid">,
  groups: readonly Group[],
  members: readonly Pick<Member, "active" | "groupIds" | "isAdmin">[],
): AircraftAccess {
  const readable = groups.filter(
    (g) => g.programUuid === aircraft.programUuid && readsProgram(g),
  );
  const reaching = readable.filter((g) =>
    groupCoversAircraft(g, aircraft.uuid),
  );
  const ordinary = readable.filter((g) => !g.owner);
  const inAny = (m: Pick<Member, "groupIds">, list: readonly Group[]) =>
    list.some((g) => m.groupIds.includes(g.id));
  const people = (grants: (g: Group) => boolean) =>
    members.filter(
      (m) =>
        m.active &&
        inAny(m, reaching.filter(grants)) &&
        (m.isAdmin || inAny(m, ordinary)),
    ).length;
  return {
    groups: reaching,
    see: people(() => true),
    fly: people((g) => !!g.programAdmin || g.permissions.includes("flight")),
    maintain: people(
      (g) => !!g.programAdmin || g.permissions.includes("maintenance"),
    ),
  };
}

function matchesFilter(
  member: Person,
  filter: PeopleFilter,
  groups: readonly GroupName[],
): boolean {
  if (filter === "active") return member.active;
  if (filter === "admins") return memberStatus(member) === "administrator";
  if (filter === "nogroup") return hasNoGroup(member, groups);
  if (filter === "disabled") return !member.active;
  return true;
}

function searchText(member: Person, groups: readonly GroupName[]): string {
  const names = groups
    .filter((g) => member.groupIds.includes(g.id))
    .map((g) => g.name);
  return [member.name, member.email, ...names].join("\n").toLowerCase();
}
