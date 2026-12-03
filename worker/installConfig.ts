/**
 * Responsibility: Builds the install's browser config from the Worker's
 *   variables, failing closed, and the variables from a config.
 * Layer: Config. Worker code, never wrangler's main module: Cloudflare reads
 *   the main module's named exports as entrypoints.
 * Dependencies: src/domain/installConfig.ts.
 */
import {
  INSTALL_CONFIG_SCHEMA_VERSION,
  describeIssues,
  installConfigSchema,
  type InstallConfig,
} from "../src/domain/installConfig";

// One map for both directions, so the deploy's variables always read back as
// the config they came from. iconsVersion, accent and logoVersion have no
// variable: the branding gives them.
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

/** The install's Worker variables (wrangler `vars`), as a deploy sets them. */
export interface WorkerVars {
  CONVEX_URL?: string;
  DEMO?: string;
  INSTALL_ENVIRONMENT?: string;
  SENTRY_DSN?: string;
  APP_NAME?: string;
  INSTALL_ID?: string;
  /** The install's Convex site origin, where the Worker reads branding. */
  CONVEX_SITE_URL?: string;
}

/**
 * The install's public look, as the Worker serves it before sign-in. Each
 * field the config carries is valid under the config schema.
 */
export interface Branding {
  appName: string;
  shortName?: string;
  accent: string;
  iconsVersion: string;
  logoVersion?: string;
  aircraftPhotoVersion?: string;
}

/** Worker variables that do not make a valid install config. */
export class InstallVarsError extends Error {}

/**
 * The browser config `/config.json` answers. An empty variable counts as
 * unset.
 *
 * @param env - The Worker's variables.
 * @param branding - From `brandingFor` (worker/brandingSource.ts). Only its
 *   name, icons version, accent and logo version are read, and they replace
 *   the variables' when all are valid.
 * @returns A config that passes the schema, with no key for an unset
 *   optional field. An invalid branding gives way, whole, to the variables'
 *   name and the default icons version and accent.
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
  const { appName, iconsVersion, accent, logoVersion } = branding;
  const branded = installConfigSchema.safeParse({
    ...parsed.data,
    appName,
    iconsVersion,
    accent,
    ...(logoVersion === undefined ? {} : { logoVersion }),
  });
  // A bad branding from the install's Convex must not turn the variables'
  // valid config into one a device refuses.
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
