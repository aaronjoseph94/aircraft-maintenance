/**
 * Responsibility: Builds the install's browser config from the Worker's
 *   variables, failing closed, and the variables from a config.
 * Layer: Config. Worker code, never wrangler's main module: Cloudflare reads
 *   the main module's named exports as entrypoints.
 * Dependencies: src/domain/installConfig.ts, src/domain/productIdentity.ts.
 */
import {
  DEFAULT_ICONS_VERSION,
  INSTALL_CONFIG_SCHEMA_VERSION,
  describeIssues,
  installConfigSchema,
  type InstallConfig,
} from "../src/domain/installConfig";
import { PRODUCT_NAME } from "../src/domain/productIdentity";

// One map for both directions, so the deploy's variables always read back as
// the config they came from. iconsVersion has no variable: the branding
// gives it.
const VARIABLE_OF_FIELD = [
  ["convexUrl", "CONVEX_URL"],
  ["demo", "DEMO"],
  ["environment", "INSTALL_ENVIRONMENT"],
  ["sentryDsn", "SENTRY_DSN"],
  ["appName", "APP_NAME"],
  ["installId", "INSTALL_ID"],
] as const satisfies readonly (readonly [
  keyof InstallConfig,
  keyof WorkerVars,
])[];

/** The install's Worker variables (wrangler `vars`), as the deploy sets them. */
export interface WorkerVars {
  CONVEX_URL?: string;
  DEMO?: string;
  INSTALL_ENVIRONMENT?: string;
  SENTRY_DSN?: string;
  APP_NAME?: string;
  INSTALL_ID?: string;
}

/** The install's name and icon set, each valid under the config schema. */
export interface Branding {
  appName: string;
  iconsVersion: string;
}

/** Worker variables that do not make a valid install config. */
export class InstallVarsError extends Error {}

/**
 * The install's branding: async, because a later version may read it from
 * the install's Convex.
 *
 * @param env - The Worker's variables.
 * @returns `APP_NAME`, trimmed, or the product name when it is unset or
 *   invalid; the default icons version.
 */
export async function brandingFor(env: WorkerVars): Promise<Branding> {
  const name = installConfigSchema.shape.appName.safeParse(env.APP_NAME);
  return {
    appName: name.success ? name.data : PRODUCT_NAME,
    iconsVersion: DEFAULT_ICONS_VERSION,
  };
}

/**
 * The browser config `/config.json` answers. An empty variable counts as
 * unset.
 *
 * @param env - The Worker's variables.
 * @param branding - From {@link brandingFor}. Only its name and icons
 *   version are read, and they replace the variables' when both are valid.
 * @returns A config that passes the schema, with no key for an unset
 *   optional field. An invalid branding gives way, whole, to the variables'
 *   name and the default icons version.
 * @throws {InstallVarsError} When any variable is invalid, a bad `APP_NAME`
 *   included. Its message is the {@link describeIssues} line: field paths
 *   and rules, never a variable's value, so it is safe to log.
 */
export function configFromVars(
  env: WorkerVars,
  branding: Branding,
): InstallConfig {
  const parsed = installConfigSchema.safeParse(rawConfigOf(env));
  if (!parsed.success) throw new InstallVarsError(describeIssues(parsed.error));
  const { appName, iconsVersion } = branding;
  const branded = installConfigSchema.safeParse({
    ...parsed.data,
    appName,
    iconsVersion,
  });
  // A bad branding (a later version may read it from the install's Convex)
  // must not turn the variables' valid config into one a device refuses.
  return branded.success ? branded.data : parsed.data;
}

/**
 * The Worker variables that serve a config.
 *
 * @param config - A validated config.
 * @returns `DEMO`, `INSTALL_ENVIRONMENT` and `APP_NAME` always; `CONVEX_URL`,
 *   `SENTRY_DSN` and `INSTALL_ID` only when the config sets them.
 */
export function workerVarsFor(config: InstallConfig): WorkerVars {
  const vars: WorkerVars = {};
  for (const [field, name] of VARIABLE_OF_FIELD) {
    const value = config[field];
    if (value !== undefined) vars[name] = value;
  }
  return vars;
}

// An unset variable leaves its field out rather than set to undefined: zod
// keeps an undefined key, and the config holds only what the variables set.
function rawConfigOf(
  env: WorkerVars,
): Partial<Record<keyof InstallConfig, string | number>> {
  const raw: Partial<Record<keyof InstallConfig, string | number>> = {
    schemaVersion: INSTALL_CONFIG_SCHEMA_VERSION,
  };
  for (const [field, name] of VARIABLE_OF_FIELD) {
    const value = env[name];
    if (value !== undefined && value !== "") raw[field] = value;
  }
  return raw;
}
