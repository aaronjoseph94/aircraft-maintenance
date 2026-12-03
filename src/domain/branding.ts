/**
 * Responsibility: The install's public look: its accent presets, the stored
 *   branding state and its commands, shared by the server and the demo.
 * Layer: Domain. Pure zod schemas and functions; no I/O, no React.
 * Dependencies: zod, ./installProfile (type).
 *
 * Every view, and later the page before sign-in, shows the branding, so the
 * state holds a preset id and image versions only: nothing private, and no
 * URL or text a person typed.
 */
import { z } from "zod";
import type { ProfileHolder } from "./installProfile";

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

/** Today's colors, so an install that never chose an accent looks as before. */
export const DEFAULT_ACCENT: AccentId = "cobalt";

/**
 * The shape of any accent id, known to this release or not. It is safe as an
 * HTML attribute value and a CSS selector part.
 */
export const ACCENT_ID_PATTERN = /^[a-z][a-z0-9-]{0,31}$/;

/** An image's version: the first 16 hex digits of its SHA-256. */
export const ASSET_VERSION_PATTERN = /^[a-f0-9]{16}$/;

const ACCENT_REFUSAL = "Choose one of the accent colors.";
const ICON_SOURCES = ["white", "accent", "square"] as const;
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

/** One administrator's change to the branding. */
export type BrandingCommand = { kind: "accent"; accent: AccentId };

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
  ]);

/** A command's result: the next state and its change-log row. */
export interface BrandingChange {
  next: BrandingState;
  action: `branding.${string}`;
  before: Partial<BrandingState>;
  after: Partial<BrandingState>;
}

/**
 * Applies one command to the branding.
 *
 * @param state - The current branding; left unchanged.
 * @param command - A parsed command.
 * @returns The next state, the change-log action (`branding.accent_updated`)
 *   and only the fields that differ, each side as it was; both sides empty
 *   when nothing changes, which {@link changesBranding} tells apart.
 */
export function applyBrandingCommand(
  state: BrandingState,
  command: BrandingCommand,
): BrandingChange {
  const next = { ...state, accent: command.accent };
  return {
    next,
    action: "branding.accent_updated",
    ...changedFields(state, next),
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
