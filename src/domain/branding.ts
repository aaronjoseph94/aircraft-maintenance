/**
 * Responsibility: The install's public look: its accent presets, the stored
 *   branding state and its commands, shared by the server and the demo.
 * Layer: Domain. Pure zod schemas and functions; no I/O, no React.
 * Dependencies: zod, ./installConfig (name, accent and version rules),
 *   ./installProfile (type), ./organization (type), ./organizationNames,
 *   ./settingVersions.
 *
 * Every view, and the page before sign-in, shows the branding, so the state
 * holds a preset id and image versions only: nothing private, and no URL or
 * text a person typed.
 */
// A namespace import, not { z }: the z object holds all of zod, its locales
// included, which the Worker's bundle would then keep.
import * as z from "zod";
import {
  ACCENT_ID_PATTERN,
  ASSET_VERSION_PATTERN,
  DEFAULT_ACCENT,
  installNameSchema,
  isPrintableText,
} from "./installConfig";
import type { ProfileHolder } from "./installProfile";
import type { Organization } from "./organization";
import { SHORT_NAME_MAX } from "./organizationNames";
import { readPayload, type SettingVersion } from "./settingVersions";

/** The accent colors a system administrator may choose, the default first. */
export const ACCENT_PRESETS = [
  "cobalt",
  "navy",
  "indigo",
  "violet",
  "plum",
  "slate",
] as const;

/** One accent preset. */
export type AccentId = (typeof ACCENT_PRESETS)[number];

// Defined with the browser config, which carries the accent and the logo
// version before sign-in, so the Worker need not load this module's rules.
export {
  ACCENT_ID_PATTERN,
  ASSET_VERSION_PATTERN,
  DEFAULT_ACCENT,
} from "./installConfig";

const ACCENT_REFUSAL = "Choose one of the accent colors.";
/** The ways an icon set's background is made, as the upload names them. */
export const ICON_SOURCES = ["white", "accent", "square"] as const;
const BRANDING_FIELDS = ["accent", "logo", "icons", "aircraftPhoto"] as const;

/**
 * The preset an accent id names.
 *
 * @param id - Any id, such as one a newer release stored.
 * @returns The preset; {@link DEFAULT_ACCENT} for an id this release lacks.
 */
export function accentOf(id: string): AccentId {
  return ACCENT_PRESETS.find((preset) => preset === id) ?? DEFAULT_ACCENT;
}

const assetVersionSchema = z.string().regex(ASSET_VERSION_PATTERN);

/**
 * The branding as stored, one JSON payload per version. Unknown keys are
 * dropped, so nothing but these fields is ever stored or shown.
 *
 * @throws {z.ZodError} From `parse()`: an accent id or an asset version that
 *   breaks its pattern, or an unknown icon source. A well-formed accent id
 *   this release lacks reads as cobalt instead.
 */
export const brandingStateSchema = z.object({
  accent: z.string().regex(ACCENT_ID_PATTERN).transform(accentOf),
  logo: assetVersionSchema.optional(),
  icons: z
    .object({ version: assetVersionSchema, source: z.enum(ICON_SOURCES) })
    .optional(),
  aircraftPhoto: assetVersionSchema.optional(),
});

/** The install's branding: its accent and the versions of its images. */
export type BrandingState = z.infer<typeof brandingStateSchema>;

/** The branding of an install that never changed it. Copy before editing. */
export const DEFAULT_BRANDING: Readonly<BrandingState> = {
  accent: DEFAULT_ACCENT,
};

/**
 * The branding as the device's cached profile holds it, for screens in every
 * view.
 *
 * @param s - A snapshot or anything else that carries the cached profile.
 * @returns The branding; a fresh copy of {@link DEFAULT_BRANDING} when the
 *   copy lacks the field (cached by an older release) or no longer fits the
 *   rules.
 */
export function brandingOf(s: ProfileHolder): BrandingState {
  const cached = brandingStateSchema.safeParse(s.installProfile?.branding);
  return cached.success ? cached.data : { ...DEFAULT_BRANDING };
}

/**
 * The branding as system administrators' forms read it: the value, the
 * version a change must name, and whether the stored value can be read.
 */
export interface BrandingRecord {
  /** The stored branding; the defaults when never saved or damaged. */
  value: BrandingState;
  /** The newest version; 0 when never saved. */
  version: number;
  /** The newest version cannot be read; only a reset replaces it. */
  damaged: boolean;
}

/**
 * The administrators' record of the stored branding, for the server and the
 * demo.
 *
 * @param row - The newest stored version, or nothing when never saved.
 * @returns As {@link BrandingRecord}; a damaged row gives the defaults and
 *   never any of its payload.
 */
export function brandingRecordOf(
  row: SettingVersion | null | undefined,
): BrandingRecord {
  const read = readPayload("branding", row, brandingStateSchema);
  return {
    value: read.state === "read" ? read.value : { ...DEFAULT_BRANDING },
    version: row?.version ?? 0,
    damaged: read.state === "damaged",
  };
}

/**
 * One administrator's change to the branding. A reset returns it to the
 * defaults, and is the only command that replaces a damaged stored value.
 * Removing the logo or returning to the standard icons or the bundled
 * aircraft photo keeps their files.
 */
export type BrandingCommand =
  | { kind: "accent"; accent: AccentId }
  | { kind: "reset" }
  | { kind: "removeLogo" }
  | { kind: "defaultIcons" }
  | { kind: "defaultAircraftPhoto" };

/** How an icon set's background was made from its source image. */
export type IconSource = (typeof ICON_SOURCES)[number];

/**
 * Images the server has checked and stored, put in place by their versions.
 * Never a browser command: only the upload may name an image version.
 */
export type BrandingUpload =
  | { kind: "logo"; logo: string }
  | { kind: "icons"; icons: { version: string; source: IconSource } }
  | { kind: "aircraftPhoto"; aircraftPhoto: string };

/**
 * A branding command as the browser sends it.
 *
 * @throws {z.ZodError} From `parse()`: "Choose one of the accent colors." for
 *   an accent outside the presets; zod's message for an unknown kind.
 */
export const brandingCommandSchema: z.ZodType<BrandingCommand> =
  z.discriminatedUnion("kind", [
    z.object({
      kind: z.literal("accent"),
      accent: z.enum(ACCENT_PRESETS, { error: ACCENT_REFUSAL }),
    }),
    z.object({ kind: z.literal("reset") }),
    z.object({ kind: z.literal("removeLogo") }),
    z.object({ kind: z.literal("defaultIcons") }),
    z.object({ kind: z.literal("defaultAircraftPhoto") }),
  ]);

/** A command's result: the next state and its change-log row. */
export interface BrandingChange {
  next: BrandingState;
  action: `branding.${string}`;
  /** `{ damaged: true }` when a reset replaces a value that cannot be read;
   * its payload is never copied into the change log. */
  before: Partial<BrandingState> | { damaged: true };
  after: Partial<BrandingState>;
}

/**
 * Applies one command or stored upload to the branding.
 *
 * @param state - The current branding; left unchanged.
 * @param command - A parsed command, or an upload the server stored.
 * @returns The next state, the change-log action
 *   (`branding.accent_updated`, `.reset`, `.logo_removed`, `.icons_reset`,
 *   `.aircraft_photo_reset`, `.logo_updated`, `.icons_updated` or
 *   `.aircraft_photo_updated`) and only the fields that differ,
 *   each side as it was; both sides empty when nothing changes, which
 *   {@link changesBranding} tells apart.
 */
export function applyBrandingCommand(
  state: BrandingState,
  command: BrandingCommand | BrandingUpload,
): BrandingChange {
  const { next, action } = nextBranding(state, command);
  return { next, action, ...changedFields(state, next) };
}

/**
 * Applies one command to the stored branding, for the server and the demo.
 *
 * @param row - The newest stored version, or nothing when never saved.
 * @param command - A parsed command, or an upload the server stored.
 * @returns As {@link applyBrandingCommand}, from the defaults when never
 *   saved. A reset of a damaged row writes the defaults with `before`
 *   `{ damaged: true }` and every default field `after`.
 * @throws {SettingPayloadError} For any other command on a damaged row:
 *   each keeps the rest of the stored branding, so it never guesses at it.
 */
export function brandingChangeFor(
  row: SettingVersion | null | undefined,
  command: BrandingCommand | BrandingUpload,
): BrandingChange {
  const read = readPayload("branding", row, brandingStateSchema);
  if (read.state === "read") return applyBrandingCommand(read.value, command);
  if (read.state === "absent")
    return applyBrandingCommand(DEFAULT_BRANDING, command);
  if (command.kind !== "reset") throw read.error;
  const next = { ...DEFAULT_BRANDING };
  return {
    next,
    action: "branding.reset",
    before: { damaged: true },
    after: { ...next },
  };
}

/**
 * Whether a command changes the branding, so a save writes a version.
 *
 * @param change - What {@link applyBrandingCommand} returned.
 * @returns False when every field stays as it was.
 */
export function changesBranding(change: BrandingChange): boolean {
  return (
    Object.keys(change.before).length + Object.keys(change.after).length > 0
  );
}

/** The version of the public branding's shape, so the Worker can tell. */
export const PUBLIC_BRANDING_SCHEMA_VERSION = 1;

/**
 * Where the install's Convex answers the public branding, on its site URL.
 * The server routes it and the Worker reads it, so both name one path.
 */
export const PUBLIC_BRANDING_PATH = "/public/v1/branding";

/** A public image, named by its version only. */
export const assetRefSchema = z.strictObject({ version: assetVersionSchema });

/**
 * What anyone may read of the install before sign-in: the organization's
 * names, the accent id and the image versions. Strict, so a body with any
 * other field is refused whole. The accent keeps an id this release lacks,
 * for a page that knows it.
 *
 * @throws {z.ZodError} From `parse()`: an extra field, another schema
 *   version, or a value off its rule.
 */
export const publicBrandingSchema = z.strictObject({
  schemaVersion: z.literal(PUBLIC_BRANDING_SCHEMA_VERSION),
  name: installNameSchema.optional(),
  shortName: z
    .string()
    .trim()
    .min(1)
    .max(SHORT_NAME_MAX)
    .refine(isPrintableText)
    .optional(),
  accent: z.string().regex(ACCENT_ID_PATTERN),
  logo: assetRefSchema.optional(),
  icons: assetRefSchema.optional(),
  aircraftPhoto: assetRefSchema.optional(),
});

/** The install's public branding, as the page before sign-in reads it. */
export type PublicBranding = z.infer<typeof publicBrandingSchema>;

/**
 * The public branding of an install, built field by field so nothing else
 * of the organization or the stored branding can reach it: no address,
 * website, certificate number or icon source.
 *
 * @param organization - The organization, or null before its first save.
 * @param branding - The stored branding.
 * @returns The allow-listed fields, absent ones left out.
 */
export function publicBrandingOf(
  organization: Pick<Organization, "name" | "shortName"> | null,
  branding: BrandingState,
): PublicBranding {
  const shown: PublicBranding = {
    schemaVersion: PUBLIC_BRANDING_SCHEMA_VERSION,
    accent: branding.accent,
  };
  if (organization?.name) shown.name = organization.name;
  if (organization?.shortName) shown.shortName = organization.shortName;
  if (branding.logo) shown.logo = { version: branding.logo };
  if (branding.icons) shown.icons = { version: branding.icons.version };
  if (branding.aircraftPhoto)
    shown.aircraftPhoto = { version: branding.aircraftPhoto };
  return shown;
}

function nextBranding(
  state: BrandingState,
  command: BrandingCommand | BrandingUpload,
): Pick<BrandingChange, "next" | "action"> {
  switch (command.kind) {
    case "accent":
      return {
        next: { ...state, accent: command.accent },
        action: "branding.accent_updated",
      };
    case "reset":
      return { next: { ...DEFAULT_BRANDING }, action: "branding.reset" };
    case "removeLogo":
      return { next: without(state, "logo"), action: "branding.logo_removed" };
    case "defaultIcons":
      return { next: without(state, "icons"), action: "branding.icons_reset" };
    case "defaultAircraftPhoto":
      return {
        next: without(state, "aircraftPhoto"),
        action: "branding.aircraft_photo_reset",
      };
    case "logo":
      return {
        next: { ...state, logo: command.logo },
        action: "branding.logo_updated",
      };
    case "icons":
      return {
        next: { ...state, icons: command.icons },
        action: "branding.icons_updated",
      };
    case "aircraftPhoto":
      return {
        next: { ...state, aircraftPhoto: command.aircraftPhoto },
        action: "branding.aircraft_photo_updated",
      };
  }
}

function without(
  state: BrandingState,
  field: "logo" | "icons" | "aircraftPhoto",
) {
  const next = { ...state };
  delete next[field];
  return next;
}

function changedFields(before: BrandingState, after: BrandingState) {
  const changed = BRANDING_FIELDS.filter(
    (field) => JSON.stringify(before[field]) !== JSON.stringify(after[field]),
  );
  const side = (state: BrandingState): Partial<BrandingState> =>
    Object.fromEntries(
      changed.filter((f) => state[f] !== undefined).map((f) => [f, state[f]]),
    );
  return { before: side(before), after: side(after) };
}
