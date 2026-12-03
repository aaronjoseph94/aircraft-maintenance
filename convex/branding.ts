/**
 * Responsibility: System administrators change the install's branding,
 *   upload its images and remove replaced ones; the server reads them for
 *   the public routes and other features.
 * Layer: Server. Public mutation, query and action over internal steps; the
 *   rules are src/domain's.
 * Dependencies: convex/values, ./_generated, ./access (admin),
 *   ./attachments, ./organization, ./rateLimits, ./settingVersions,
 *   ./userErrors, src/domain (branding, brandingImages, brandingRemoval,
 *   rejection, settingVersions).
 *
 * One look per install, so nothing here takes a Flight Program. Images are
 * public once in place, so an upload is checked by its bytes on the server
 * and stored only after every check passes.
 */
import { ConvexError, v, type Infer } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import {
  action,
  internalMutation,
  internalQuery,
  mutation,
  query,
} from "./_generated/server";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { admin } from "./access";
import { storeEachThenFinish } from "./attachments";
import { readOrganization } from "./organization";
import { consume, HOUR } from "./rateLimits";
import {
  appendVersion,
  latestVersion,
  listVersions,
  reportDamagedSetting,
} from "./settingVersions";
import { exposeRejections } from "./userErrors";
import {
  brandingChangeFor,
  brandingCommandSchema,
  brandingRecordOf,
  brandingStateSchema,
  changesBranding,
  DEFAULT_BRANDING,
  ICON_SOURCES,
  publicBrandingOf,
  publicBrandingSchema,
  type BrandingRecord,
  type BrandingState,
  type BrandingUpload,
  type PublicBranding,
} from "../src/domain/branding";
import {
  assertBrandImages,
  assetVersionOf,
  BRAND_IMAGE_KINDS,
  ICON_SET,
  iconSetVersion,
  sha256Hex,
  type BrandImageKind,
} from "../src/domain/brandingImages";
import {
  brandingImagesOf,
  brandingRemovalFor,
  brandingVersionSchema,
  IMAGE_ALREADY_REMOVED,
  removalReason,
  type BrandingImages,
} from "../src/domain/brandingRemoval";
import { Rejection } from "../src/domain/rejection";
import {
  nextVersion,
  readPayload,
  SETTING_VERSION_LIST_MAX,
  settingReason,
} from "../src/domain/settingVersions";

/**
 * Applies one administrator's command to the branding. Writes one version
 * and its `branding.*` change-log row in one transaction, or nothing for a
 * command that leaves the branding as it is. A reset writes the defaults,
 * and is the repair for a stored value that cannot be read.
 *
 * @param command - A `BrandingCommand` as JSON.
 * @param version - The `branding` version the form was opened on.
 * @param reason - Why, trimmed and kept on the version and its change-log
 *   row.
 * @returns The current version: the new one, or the stored one when nothing
 *   changed.
 * @throws {Error} "An active account and session are required."
 * @throws {ConvexError} "Administrator permission required."; "Choose one of
 *   the accent colors."; zod's message for an unknown command kind; "Keep
 *   the reason to 500 characters."; STALE_RECORD_MESSAGE ("This record was
 *   changed by someone else. Review the differences.") for a stale
 *   `version`, even for a command that would change nothing.
 * @throws {SyntaxError} For a `command` that is not JSON, which the app never
 *   sends; production shows it as "Server Error".
 * @throws {SettingPayloadError} "The stored branding setting, version <n>,
 *   cannot be read." for any command but a reset while the stored branding
 *   cannot be read, shown as "Server Error": an accent change keeps the
 *   stored images, so it never guesses at them.
 */
export const command = mutation({
  args: {
    command: v.string(),
    version: v.number(),
    reason: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<{ version: number }> => {
    const user = await admin(ctx);
    const command = exposeRejections(() =>
      brandingCommandSchema.parse(JSON.parse(args.command)),
    );
    const reason = exposeRejections(() => settingReason(args.reason));
    const row = await latestVersion(ctx, "branding");
    const applied = exposeRejections(() => {
      nextVersion("branding", row?.version ?? 0, args.version);
      return brandingChangeFor(row, command);
    });
    if (!changesBranding(applied)) return { version: args.version };
    const version = await appendVersion(ctx, "branding", {
      expectedVersion: args.version,
      savedBy: user._id,
      reason,
      schema: brandingStateSchema,
      payload: applied.next,
      action: applied.action,
      before: applied.before,
      after: applied.after,
    });
    return { version };
  },
});

/**
 * The branding for the administrators' Look block: its value, the version a
 * change must name, and whether the stored value can be read, so the block
 * can offer the reset that repairs it.
 *
 * @returns As `brandingRecordOf`: the defaults at version 0 before any save;
 *   for a damaged row the defaults, its version and `damaged`, logged with
 *   its key and version only.
 * @throws {Error} "An active account and session are required."
 * @throws {ConvexError} "Administrator permission required."
 */
export const get = query({
  args: {},
  handler: async (ctx): Promise<BrandingRecord> => {
    await admin(ctx);
    const row = await latestVersion(ctx, "branding");
    const record = brandingRecordOf(row);
    if (record.damaged && row) reportDamagedSetting("branding", row);
    return record;
  },
});

/**
 * The branding for server features, such as the public route. Checks no
 * permission: the branding is public by design.
 *
 * @returns The stored branding; the defaults when never saved or when the
 *   stored value cannot be read, so one damaged row never stops those
 *   features. A damaged row is logged with its key and version only, once
 *   per server isolate.
 */
export async function readBranding(
  ctx: QueryCtx | MutationCtx,
): Promise<BrandingState> {
  const row = await latestVersion(ctx, "branding");
  const read = readPayload("branding", row, brandingStateSchema);
  if (read.state === "read") return read.value;
  // Features fall back to the defaults, so the log is where an operator
  // learns which row to repair.
  if (read.state === "damaged" && row) reportDamagedSetting("branding", row);
  return { ...DEFAULT_BRANDING };
}

/**
 * The branding anyone may read before sign-in, for the public route. Checks
 * no permission: it holds only the allow-list.
 *
 * @returns The organization's names, the accent id and image versions; the
 *   defaults for a setting never saved or whose stored value cannot be read.
 * @throws {z.ZodError} Only if the built branding broke the allow-list's
 *   rules, which the stored schemas rule out; the route then fails rather
 *   than show it.
 */
export const publicBranding = internalQuery({
  args: {},
  handler: async (ctx): Promise<PublicBranding> => {
    const organization = await readOrganization(ctx);
    const branding = await readBranding(ctx);
    return publicBrandingSchema.parse(publicBrandingOf(organization, branding));
  },
});

// A flood of uploads costs storage and checks; 20 an hour covers any
// administrator choosing a logo and icons by trial and error.
const UPLOADS_PER_HOUR = 20;
const UPLOAD_ALLOWANCE =
  "Branding uploads are limited to 20 an hour. Try again later.";
const NO_ICON_SOURCE = "Choose a background for the icons.";
// A hundred icon sets' rows: a year of monthly changes many times over.
// Older images stay on file and are listed once newer ones are removed.
const ASSET_ROWS_LISTED = 400;
const UNKNOWN_USER = "Unknown user";
const literals = <T extends string>(values: readonly T[]) =>
  v.union(...values.map((value) => v.literal(value)));
const uploadKind = literals(BRAND_IMAGE_KINDS);
const storedImage = v.object({
  storageId: v.id("_storage"),
  file: v.optional(v.string()),
  sha256: v.string(),
  contentType: v.union(v.literal("image/png"), v.literal("image/webp")),
  bytes: v.number(),
  width: v.number(),
  height: v.number(),
});
type StoredImage = Infer<typeof storedImage>;

/**
 * Puts a new logo, icon set or default aircraft photo in place for the whole
 * install. Checks the caller, then the files by their bytes, then the
 * caller's hourly allowance, all before storing anything. Then it stores the
 * files as the types their bytes proved and commits them, deleting every
 * stored file again if the commit fails.
 *
 * @param kind - "logo" (one PNG), "icons" (four PNGs, in `ICON_SET` order)
 *   or "aircraftPhoto" (one WebP or PNG of 1280 × 500).
 * @param files - Each file's declared MIME type and bytes; the type is
 *   checked against the bytes, never trusted.
 * @param version - The `branding` version the form was opened on.
 * @param source - How the icons' background was made; required for icons.
 * @returns The current branding version: the new one, or the stored one
 *   when the image is already in place.
 * @throws {Error} "An active account and session are required."
 * @throws {ConvexError} "Administrator permission required."; the refusals
 *   of `assertBrandImages`; "Choose a background for the icons."; "Branding
 *   uploads are limited to 20 an hour. Try again later."; STALE_RECORD_MESSAGE
 *   for a stale `version`, after the allowance is spent.
 * @throws {SettingPayloadError} While the stored branding cannot be read,
 *   shown as "Server Error"; a reset repairs it.
 */
export const upload = action({
  args: {
    kind: uploadKind,
    files: v.array(v.object({ type: v.string(), bytes: v.bytes() })),
    version: v.number(),
    source: v.optional(literals(ICON_SOURCES)),
  },
  handler: async (ctx, args): Promise<{ version: number }> => {
    await ctx.runQuery(internal.branding.authorizeUpload, {});
    const checked = exposeRejections(() => checkUpload(args));
    await ctx.runMutation(internal.branding.admitUpload, {});
    const shas = await Promise.all(args.files.map((f) => sha256Hex(f.bytes)));
    const assetVersion =
      args.kind === "icons"
        ? await iconSetVersion(shas)
        : assetVersionOf(shas[0]);
    // Stored as the type the bytes proved, never the type the caller sent.
    const files = args.files.map(({ bytes }, i) => ({
      bytes,
      type: checked[i].contentType,
    }));
    return storeEachThenFinish(ctx, files, (ids) =>
      ctx.runMutation(internal.branding.commitUpload, {
        kind: args.kind,
        version: args.version,
        source: args.source,
        assetVersion,
        images: ids.map((storageId, i) => ({
          storageId,
          file: args.kind === "icons" ? ICON_SET[i].file : undefined,
          sha256: shas[i],
          bytes: args.files[i].bytes.byteLength,
          ...checked[i],
        })),
      }),
    );
  },
});

/**
 * Refuses anyone but a system administrator, for the upload to call before
 * it reads the files.
 *
 * @throws {ConvexError} "Administrator permission required."
 */
export const authorizeUpload = internalQuery({
  args: {},
  handler: async (ctx) => {
    await admin(ctx);
    return null;
  },
});

/**
 * Counts one upload against the administrator's hourly allowance.
 *
 * @throws {ConvexError} "Administrator permission required."; "Branding
 *   uploads are limited to 20 an hour. Try again later."
 */
export const admitUpload = internalMutation({
  args: {},
  handler: async (ctx) => {
    const user = await admin(ctx);
    await consume(
      ctx,
      `branding-upload:${user._id}`,
      UPLOADS_PER_HOUR,
      HOUR,
      UPLOAD_ALLOWANCE,
    );
    return null;
  },
});

/**
 * Files stored, checked images and puts them in place: one `brandingAssets`
 * row per file (an image already on file keeps its row, and the new copy is
 * deleted), then one version and its audit row naming each file's SHA-256,
 * type, size and dimensions. Writes no version when the image is already in
 * place.
 *
 * @returns As {@link upload}.
 * @throws As {@link upload}, from the administrator check on.
 */
export const commitUpload = internalMutation({
  args: {
    kind: uploadKind,
    version: v.number(),
    source: v.optional(literals(ICON_SOURCES)),
    assetVersion: v.string(),
    images: v.array(storedImage),
  },
  handler: async (ctx, args): Promise<{ version: number }> => {
    const user = await admin(ctx);
    const row = await latestVersion(ctx, "branding");
    const applied = exposeRejections(() => {
      nextVersion("branding", row?.version ?? 0, args.version);
      return brandingChangeFor(row, uploadOf(args));
    });
    await fileImages(ctx, args.kind, args.assetVersion, args.images, user._id);
    if (!changesBranding(applied)) return { version: args.version };
    // The audit names each file by what it is, never by where it is stored.
    const images = args.images.map(
      ({ file, sha256, contentType, bytes, width, height }) => ({
        file,
        sha256,
        contentType,
        bytes,
        width,
        height,
      }),
    );
    const version = await appendVersion(ctx, "branding", {
      expectedVersion: args.version,
      savedBy: user._id,
      schema: brandingStateSchema,
      payload: applied.next,
      action: applied.action,
      before: applied.before,
      after: { ...applied.after, images },
    });
    return { version };
  },
});

/**
 * A stored image's file, for the public image routes. Checks no permission:
 * branding images are public by design. A replaced image stays served until
 * an administrator removes it, since old PDFs and devices may still name it.
 *
 * @param kind - The image's kind.
 * @param assetVersion - Its version.
 * @param file - For icons, which of the set; absent for the others.
 * @returns Its file and type; null when no image of that kind, version and
 *   file is on file.
 */
export const publicAsset = internalQuery({
  args: {
    kind: literals(BRAND_IMAGE_KINDS),
    assetVersion: v.string(),
    file: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const row = (await imageRows(ctx, args.kind, args.assetVersion)).find(
      (image) => image.file === args.file,
    );
    return row
      ? { storageId: row.storageId, contentType: row.contentType }
      : null;
  },
});

/**
 * Removes a replaced image for good: its file and image rows (all four of
 * an icon set), with one version that copies the latest branding and names
 * the image and its SHA-256s, and its `branding.image_removed` change-log
 * row, in one transaction. Copies already on devices, at the edge for up to
 * five minutes, or in saved PDFs stay where they are.
 *
 * @param assetId - Any row of the image, as `images` lists it.
 * @param reason - Why; required, trimmed and kept on the version and its
 *   change-log row.
 * @param version - The `branding` version the list was read at.
 * @returns The new branding version.
 * @throws {Error} "An active account and session are required."
 * @throws {ConvexError} "Administrator permission required."; "Enter a
 *   reason."; "Keep the reason to 500 characters."; "This image was already
 *   removed."; STALE_RECORD_MESSAGE for a stale `version`; "This image is in
 *   use. Replace it or return to the standard one first." Each writes
 *   nothing.
 * @throws {SettingPayloadError} While the stored branding cannot be read,
 *   shown as "Server Error"; a reset repairs it.
 */
export const removeImage = mutation({
  args: {
    assetId: v.id("brandingAssets"),
    reason: v.string(),
    version: v.number(),
  },
  handler: async (ctx, args): Promise<{ version: number }> => {
    const user = await admin(ctx);
    const reason = exposeRejections(() => removalReason(args.reason));
    const asset = await ctx.db.get(args.assetId);
    if (!asset) throw new ConvexError(IMAGE_ALREADY_REMOVED);
    const { kind, assetVersion } = asset;
    const rows = await imageRows(ctx, kind, assetVersion);
    const row = await latestVersion(ctx, "branding");
    const removed = {
      assetId: args.assetId,
      kind,
      assetVersion,
      sha256: rows.map((image) => image.sha256),
    };
    const removal = exposeRejections(() => {
      nextVersion("branding", row?.version ?? 0, args.version);
      return brandingRemovalFor(row, removed);
    });
    for (const image of rows) {
      await ctx.storage.delete(image.storageId);
      await ctx.db.delete(image._id);
    }
    const version = await appendVersion(ctx, "branding", {
      expectedVersion: args.version,
      savedBy: user._id,
      reason,
      schema: brandingVersionSchema,
      payload: removal.next,
      action: removal.action,
      after: removal.after,
    });
    return { version };
  },
});

/**
 * The install's branding images for the administrators' Look block: the
 * current branding, the replaced images that may be removed, and the
 * removals among the newest SETTING_VERSION_LIST_MAX versions (older ones
 * stay in the change log).
 *
 * @returns As `brandingImagesOf`: names, never user ids; a version that
 *   cannot be read listed as damaged, never failing the list.
 * @throws {Error} "An active account and session are required."
 * @throws {ConvexError} "Administrator permission required."
 */
export const images = query({
  args: {},
  handler: async (ctx): Promise<BrandingImages> => {
    await admin(ctx);
    const versions = await listVersions(
      ctx,
      "branding",
      SETTING_VERSION_LIST_MAX,
    );
    const assets = await ctx.db
      .query("brandingAssets")
      .order("desc")
      .take(ASSET_ROWS_LISTED);
    const names = await userNames(ctx, [
      ...versions.map((row) => row.savedBy),
      ...assets.map((row) => row.uploadedBy),
    ]);
    return brandingImagesOf({
      versions,
      assets: assets.map(
        ({ _id, kind, assetVersion, uploadedAt, uploadedBy }) => ({
          assetId: _id,
          kind,
          assetVersion,
          uploadedAt,
          uploadedBy,
        }),
      ),
      nameOf: (id) => names.get(id) ?? UNKNOWN_USER,
    });
  },
});

// The rows of one image: one file, or the four of an icon set.
function imageRows(ctx: QueryCtx, kind: BrandImageKind, assetVersion: string) {
  return ctx.db
    .query("brandingAssets")
    .withIndex("asset", (q) =>
      q.eq("kind", kind).eq("assetVersion", assetVersion),
    )
    .take(ICON_SET.length);
}

function checkUpload(args: {
  kind: BrandImageKind;
  files: { type: string; bytes: ArrayBuffer }[];
  source?: string;
}) {
  const checked = assertBrandImages(args.kind, args.files);
  if (args.kind === "icons" && !args.source)
    throw new Rejection(NO_ICON_SOURCE);
  return checked;
}

function uploadOf(args: {
  kind: BrandImageKind;
  assetVersion: string;
  source?: (typeof ICON_SOURCES)[number];
}): BrandingUpload {
  if (args.kind === "logo") return { kind: "logo", logo: args.assetVersion };
  if (args.kind === "aircraftPhoto")
    return { kind: "aircraftPhoto", aircraftPhoto: args.assetVersion };
  if (!args.source) throw new Rejection(NO_ICON_SOURCE);
  return {
    kind: "icons",
    icons: { version: args.assetVersion, source: args.source },
  };
}

// The same bytes give the same version, so an image already on file keeps
// its one row and file, and the copy just stored is deleted.
async function fileImages(
  ctx: MutationCtx,
  kind: BrandImageKind,
  assetVersion: string,
  images: StoredImage[],
  uploadedBy: Id<"users">,
): Promise<void> {
  const onFile = await imageRows(ctx, kind, assetVersion);
  for (const { storageId, ...facts } of images) {
    if (onFile.some((row) => row.file === facts.file)) {
      await ctx.storage.delete(storageId);
      continue;
    }
    await ctx.db.insert("brandingAssets", {
      ...facts,
      kind,
      assetVersion,
      storageId,
      uploadedAt: Date.now(),
      uploadedBy,
    });
  }
}

async function userNames(
  ctx: QueryCtx,
  ids: readonly string[],
): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  for (const id of new Set(ids)) {
    const userId = ctx.db.normalizeId("users", id);
    const user = userId && (await ctx.db.get(userId));
    if (user) names.set(id, user.name ?? "Unnamed user");
  }
  return names;
}
