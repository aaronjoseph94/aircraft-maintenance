/**
 * Responsibility: Administration: accounts and permission groups, and each
 *   user's own logbook wording.
 * Layer: Server. Public actions and mutations over internal steps; every
 *   change is audited.
 * Dependencies: @convex-dev/auth/server, convex (access, certifications,
 *   programContext, memberships, accountGuards, pushSubscriptions,
 *   mcpTokens, validators, userErrors), src/domain (certifications,
 *   releaseStatements, logbookWording, programs, accountRules).
 */
import { certificationsSchema } from "../src/domain/certifications";
import { releaseStatementsSchema } from "../src/domain/releaseStatements";
import { logbookPhrasesSchema } from "../src/domain/logbookWording";
import { currentUser, group } from "./access";
import { recordCertifications } from "./certifications";
import { context } from "./programContext";
import { activeProgram, programPermission } from "../src/domain/programs";
import { readsProgram } from "../src/domain/model";
import {
  action,
  mutation,
  internalQuery,
  internalMutation,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { ConvexError, v } from "convex/values";
import {
  createAccount,
  modifyAccountCredentials,
  invalidateSessions,
} from "@convex-dev/auth/server";
import { admin, audit } from "./access";
import { syncMemberships } from "./memberships";
import { revokeMcpTokens } from "./mcpTokens";
import { forgetDevices } from "./pushSubscriptions";
import { permission } from "./validators";
import {
  assertAdministratorRemains,
  assertGroupNameFree,
  assertKeepsOwnAdministration,
  assertKeepsOwnSystemAdministration,
  assertKnownGroups,
  EMAIL_UNAVAILABLE,
  normalizeGroup,
  normalizeMemberName,
  observersGroup,
  removesActiveAdministrator,
  type AdministrationView,
  type GroupFields,
} from "../src/domain/accountRules";
import {
  assertCreatedHere,
  clearSignInLockout,
  endSessions,
  reserveNewAccount,
  uniformCreateError,
  validateAccount,
} from "./accountGuards";
import { exposeRejections } from "./userErrors";

const accountArgs = {
  email: v.string(),
  name: v.string(),
  password: v.string(),
};

const groupArgs = {
  id: v.optional(v.id("groups")),
  programUuid: v.optional(v.string()),
  programAdmin: v.optional(v.boolean()),
  owner: v.optional(v.boolean()),
  // Sent only by apps from before board groups were retired (ADR-0026);
  // normalizeGroup refuses true.
  board: v.optional(v.boolean()),
  name: v.string(),
  aircraftIds: v.array(v.string()),
  // An empty list means every program aircraft only when this is true
  // (assertGroupAircraftChoice); clients before #34 omit it.
  allAircraft: v.optional(v.boolean()),
  permissions: v.array(permission),
};

/**
 * The calling system administrator, for actions, which cannot read the
 * database themselves.
 *
 * @returns The administrator's user id.
 * @throws As `admin`.
 */
export const checkAdmin = internalQuery({
  args: {},
  handler: async (ctx) => (await admin(ctx))._id,
});

/**
 * Audits a new account as "user.created".
 *
 * @param actorId - The administrator who created it.
 * @param userId - The new account.
 * @throws {ConvexError} "An account is never recorded as creating itself."
 *   when the two are the same: that row is the removed bootstrap's grant,
 *   which unauditedAdministrators counts as audited.
 */
export const recordProvision = internalMutation({
  args: { actorId: v.string(), userId: v.string() },
  handler: async (ctx, { actorId, userId }) => {
    if (actorId === userId)
      throw new ConvexError("An account is never recorded as creating itself.");
    await audit(ctx, actorId, "user.created", userId);
  },
});

/**
 * Spends one of the administrator's hourly account requests and checks the
 * email, before any hashing, so an existing account is never touched and its
 * password never tested.
 *
 * @param email - The normalized email.
 * @returns The administrator's id, whether the email is free, and when that
 *   was checked.
 * @throws {ConvexError} As `admin`; the request allowance's refusal.
 */
export const reserveCreate = internalMutation({
  args: { email: v.string() },
  handler: async (ctx, { email }) => {
    const actor = await admin(ctx);
    return {
      actorId: actor._id,
      ...(await reserveNewAccount(ctx, actor._id, email)),
    };
  },
});

/**
 * Creates an active account with no groups; audits "user.created".
 *
 * @param email - The login email; stored trimmed and lower-cased, the form
 *   sign-in looks it up in.
 * @param name - The person's name; up to 150 characters after trimming, and
 *   stored trimmed.
 * @param password - 15 or more characters, not a common one (ADR-0009).
 * @returns The new user's id.
 * @throws {ConvexError} As `admin`; "A valid email and name are required.";
 *   the password's and the allowance's refusals; EMAIL_UNAVAILABLE.
 */
export const createUser = action({
  args: accountArgs,
  handler: async (ctx, args): Promise<string> => {
    await ctx.runQuery(internal.admin.checkAdmin, {});
    const { email, name } = validateAccount(
      args.email,
      args.name,
      args.password,
    );
    const { actorId, available, checkedAt } = await ctx.runMutation(
      internal.admin.reserveCreate,
      { email },
    );
    if (!available) throw new ConvexError(EMAIL_UNAVAILABLE);
    const { user } = await createAccount(ctx, {
      provider: "password",
      account: { id: email, secret: args.password },
      profile: {
        name,
        email,
        active: true,
        isAdmin: false,
        groupIds: [],
      },
    }).catch((error: unknown) => {
      throw uniformCreateError(error);
    });
    assertCreatedHere(user, checkedAt);
    await ctx.runMutation(internal.admin.recordProvision, {
      actorId,
      userId: user._id,
    });
    return user._id;
  },
});

/**
 * The account a system administrator resets the password of.
 *
 * @param id - The account.
 * @returns The user, which has an email.
 * @throws {ConvexError} As `admin`; "Account not found." for a missing
 *   account or one without an email.
 */
export const accountForReset = internalQuery({
  args: { id: v.id("users") },
  handler: async (ctx, { id }) => {
    await admin(ctx);
    const user = await ctx.db.get(id);
    if (!user?.email) throw new ConvexError("Account not found.");
    return user;
  },
});

/**
 * Sets an account's password, ends its sessions, revokes its AI tool tokens
 * and unlocks it; audits "user.password_reset".
 *
 * @param id - The account.
 * @param password - 15 or more characters, not a common one (ADR-0009).
 * @throws {ConvexError} As {@link accountForReset}; the account and password
 *   refusals of {@link createUser}.
 */
export const resetPassword = action({
  args: { id: v.id("users"), password: v.string() },
  handler: async (ctx, { id, password }) => {
    const user = await ctx.runQuery(internal.admin.accountForReset, { id });
    const actorId = await ctx.runQuery(internal.admin.checkAdmin, {});
    validateAccount(user.email!, user.name ?? "User", password);
    await modifyAccountCredentials(ctx, {
      provider: "password",
      account: { id: user.email!, secret: password },
    });
    await invalidateSessions(ctx, { userId: id });
    await ctx.runMutation(internal.admin.recordPasswordReset, {
      actorId,
      userId: id,
    });
  },
});

/**
 * Audits a password reset, which also unlocks the account: it clears the
 * failed-sign-in counter and records whether one was cleared. Like the reset
 * sessions, the account's alerted devices are forgotten and its AI tool
 * tokens revoked; the row counts them as `mcpTokensRevoked`.
 *
 * @param actorId - The administrator.
 * @param userId - The account reset.
 */
export const recordPasswordReset = internalMutation({
  args: { actorId: v.string(), userId: v.id("users") },
  handler: async (ctx, args) => {
    const signInLockoutCleared = await clearSignInLockout(ctx, args.userId);
    await forgetDevices(ctx, args.userId);
    const mcpTokensRevoked = await revokeMcpTokens(ctx, args.userId);
    await audit(ctx, args.actorId, "user.password_reset", args.userId, {
      after: { signInLockoutCleared, mcpTokensRevoked },
    });
  },
});

/**
 * Sets an account's status, administrator flag and groups, and optionally its
 * Flight Programs, name and certifications. A selected program where no
 * chosen group grants read access adds its Observers group. Audits
 * "user.permissions_changed"; disabling ends every session, forgets the
 * account's alerted devices and revokes its AI tool tokens. Certifications
 * are filed as the member's own save files them (`recordCertifications`): a
 * new or changed one waits for approval.
 *
 * @param programUuids - The programs the groups must belong to, when given.
 * @param certificationsPayload - JSON, as `certificationsSchema`.
 * @throws {ConvexError} As `admin`; "User not found."; "Keep at least one
 *   active administrator."; "You cannot remove your own system administrator
 *   access. Ask another administrator to make this change." for the caller's
 *   own account; "Group not found."; "Flight Program not found.";
 *   "Permission groups must belong to the selected Flight Programs."; "Select
 *   an existing permission group for this Flight Program."; "Enter a name of
 *   up to 150 characters." (counted after trimming); the issue text of
 *   certifications `certificationsSchema` refuses; "<Kind> date of issue
 *   cannot be in the future." for a new or changed certificate.
 */
export const updateUser = mutation({
  args: {
    id: v.id("users"),
    active: v.boolean(),
    isAdmin: v.boolean(),
    groupIds: v.array(v.id("groups")),
    programUuids: v.optional(v.array(v.string())),
    name: v.optional(v.string()),
    certificationsPayload: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const actor = await admin(ctx);
    const before = await ctx.db.get(args.id);
    if (!before) throw new ConvexError("User not found.");
    await assertLastAdministratorKept(ctx, before, args);
    exposeRejections(() =>
      assertKeepsOwnSystemAdministration(actor._id, before._id, args),
    );
    const groupIds = await chooseGroups(ctx, args.groupIds, args.programUuids);
    const typed = args.name;
    const name =
      typed === undefined
        ? undefined
        : exposeRejections(() => normalizeMemberName(typed));
    const payload = args.certificationsPayload;
    const certifications =
      payload === undefined
        ? undefined
        : exposeRejections(() =>
            certificationsSchema.parse(JSON.parse(payload)),
          );
    await ctx.db.patch(args.id, {
      active: args.active,
      isAdmin: args.isAdmin,
      groupIds,
      ...(name === undefined ? {} : { name }),
    });
    await syncMemberships(ctx, args.id);
    await audit(ctx, actor._id, "user.permissions_changed", args.id, {
      before: accessFields(before),
      after: accessFields({ ...args, groupIds }),
    });
    if (!args.active) await endDisabledSessions(ctx, actor._id, before);
    if (certifications !== undefined)
      await recordCertifications(ctx, actor._id, before, certifications);
  },
});

/**
 * How many rows of one action that leave the administrator flag alone (group
 * edits, mostly) the unaudited-administrator check reads per account before
 * it reports the account as not checked.
 */
export const MAX_FLAG_ROWS_PER_ACTION = 100;

/**
 * An active system administrator the change log does not show being granted:
 * no row (`none`), a hand-written manual entry (`manual_entry`), or too many
 * rows to tell (`not_checked`).
 */
export type UnauditedAdministrator = {
  id: Id<"users">;
  email: string | null;
  grantedBy: "none" | "manual_entry" | "not_checked";
};

/**
 * Active system administrators whose newest change-log row that set the flag
 * is not an audited grant, as a direct edit or a deploy-key import leaves
 * them. Audited grants are the claim's or the removed bootstrap's
 * "user.created" and a "user.permissions_changed" that turned the flag on; a
 * later demotion cancels them. Reads only those actions and
 * "audit.manual_entry", at most MAX_FLAG_ROWS_PER_ACTION of each per account.
 *
 * @returns The accounts, oldest first; an empty list when every grant is
 *   audited.
 */
export const unauditedAdministrators = internalQuery({
  args: {},
  handler: async (ctx): Promise<UnauditedAdministrator[]> => {
    const found: UnauditedAdministrator[] = [];
    for (const user of await ctx.db.query("users").collect()) {
      if (user.isAdmin !== true || user.active !== true) continue;
      const grantedBy = await administratorGrant(ctx, user._id);
      if (grantedBy !== "audited")
        found.push({ id: user._id, email: user.email ?? null, grantedBy });
    }
    return found;
  },
});

/**
 * Creates or updates a permission group. A system administrator manages any
 * group; a Flight Program administrator, those of their active program.
 * Audits "group.saved".
 *
 * @returns The group's id.
 * @throws {ConvexError} "Administrator permission required for this Flight
 *   Program."; "Flight Program changed. Reopen the form in the correct
 *   program."; "Group not found."; then `normalizeGroup`'s refusals, among
 *   them "A permission group cannot be moved to another Flight Program.",
 *   "Board groups no longer grant access. Delete this group instead of
 *   editing it." (any edit of a stored board group), "Board groups are no
 *   longer available." (a new one), "Group name is required.", "Write
 *   permissions also require read access." and "Select a Flight Program for
 *   this group." (also for a program that does not exist); "You cannot
 *   remove your own Flight Program administrator access. Ask another
 *   administrator to make this change." for an edit that would end a Flight
 *   Program administrator's own access; "Group aircraft must belong to its
 *   Flight Program."; "Group name already exists in this Flight Program."
 *   for a name the program already uses (any case).
 */
export const saveGroup = mutation({
  args: groupArgs,
  handler: async (ctx, args) => {
    const actor = await currentUser(ctx);
    const state = actor.isAdmin
      ? undefined
      : await assertProgramAdministrator(ctx, actor, args.programUuid);
    const existing = args.id ? await ctx.db.get(args.id) : undefined;
    if (args.id && !existing) throw new ConvexError("Group not found.");
    const before = existing ?? undefined;
    const fields = exposeRejections(() =>
      normalizeGroup(args, before && group(before)),
    );
    if (state && args.id) assertEditKeepsActor(state, args.id, fields);
    await assertGroupScope(ctx, fields.programUuid, fields.aircraftIds);
    await assertNameFree(ctx, fields, before);
    const id = args.id ?? (await ctx.db.insert("groups", fields));
    if (args.id) await ctx.db.patch(id, fields);
    await audit(ctx, actor._id, "group.saved", id, {
      programUuid: args.programUuid,
      before,
      // The administrator's aircraft-access choice is kept with the saved
      // fields: it is how groupAudit tells an intended empty list (all
      // aircraft) from one an edit before #34 left behind.
      after:
        args.allAircraft === undefined
          ? fields
          : { ...fields, allAircraft: args.allAircraft },
    });
    return id;
  },
});

/**
 * Replaces the caller's own logbook phrases; audits
 * "user.logbook_phrases_updated".
 *
 * @throws As `currentUser`.
 * @throws {ConvexError} The issue text of phrases `logbookPhrasesSchema`
 *   refuses.
 */
export const saveLogbookPhrases = mutation({
  args: { phrases: v.array(v.string()) },
  handler: async (ctx, { phrases }) => {
    const user = await currentUser(ctx);
    const logbookPhrases = exposeRejections(() =>
      logbookPhrasesSchema.parse(phrases),
    );
    await ctx.db.patch(user._id, { logbookPhrases });
    await audit(ctx, user._id, "user.logbook_phrases_updated", user._id, {
      after: { logbookPhrases },
    });
  },
});

/**
 * Replaces the caller's own return-to-service statements; audits
 * "user.release_statements_updated".
 *
 * @throws As `currentUser`.
 * @throws {ConvexError} The issue text of statements
 *   `releaseStatementsSchema` refuses.
 */
export const saveReleaseStatements = mutation({
  args: {
    statements: v.array(v.object({ label: v.string(), text: v.string() })),
  },
  handler: async (ctx, { statements }) => {
    const user = await currentUser(ctx);
    const releaseStatements = exposeRejections(() =>
      releaseStatementsSchema.parse(statements),
    );
    await ctx.db.patch(user._id, { releaseStatements });
    await audit(ctx, user._id, "user.release_statements_updated", user._id, {
      after: { releaseStatements },
    });
  },
});

// Reads every account only when the save takes an active administrator
// away, so ordinary saves stay out of a conflict with every account write.
async function assertLastAdministratorKept(
  ctx: MutationCtx,
  before: Doc<"users">,
  next: { active: boolean; isAdmin: boolean },
) {
  const stored = administratorFlags(before);
  if (!removesActiveAdministrator(stored, next)) return;
  const accounts = (await ctx.db.query("users").collect()).map(
    administratorFlags,
  );
  exposeRejections(() => assertAdministratorRemains(stored, next, accounts));
}

function administratorFlags(user: Doc<"users">) {
  return { isAdmin: user.isAdmin === true, active: user.active === true };
}

async function chooseGroups(
  ctx: MutationCtx,
  chosen: Id<"groups">[],
  programUuids: string[] | undefined,
) {
  const groups = await ctx.db.query("groups").collect();
  const groupIds = [...new Set(chosen)];
  exposeRejections(() => assertKnownGroups(groups.map(group), groupIds));
  if (programUuids === undefined) return groupIds;
  const programs = await ctx.db.query("programs").collect();
  if (programUuids.some((uuid) => !programs.some((p) => p.uuid === uuid)))
    throw new ConvexError("Flight Program not found.");
  const programOf = (id: Id<"groups">) =>
    groups.find((g) => g._id === id)!.programUuid ?? "";
  if (groupIds.some((id) => !programUuids.includes(programOf(id))))
    throw new ConvexError(
      "Permission groups must belong to the selected Flight Programs.",
    );
  for (const uuid of new Set(programUuids))
    if (!grantsRead(groups, groupIds, uuid))
      groupIds.push(requireObservers(groups, uuid));
  return groupIds;
}

function grantsRead(
  groups: Doc<"groups">[],
  ids: Id<"groups">[],
  uuid: string,
) {
  return groups.some(
    (g) => ids.includes(g._id) && g.programUuid === uuid && readsProgram(g),
  );
}

function requireObservers(groups: Doc<"groups">[], uuid: string) {
  const observers = observersGroup(groups.map(group), uuid);
  if (!observers)
    throw new ConvexError(
      "Select an existing permission group for this Flight Program.",
    );
  return observers.id as Id<"groups">;
}

function accessFields(
  user: Pick<Doc<"users">, "active" | "isAdmin" | "groupIds">,
) {
  return {
    active: user.active,
    isAdmin: user.isAdmin,
    groupIds: user.groupIds,
  };
}

// Disabling ends every session, so re-enabling revives none on lost devices,
// every alerted device, so none keeps showing the member's alerts, and every
// AI tool token, which would otherwise read again on re-enabling.
async function endDisabledSessions(
  ctx: MutationCtx,
  actorId: string,
  before: Doc<"users">,
) {
  const sessions = await endSessions(ctx, before._id);
  await forgetDevices(ctx, before._id);
  const mcpTokensRevoked = await revokeMcpTokens(ctx, before._id);
  if (before.active || sessions || mcpTokensRevoked)
    await audit(ctx, actorId, "user.sessions_ended", before._id, {
      after: { sessions, mcpTokensRevoked },
    });
}

// Returns the context it checked, so the self-lockout check that follows
// reuses it instead of reading the groups again.
async function assertProgramAdministrator(
  ctx: MutationCtx,
  actor: Doc<"users">,
  programUuid: string | undefined,
) {
  const state = await context(ctx, actor);
  if (!programPermission(state, "admin"))
    throw new ConvexError(
      "Administrator permission required for this Flight Program.",
    );
  if (activeProgram(state) !== programUuid)
    throw new ConvexError(
      "Flight Program changed. Reopen the form in the correct program.",
    );
  return state;
}

function assertEditKeepsActor(
  state: AdministrationView,
  id: Id<"groups">,
  fields: GroupFields,
) {
  const groups = state.groups.map((g) =>
    g.id === id ? { ...g, ...fields } : g,
  );
  exposeRejections(() =>
    assertKeepsOwnAdministration(fields.programUuid, state, {
      ...state,
      groups,
    }),
  );
}

async function assertNameFree(
  ctx: MutationCtx,
  fields: GroupFields,
  before: Doc<"groups"> | undefined,
) {
  const groups = await ctx.db
    .query("groups")
    .withIndex("program", (q) => q.eq("programUuid", fields.programUuid))
    .collect();
  exposeRejections(() =>
    assertGroupNameFree(groups.map(group), fields, before && group(before)),
  );
}

async function assertGroupScope(
  ctx: MutationCtx,
  programUuid: string,
  aircraftIds: string[],
) {
  const program = await ctx.db
    .query("programs")
    .withIndex("uuid", (q) => q.eq("uuid", programUuid))
    .unique();
  if (!program)
    throw new ConvexError("Select a Flight Program for this group.");
  for (const uuid of aircraftIds) {
    const aircraft = await ctx.db
      .query("aircraft")
      .withIndex("uuid", (q) => q.eq("uuid", uuid))
      .unique();
    // A missing aircraft has no program, so it is refused here too.
    if (aircraft?.programUuid !== programUuid)
      throw new ConvexError(
        "Group aircraft must belong to its Flight Program.",
      );
  }
}

// The actions whose rows set the administrator flag.
const FLAG_ACTIONS = [
  "user.created",
  "user.permissions_changed",
  "audit.manual_entry",
] as const;

type FlagChange = { action: string; at: number; granted: boolean };

// Decides on the newest row that set the flag, so a grant that a later
// demotion undid no longer covers a flag written straight into the table.
async function administratorGrant(
  ctx: QueryCtx,
  userId: Id<"users">,
): Promise<UnauditedAdministrator["grantedBy"] | "audited"> {
  let newest: FlagChange | null = null;
  for (const action of FLAG_ACTIONS) {
    const change = await newestFlagChange(ctx, userId, action);
    if (change === "not_checked") return "not_checked";
    if (change && (!newest || change.at > newest.at)) newest = change;
  }
  if (newest?.granted !== true) return "none";
  return newest.action === "audit.manual_entry" ? "manual_entry" : "audited";
}

async function newestFlagChange(
  ctx: QueryCtx,
  userId: Id<"users">,
  action: string,
): Promise<FlagChange | null | "not_checked"> {
  const rows = await ctx.db
    .query("audit")
    .withIndex("entityAction", (q) =>
      q.eq("entityUuid", userId).eq("action", action),
    )
    .order("desc")
    .take(MAX_FLAG_ROWS_PER_ACTION);
  for (const row of rows) {
    const granted = flagSetBy(row);
    if (granted !== undefined)
      return { action, at: row._creationTime, granted };
  }
  return rows.length === MAX_FLAG_ROWS_PER_ACTION ? "not_checked" : null;
}

// The flag a row set, or undefined when it left the flag alone. Every
// "user.created" sets it: true for the claim and for the removed bootstrap,
// which audited its administrator creating itself with no fields.
function flagSetBy(row: Doc<"audit">): boolean | undefined {
  const after = adminFlag(row.after);
  if (row.action === "user.created")
    return (
      after === true ||
      (row.after === undefined && row.actorId === row.entityUuid)
    );
  if (typeof after !== "boolean") return undefined;
  const unchanged =
    row.action === "user.permissions_changed" &&
    after === (adminFlag(row.before) === true);
  return unchanged ? undefined : after;
}

type AuditFlags = { isAdmin?: unknown; values?: unknown };

// A manual entry keeps the values it was given under `values`, and its
// `before` may be any JSON.
function adminFlag(json: string | undefined): unknown {
  const fields = asFlags(json === undefined ? undefined : JSON.parse(json));
  return fields?.isAdmin ?? asFlags(fields?.values)?.isAdmin;
}

function asFlags(value: unknown): AuditFlags | undefined {
  return typeof value === "object" && value !== null
    ? (value as AuditFlags)
    : undefined;
}
