/**
 * Responsibility: One snapshot per role and view the app knows, with the
 *   screens each may reach from the shell's menus, in menu order.
 * Layer: Test. Fixture for unit tests; never shipped in the build.
 * Dependencies: src/data/demo.ts (demoSnapshot), src/domain/model.ts (types).
 *
 * The lists were recorded from the sidebar shell before the Sky top bar
 * replaced it: the port may move a screen, never add or drop one.
 */
import { demoSnapshot } from "../../src/data/demo";
import type { Group, Snapshot } from "../../src/domain/model";

/** A role or view whose menu the shell tests pin. */
export type MenuRole = keyof typeof REACHABLE_SCREENS;

const WORKSPACE_START = [
  "/",
  "/flight-plans",
  "/checklists",
  "/flights",
  "/discrepancies",
  "/inspections",
  "/planning",
  "/planning/calendar",
  "/airworthiness",
  "/work-orders",
  "/task-cards",
  "/parts-requests",
  "/components",
  "/scan",
];
const MEMBER_WORKSPACE = [
  ...WORKSPACE_START,
  "/programs",
  "/aircraft",
  "/saved-addresses",
  "/manuals",
  "/sync",
  "/history",
  "/alerts",
  "/glossary",
  "/settings",
];
const ADMIN_WORKSPACE = [
  ...WORKSPACE_START,
  "/inventory",
  "/programs",
  "/aircraft",
  "/purchase-orders",
  "/vendors",
  "/saved-addresses",
  "/manuals",
  "/sync",
  "/history",
  "/alerts",
  "/admin",
  "/costs",
  "/glossary",
  "/settings",
];
// Whoever manages the inventory (maintenance permission) also reaches
// Inventory and Vendors (ADR-0029), but not purchasing, costs or Administration.
const MECHANIC_WORKSPACE = [
  ...WORKSPACE_START,
  "/inventory",
  "/programs",
  "/aircraft",
  "/vendors",
  "/saved-addresses",
  "/manuals",
  "/sync",
  "/history",
  "/alerts",
  "/glossary",
  "/settings",
];
const ADMIN_IN_OWNER_VIEW = ["/", "/admin", "/costs", "/glossary"];

/**
 * The screens each role reaches from the menus, in menu order. A retired
 * board group (ADR-0026) grants nothing, so every role that holds only
 * retired board groups reaches what a member with no group reaches, and one
 * that also holds an owner group reaches the owner view alone.
 */
export const REACHABLE_SCREENS = {
  systemAdmin: ADMIN_WORKSPACE,
  programAdmin: ADMIN_WORKSPACE,
  mechanic: MECHANIC_WORKSPACE,
  readOnly: MEMBER_WORKSPACE,
  noGroup: MEMBER_WORKSPACE,
  pilot: [
    "/",
    "/flight-plans",
    "/checklists",
    "/flights",
    "/discrepancies",
    "/manuals",
    "/sync",
    "/glossary",
    "/settings",
  ],
  owner: ["/", "/glossary"],
  retiredBoard: MEMBER_WORKSPACE,
  retiredBoardOwner: MEMBER_WORKSPACE,
  ownerAndRetiredBoard: ["/", "/glossary"],
  // A system administrator never gets a reduced view.
  systemAdminInOwnerGroup: ADMIN_WORKSPACE,
  adminOwnerGroup: ADMIN_IN_OWNER_VIEW,
  adminOwnerAndRetiredBoardGroups: ADMIN_IN_OWNER_VIEW,
  adminRetiredBoardGroup: MEMBER_WORKSPACE,
} satisfies Record<string, string[]>;

/** Every role {@link REACHABLE_SCREENS} pins, in table order. */
export const MENU_ROLES = Object.keys(REACHABLE_SCREENS) as MenuRole[];

const ROLE_GROUPS: Record<MenuRole, Partial<Group>[]> = {
  systemAdmin: [],
  programAdmin: [{ permissions: ["read"], programAdmin: true }],
  mechanic: [{ permissions: ["read", "maintenance"] }],
  readOnly: [{ permissions: ["read"] }],
  noGroup: [],
  pilot: [{ permissions: ["read", "flight", "discrepancy"] }],
  owner: [{ permissions: ["read"], owner: true }],
  retiredBoard: [{ permissions: ["read"], board: true }],
  retiredBoardOwner: [{ permissions: ["read"], board: true, owner: true }],
  ownerAndRetiredBoard: [
    { permissions: ["read"], owner: true },
    { permissions: ["read"], board: true },
  ],
  systemAdminInOwnerGroup: [{ permissions: ["read"], owner: true }],
  adminOwnerGroup: [{ permissions: ["read"], owner: true, programAdmin: true }],
  adminOwnerAndRetiredBoardGroups: [
    { permissions: ["read"], owner: true, programAdmin: true },
    { permissions: ["read"], board: true },
  ],
  adminRetiredBoardGroup: [
    { permissions: ["read"], board: true, programAdmin: true },
  ],
};

/**
 * The demo snapshot as seen by a user in the given role: the demo's system
 * administrator for the `systemAdmin` roles, otherwise its pilot member
 * with the role's groups in the demo program.
 *
 * @param role - The role to sign in as.
 * @returns A fresh snapshot.
 */
export function roleSnapshot(role: MenuRole): Snapshot {
  const base = demoSnapshot();
  const systemAdmin = role.startsWith("systemAdmin");
  const person = systemAdmin ? base.user : base.members[1];
  const groups = ROLE_GROUPS[role].map((group, index) => ({
    ...group,
    id: `${role}-${index}`,
    name: `${role} ${index}`,
    programUuid: base.programs![0].uuid,
    aircraftIds: [base.aircraft[0].uuid],
  })) as Group[];
  const user = { ...person, groupIds: groups.map((group) => group.id) };
  return { ...base, groups: [...base.groups, ...groups], user } as Snapshot;
}
