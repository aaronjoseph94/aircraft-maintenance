/**
 * Responsibility: Names the Settings anchors that install-wide settings link
 *   to, and the path of the About these records page.
 * Layer: Domain. Pure constants and one formatter; no I/O, no React.
 * Dependencies: none.
 *
 * A notice elsewhere in the app links straight to the block that changes a
 * setting, so each block's anchor is a stable name, not a heading's wording.
 */

/**
 * The Organization section's blocks, in the order the section shows them.
 * Each anchor is its block's element id.
 */
export const ORGANIZATION_ANCHORS = [
  "getting-started",
  "organization-details",
  "organization-look",
  "organization-flight-types",
  "records-time-zone",
  "privacy-and-terms",
] as const;

/** The System section's blocks that other screens link to. */
export const SYSTEM_ANCHORS = ["email-sending", "offsite-backups"] as const;

/**
 * The AI section's blocks: the Ask AI settings, the MCP switch and a
 * person's own connections. Ask AI and the MCP switch were in System, and the
 * connections in My account, before the section existed; an address that
 * names one still opens the AI section.
 */
export const AI_ANCHORS = [
  "ask-ai",
  "mcp-connections",
  "ai-tool-connections",
] as const;

/** An Organization block's anchor. */
export type OrganizationAnchor = (typeof ORGANIZATION_ANCHORS)[number];

/** Any Settings block's anchor. */
export type SettingsAnchor =
  | OrganizationAnchor
  | (typeof SYSTEM_ANCHORS)[number]
  | (typeof AI_ANCHORS)[number];

/**
 * The link that opens Settings at one block.
 *
 * @param anchor - The block's anchor.
 * @returns For example "/settings#organization-flight-types".
 */
export function settingsHref(
  anchor: SettingsAnchor,
): `/settings#${SettingsAnchor}` {
  return `/settings#${anchor}`;
}

/** The page every view, the owner portal included, opens to learn how this
 * install keeps its records. */
export const ABOUT_PATH = "/about";
