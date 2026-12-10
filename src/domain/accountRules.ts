/**
 * Responsibility: The rules, limits and fixed answers of account
 *   administration and of a user's own password change: accounts, permission
 *   groups, and who gets which group.
 * Layer: Domain. Pure functions and constants; no I/O, no React.
 * Dependencies: ./model (types), ./groupAircraft, ./programs, ./ownerView,
 *   ./rejection.
 *
 * Shared by the Convex functions and the offline demo adapter so both refuse
 * and answer account-administration requests the same way (issue #29).
 */
import {
  readsProgram,
  type Group,
  type Member,
  type Permission,
  type Snapshot,
} from "./model";
import {
  assertGroupAircraftChoice,
  assertGroupProgramFixed,
} from "./groupAircraft";
import { programPermission } from "./programs";
import { validateOwnerGroup } from "./ownerView";
import { Rejection } from "./rejection";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const GROUP_NAME_MAX_LENGTH = 100;

// The default read-only group (src/domain/defaultPermissionGroups.ts), matched
// by name and exact shape, so a renamed or widened group is never granted to
// a user nobody chose it for.
const OBSERVERS_GROUP_NAME = "Observers";

/**
 * The refusal to edit a stored board group (ADR-0026): it grants nothing
 * whatever it lists, so an edit could only hand its members access nobody
 * chose.
 */
export const RETIRED_BOARD_GROUP =
  "Board groups no longer grant access. Delete this group instead of editing it.";

/** The refusal to create a board group; only an out-of-date app sends one. */
export const NO_NEW_BOARD_GROUPS = "Board groups are no longer available.";

/**
 * The one message for every refused account creation, so the response does
 * not depend on whether a guessed password matched the existing account.
 */
export const EMAIL_UNAVAILABLE =
  "This email cannot be used for a new account. If the person already has an account, use Add existing user.";

/**
 * The answer to adding an existing user, the same whether or not an active
 * account uses the email.
 */
export const ADD_EXISTING_RESULT =
  "If an active account uses this email, it now has access to this Flight Program.";

/**
 * Requests one user may make per hour, counted separately for account
 * creation and for adding an existing user.
 */
export const ACCOUNT_REQUESTS_PER_HOUR = 20;

/** The refusal once a user has spent {@link ACCOUNT_REQUESTS_PER_HOUR}. */
export const ACCOUNT_REQUESTS_LIMITED =
  "Too many account requests. Try again within the hour.";

/** The refusal of a password change whose current password does not match. */
export const CURRENT_PASSWORD_WRONG = "Current password is incorrect.";

/**
 * The refusal of a password change that would set the password it already
 * is, which would end the user's other sessions for nothing.
 */
export const PASSWORD_UNCHANGED =
  "Choose a new password that differs from the current one.";

/**
 * The whole refusal of a password change while the failed-sign-in limit
 * (convex/auth.ts) has paused the account's password checks, so even the right
 * current password is not tried.
 */
export const SIGN_IN_PAUSED = "Too many tries pauses sign-in for a while.";

/**
 * The demo's refusal of every password request: its accounts are fictional
 * and hold no passwords to reset or change.
 */
export const DEMO_HAS_NO_PASSWORDS =
  "The local demo has no real accounts or passwords. Configure Convex to manage credentials.";

/**
 * Shortest password an administrator or the user may set (ADR-0009, NIST SP
 * 800-63B): a length rule and no composition rules; passwordRules.ts also
 * refuses common passwords. Sign-in does not check the limits, so a shorter
 * existing password keeps working until the next reset or change.
 */
export const PASSWORD_MIN_LENGTH = 15;

/** Longest password an administrator or the user may set. */
export const PASSWORD_MAX_LENGTH = 128;

/** Longest account name, counted after trimming, as it is stored. */
export const ACCOUNT_NAME_MAX_LENGTH = 150;

/**
 * Longest account email, counted after trimming: RFC 5321's limit on a
 * mailbox path. The bound also keeps the email pattern, which backtracks
 * quadratically, fast on the public setup claim.
 */
export const EMAIL_MAX_LENGTH = 254;

/**
 * The refusal for a change that would end the acting administrator's own
 * Flight Program administrator access, which only another administrator could
 * give back.
 */
export const OWN_ADMINISTRATION_REQUIRED =
  "You cannot remove your own Flight Program administrator access. Ask another administrator to make this change.";

/** The refusal for disabling or demoting the only active administrator. */
export const LAST_ADMINISTRATOR_REQUIRED =
  "Keep at least one active administrator.";

/**
 * The refusal for a system administrator removing their own administrator
 * flag or disabling their own account.
 */
export const OWN_SYSTEM_ADMINISTRATION_REQUIRED =
  "You cannot remove your own system administrator access. Ask another administrator to make this change.";

/** The refusal for a group name its Flight Program already uses. */
export const GROUP_NAME_TAKEN =
  "Group name already exists in this Flight Program.";

/** An account's system administrator flag and status. */
type AdministratorFlags = Pick<Member, "isAdmin" | "active">;

/** The acting user and the groups that decide their access. */
export type AdministrationView = Pick<Snapshot, "user" | "groups">;

/** A permission group as its save form submits it. */
export interface GroupInput {
  programUuid?: string;
  programAdmin?: boolean;
  owner?: boolean;
  /** Sent only by apps from before board groups were retired; true is refused. */
  board?: boolean;
  name: string;
  aircraftIds: string[];
  /** The form's explicit "all aircraft in this program" choice (#34). */
  allAircraft?: boolean;
  permissions: Permission[];
}

/** A permission group's fields as stored. */
export interface GroupFields {
  programUuid: string;
  programAdmin: boolean;
  owner: boolean;
  name: string;
  aircraftIds: string[];
  permissions: Permission[];
}

/**
 * The groups a new member of a Flight Program gets: the chosen ones, plus the
 * program's Observers group when none of them grants read access.
 *
 * @returns The chosen ids without repeats, in order, then Observers if added.
 * @throws {Rejection} "Users can only be assigned groups in this Flight
 *   Program." for a group of another program or none; "Select a permission
 *   group; Observers read-only access is unavailable." without Observers.
 */
export function programGroupIds(
  groups: Group[],
  programUuid: string,
  requested: string[],
): string[] {
  assertProgramGroups(groups, programUuid, requested);
  const groupIds = [...new Set(requested)];
  if (grantsRead(groups, groupIds)) return groupIds;
  const observers = observersGroup(groups, programUuid);
  if (!observers)
    throw new Rejection(
      "Select a permission group; Observers read-only access is unavailable.",
    );
  return [...groupIds, observers.id];
}

/**
 * Refuses account administration to anyone but an active system
 * administrator.
 *
 * @throws {Rejection} "Administrator permission required."
 */
export function assertAccountAdministrator(user: Member): void {
  if (!user.active || !user.isAdmin)
    throw new Rejection("Administrator permission required.");
}

/**
 * Refuses a group id that no group has.
 *
 * @param groups - Every group the account could be given.
 * @throws {Rejection} "Group not found."
 */
export function assertKnownGroups(
  groups: Pick<Group, "id">[],
  groupIds: string[],
): void {
  if (groupIds.some((id) => !groups.some((g) => g.id === id)))
    throw new Rejection("Group not found.");
}

/**
 * Refuses a group a member cannot be given in a Flight Program: one of another
 * program, or an id no group has.
 *
 * @throws {Rejection} "Users can only be assigned groups in this Flight
 *   Program."
 */
export function assertProgramGroups(
  groups: Group[],
  programUuid: string,
  groupIds: string[],
): void {
  if (groupIds.some((id) => !isProgramGroup(groups, id, programUuid)))
    throw new Rejection(
      "Users can only be assigned groups in this Flight Program.",
    );
}

/**
 * Whether a member belongs to a Flight Program: any of their groups is one of
 * the program's, whatever its permissions.
 */
export function isProgramMember(
  groups: Group[],
  groupIds: string[],
  programUuid: string,
): boolean {
  return groupIds.some((id) => isProgramGroup(groups, id, programUuid));
}

/**
 * Whether any of the groups grants read access: a retired board group never
 * does (`readsProgram`), however it is named or what it stores.
 */
export function grantsRead(groups: Group[], groupIds: string[]): boolean {
  return groups.some((g) => groupIds.includes(g.id) && readsProgram(g));
}

/**
 * Refuses a member's groups in a Flight Program when none grants read access,
 * without which the member cannot open the program.
 *
 * @throws {Rejection} "Select a group with read access."
 */
export function assertGrantsRead(groups: Group[], groupIds: string[]): void {
  if (!grantsRead(groups, groupIds))
    throw new Rejection("Select a group with read access.");
}

/**
 * Checks the groups that replace a member's access to a Flight Program. To
 * leave none, the member's access is removed instead.
 *
 * @throws {Rejection} "Select at least one permission group or remove program
 *   access." for none; then as {@link assertGrantsRead}.
 */
export function assertAccessGroups(groups: Group[], groupIds: string[]): void {
  if (!groupIds.length)
    throw new Rejection(
      "Select at least one permission group or remove program access.",
    );
  assertGrantsRead(groups, groupIds);
}

/**
 * Tells whether a change ends the acting user's own administrator access to a
 * Flight Program: they administer it before the change and not after.
 *
 * @param programUuid - The program the change is made in.
 * @param before - The actor and the groups as stored.
 * @param after - The actor and the groups as the change would leave them.
 * @returns True for the change that would lock the actor out.
 */
export function endsOwnAdministration(
  programUuid: string,
  before: AdministrationView,
  after: AdministrationView,
): boolean {
  return (
    programPermission(before, "admin", programUuid) &&
    !programPermission(after, "admin", programUuid)
  );
}

/**
 * Refuses a change that ends the acting user's own administrator access to a
 * Flight Program. Only an administrator of the program may change its groups
 * and members' access, so refusing this also keeps every program that has an
 * administrator from being left without one. System administrators
 * administer every program.
 *
 * @param programUuid - The program the change is made in.
 * @param before - The actor and the groups as stored.
 * @param after - The actor and the groups as the change would leave them.
 * @throws {Rejection} "You cannot remove your own Flight Program
 *   administrator access. Ask another administrator to make this change."
 *   when {@link endsOwnAdministration}.
 */
export function assertKeepsOwnAdministration(
  programUuid: string,
  before: AdministrationView,
  after: AdministrationView,
): void {
  if (endsOwnAdministration(programUuid, before, after))
    throw new Rejection(OWN_ADMINISTRATION_REQUIRED);
}

/**
 * Tells whether saving an account takes an active system administrator away:
 * it is one now, and the save clears its flag or disables it. A disabled
 * administrator does not count, so changing one never leaves the system
 * without an administrator.
 *
 * @param before - The account's administrator flag and status as stored.
 * @param next - The same as saved.
 * @returns True when the save removes an active administrator.
 */
export function removesActiveAdministrator(
  before: AdministratorFlags,
  next: AdministratorFlags,
): boolean {
  return before.isAdmin && before.active && !(next.isAdmin && next.active);
}

/**
 * Refuses a save that would leave no active system administrator. Checked
 * before the own-account rule, so the only administrator is told why the
 * system needs them.
 *
 * @param before - The account's administrator flag and status as stored.
 * @param next - The same as saved.
 * @param accounts - Every account, the saved one as stored.
 * @throws {Rejection} "Keep at least one active administrator." when
 *   {@link removesActiveAdministrator} and no other account is an active
 *   administrator.
 */
export function assertAdministratorRemains(
  before: AdministratorFlags,
  next: AdministratorFlags,
  accounts: AdministratorFlags[],
): void {
  if (!removesActiveAdministrator(before, next)) return;
  if (accounts.filter((a) => a.isAdmin && a.active).length <= 1)
    throw new Rejection(LAST_ADMINISTRATOR_REQUIRED);
}

/**
 * Refuses a system administrator's change to their own account that would
 * end their administrator access: clearing their administrator flag or
 * disabling the account. Another administrator makes that change.
 *
 * @param actorId - The system administrator saving the account.
 * @param userId - The account saved.
 * @param next - The account's administrator flag and status as saved.
 * @throws {Rejection} "You cannot remove your own system administrator
 *   access. Ask another administrator to make this change." when
 *   {@link endsOwnSystemAdministration}.
 */
export function assertKeepsOwnSystemAdministration(
  actorId: string,
  userId: string,
  next: AdministratorFlags,
): void {
  if (endsOwnSystemAdministration(actorId, userId, next))
    throw new Rejection(OWN_SYSTEM_ADMINISTRATION_REQUIRED);
}

/**
 * Tells whether a system administrator's save of an account clears their own
 * administrator flag or disables their own account.
 *
 * @param actorId - The system administrator saving the account.
 * @param userId - The account saved.
 * @param next - The account's administrator flag and status as saved.
 * @returns True for the save {@link assertKeepsOwnSystemAdministration}
 *   refuses.
 */
export function endsOwnSystemAdministration(
  actorId: string,
  userId: string,
  next: AdministratorFlags,
): boolean {
  return actorId === userId && (!next.isAdmin || !next.active);
}

/**
 * A Flight Program's default read-only group: named "Observers", read only,
 * over every aircraft, and not an administrator group. A retired board group
 * named "Observers" is never it: it grants nothing, so adding it would leave
 * a member without access.
 *
 * @returns The group, or undefined when the program has none of that shape.
 */
export function observersGroup(
  groups: Group[],
  programUuid: string,
): Group | undefined {
  return groups.find(
    (g) =>
      g.programUuid === programUuid &&
      g.name === OBSERVERS_GROUP_NAME &&
      !g.programAdmin &&
      !g.aircraftIds.length &&
      g.permissions.length === 1 &&
      readsProgram(g),
  );
}

/**
 * Checks a permission group before it is saved and gives its stored fields.
 *
 * @param existing - The stored group; undefined for a new one.
 * @returns The fields: name trimmed, ids without repeats, flags false unless
 *   set. A stored group's `board` flag is never among them, so a save neither
 *   writes nor clears it.
 * @throws {Rejection} In order: as `assertGroupProgramFixed`; as
 *   `assertNotBoardGroup`; "Group name is required." (blank, or over 100
 *   characters after trimming); "Write permissions also require read
 *   access."; as `validateOwnerGroup` and `assertGroupAircraftChoice`;
 *   "Select a Flight Program for this group."
 */
export function normalizeGroup(
  input: GroupInput,
  existing: Group | undefined,
): GroupFields {
  assertGroupProgramFixed(existing, input);
  assertNotBoardGroup(input, existing);
  const name = input.name.trim();
  if (!name || name.length > GROUP_NAME_MAX_LENGTH)
    throw new Rejection("Group name is required.");
  if (!input.permissions.includes("read") && input.permissions.length)
    throw new Rejection("Write permissions also require read access.");
  validateOwnerGroup(input);
  assertGroupAircraftChoice(existing, input);
  if (!input.programUuid)
    throw new Rejection("Select a Flight Program for this group.");
  return {
    programUuid: input.programUuid,
    programAdmin: input.programAdmin ?? false,
    owner: input.owner ?? false,
    name,
    aircraftIds: [...new Set(input.aircraftIds)],
    permissions: [...new Set(input.permissions)],
  };
}

/**
 * Refuses to save a board group, which ADR-0026 retired: a stored one is
 * only deleted, and no new one is made.
 *
 * @param input - The group as submitted; `board: true` is a new board group.
 * @param existing - The stored group; undefined for a new one.
 * @throws {Rejection} {@link RETIRED_BOARD_GROUP} for a stored board group,
 *   whatever the input says; {@link NO_NEW_BOARD_GROUPS} for `board: true`.
 */
export function assertNotBoardGroup(
  input: Pick<GroupInput, "board">,
  existing: Pick<Group, "board"> | undefined,
): void {
  if (existing?.board) throw new Rejection(RETIRED_BOARD_GROUP);
  if (input.board) throw new Rejection(NO_NEW_BOARD_GROUPS);
}

/**
 * Refuses a group name another group of the same Flight Program has, ignoring
 * case and surrounding spaces, since members and charts tell groups apart by
 * name. A save that keeps the group's own name passes, so a duplicate stored
 * before this rule can still be edited.
 *
 * @param groups - Every group the program may have; other programs' are
 *   ignored.
 * @param fields - The group as it will be stored.
 * @param existing - The stored group; undefined for a new one.
 * @throws {Rejection} "Group name already exists in this Flight Program."
 */
export function assertGroupNameFree(
  groups: Pick<Group, "id" | "programUuid" | "name">[],
  fields: Pick<GroupFields, "programUuid" | "name">,
  existing: Pick<Group, "id" | "name"> | undefined,
): void {
  const name = groupNameKey(fields.name);
  if (existing && groupNameKey(existing.name) === name) return;
  const taken = groups.some(
    (g) =>
      g.id !== existing?.id &&
      g.programUuid === fields.programUuid &&
      groupNameKey(g.name) === name,
  );
  if (taken) throw new Rejection(GROUP_NAME_TAKEN);
}

/**
 * Checks a name an administrator saves on an existing account and gives it
 * as stored.
 *
 * @param name - The name as typed.
 * @returns The name trimmed.
 * @throws {Rejection} "Enter a name of up to 150 characters." for a name
 *   blank or longer than {@link ACCOUNT_NAME_MAX_LENGTH} after trimming.
 */
export function normalizeMemberName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed || trimmed.length > ACCOUNT_NAME_MAX_LENGTH)
    throw new Rejection(
      `Enter a name of up to ${ACCOUNT_NAME_MAX_LENGTH} characters.`,
    );
  return trimmed;
}

/**
 * Checks a new account's email and name and gives them as stored.
 *
 * @returns The email trimmed and lower-cased, and the name trimmed.
 * @throws {Rejection} "A valid email and name are required." for an email
 *   over 254 characters or not name@domain.tld, or a name blank or over 150
 *   characters, each counted after trimming.
 */
export function normalizeAccount(
  email: string,
  name: string,
): { email: string; name: string } {
  const account = { email: email.trim().toLowerCase(), name: name.trim() };
  if (
    account.email.length > EMAIL_MAX_LENGTH ||
    !EMAIL_PATTERN.test(account.email) ||
    !account.name ||
    account.name.length > ACCOUNT_NAME_MAX_LENGTH
  )
    throw new Rejection("A valid email and name are required.");
  return account;
}

function groupNameKey(name: string) {
  return name.trim().toLowerCase();
}

function isProgramGroup(groups: Group[], id: string, programUuid: string) {
  return groups.some((g) => g.id === id && g.programUuid === programUuid);
}
