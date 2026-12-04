/**
 * Responsibility: Defines an install's browser config (`/config.json`), its
 *   deploy-time install settings, and the hosts its CSP must allow.
 * Layer: Domain. Zod schemas and pure functions; no I/O, no React.
 * Dependencies: zod, src/domain/productIdentity.ts (PRODUCT_NAME).
 *
 * Devices on older releases read the config a newer Worker serves, and each
 * release reads the copies devices stored. So within schemaVersion 1 only add
 * optional fields with defaults: never add an enum value, tighten or loosen a
 * limit, remove a field or retype one. A new version takes two releases: one
 * that reads both while its Worker still serves v1, then one that serves v2.
 * A reader never drops a version a device may still hold in storage. Version
 * 1 was tightened once, before any release (DNS hosts only, no control
 * characters); from release 1 on, this rule holds without exception.
 */
// A namespace import, not { z }: the z object holds all of zod, its locales
// included, which the Worker's bundle would then keep.
import * as z from "zod";
import { PRODUCT_NAME } from "./productIdentity";

/** The config version this release writes and reads. */
export const INSTALL_CONFIG_SCHEMA_VERSION = 1;
/** The longest install name, in characters after trimming. */
export const APP_NAME_MAX = 60;
/** The icons version of the bundled default icons. */
export const DEFAULT_ICONS_VERSION = "default";
/** Today's colors, so an install that never chose an accent looks as before. */
export const DEFAULT_ACCENT = "cobalt";
/**
 * The shape of any accent id, known to this release or not. It is safe as an
 * HTML attribute value and a CSS selector part.
 */
export const ACCENT_ID_PATTERN = /^[a-z][a-z0-9-]{0,31}$/;
/** An image's version: the first 16 hex digits of its SHA-256. */
export const ASSET_VERSION_PATTERN = /^[a-f0-9]{16}$/;

/** Whether the in-browser demo is never shown, offered, or the only mode. */
export const DEMO_MODES = ["off", "offered", "only"] as const;
/** A customer's install holds real records; staging is the vendor's own. */
export const INSTALL_ENVIRONMENTS = ["production", "staging"] as const;
/** One of {@link INSTALL_ENVIRONMENTS}. */
export type InstallEnvironment = (typeof INSTALL_ENVIRONMENTS)[number];

/** Refusal, at `convexUrl`, of a config with no backend and no demo. */
export const CONVEX_URL_REQUIRED = 'Set convexUrl when demo is "off".';
/** Refusal, at `convexUrl`, of a backend on a demo-only install. */
export const CONVEX_URL_FORBIDDEN = 'Leave out convexUrl when demo is "only".';
/** Refusal of a browser config's `convexUrl` that is not a bare origin. */
export const BACKEND_URL_RULE =
  "Use an https origin on a DNS name and the default port, or http on this " +
  "computer (127.0.0.1, localhost or [::1]), with no path, query or " +
  "credentials.";
/** Refusal, at a `convexSiteUrl`, of a custom domain with no site URL. */
export const CONVEX_SITE_URL_REQUIRED =
  "Set convexSiteUrl for a Convex custom domain: only a <name>.convex.cloud " +
  "URL names its site.";
/** Refusal of missing or malformed `securityContacts` (RFC 9116 Contact). */
export const SECURITY_CONTACTS_RULE =
  "List 1 or 2 security contacts as mailto: or https: URIs on DNS names, " +
  "with no spaces, at least one of them mailto:.";
/** Refusal of an additional deployment that is the install's `convexUrl`. */
export const ADDITIONAL_DEPLOYMENT_DUPLICATE =
  "An additional Convex deployment repeats convexUrl.";
/**
 * The plain-text body of the Worker's 500 for `/config.json` when the
 * install's variables do not validate. Browsers read only this exact answer
 * as settings that need an administrator.
 */
export const INSTALL_SETTINGS_INVALID_TEXT =
  "This install's settings are not valid.";

// Plain http is only for a backend on this computer (development, local
// tests); these are the hostnames URL gives for loopback.
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);
const DNS_LABEL = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";
const DNS_LABEL_RULE =
  "Use 1 to 63 lowercase letters, digits and dashes, starting and ending " +
  "with a letter or digit.";
const HTTPS_ORIGIN_RULE =
  "Use an https origin on a DNS name and the default port, with no path, " +
  "query or credentials.";
// Two or more labels, the last with a letter. URL writes an IPv4 address as
// dotted digits, so this refuses IP literals too, and every character (`*`,
// `;`, `,`, `'`) a host could use to widen or split the pinned CSP.
const DNS_HOSTNAME = new RegExp(
  `^(?:${DNS_LABEL}\\.)+(?=[a-z0-9-]*[a-z])${DNS_LABEL}$`,
);
// URL parsing drops some of these without a word, and a line break would
// add a line to the file the value is written into (security.txt).
const SPACE_OR_CONTROL = /[\s\p{Cc}]/u;
const NON_PRINTABLE = /[\p{Cc}\p{Zl}\p{Zp}]/u;
// Enough for any security address, and no %-escape that decodes to a break.
const EMAIL_LOCAL_PART = /^[A-Za-z0-9._+-]+$/;
const CONVEX_CLOUD_SUFFIX = ".convex.cloud";
const CONVEX_SITE_SUFFIX = ".convex.site";
// A change of Convex address keeps the other deployment listed until the
// devices still using it have drained (ADR-0016).
const MAX_ADDITIONAL_DEPLOYMENTS = 2;
// The vendor's security address, then the customer's optional one.
const MAX_SECURITY_CONTACTS = 2;

// A refused URL stops the cross-field checks below: they would report it a
// second time, and the site checks would parse it.
const backendUrl = z
  .string()
  .refine(isBackendUrl, { message: BACKEND_URL_RULE, abort: true })
  .transform(originOf);
const httpsOrigin = z
  .string()
  .refine((text) => isOriginOnly(text) && isHttpsOnDnsName(text), {
    message: HTTPS_ORIGIN_RULE,
    abort: true,
  })
  .transform(originOf);
const dnsLabel = z.string().regex(new RegExp(`^${DNS_LABEL}$`), DNS_LABEL_RULE);

/**
 * The install's name, as the app and its records show it: trimmed, 1 to
 * APP_NAME_MAX characters, on one line.
 *
 * @throws {z.ZodError} From `parse()`: "Use no control characters or line
 *   breaks.", or zod's length messages.
 */
export const installNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(APP_NAME_MAX)
  .refine(isPrintableText, "Use no control characters or line breaks.");

const sharedFields = {
  schemaVersion: z.literal(INSTALL_CONFIG_SCHEMA_VERSION),
  demo: z.enum(DEMO_MODES).default("off"),
  environment: z.enum(INSTALL_ENVIRONMENTS).default("production"),
  appName: installNameSchema.default(PRODUCT_NAME),
};

/**
 * The browser contract: what `/config.json` answers and the device stores.
 * Unknown fields are stripped, so an older release reads a newer config.
 *
 * @throws {z.ZodError} From `parse()`: {@link BACKEND_URL_RULE},
 *   {@link CONVEX_URL_REQUIRED} or {@link CONVEX_URL_FORBIDDEN} at
 *   `convexUrl`, and field rules elsewhere.
 */
export const installConfigSchema = z
  .object({
    ...sharedFields,
    convexUrl: backendUrl.optional(),
    sentryDsn: z
      .string()
      .refine(isSentryDsn, {
        message:
          "Use an https URL on a DNS name and the default port, with no " +
          "secret key.",
      })
      .optional(),
    iconsVersion: z
      .string()
      .regex(/^[A-Za-z0-9-]{1,64}$/)
      .default(DEFAULT_ICONS_VERSION),
    installId: dnsLabel.optional(),
    // Any well-formed id, so a page that knows a newer preset can show it.
    accent: z.string().regex(ACCENT_ID_PATTERN).default(DEFAULT_ACCENT),
    logoVersion: z.string().regex(ASSET_VERSION_PATTERN).optional(),
  })
  .superRefine(checkBackendForDemo);

/** A validated browser config. */
export type InstallConfig = z.infer<typeof installConfigSchema>;

const deploymentSchema = z.strictObject({
  convexUrl: httpsOrigin,
  convexSiteUrl: httpsOrigin.optional(),
});
type ConvexDeployment = z.infer<typeof deploymentSchema>;

/**
 * Everything the deploy needs to set up one install: the Worker's variables
 * and the overlay files come from it. Unknown keys are refused, which catches
 * typos; `sentryDsn` and `installId` are refused because the deploy sets them.
 * Every URL names a DNS host, and `securityContacts` come back normalised.
 *
 * @throws {z.ZodError} From `parse()`: the config's backend rules (https
 *   only here), {@link SECURITY_CONTACTS_RULE},
 *   {@link CONVEX_SITE_URL_REQUIRED}, {@link ADDITIONAL_DEPLOYMENT_DUPLICATE},
 *   "Leave out convexSiteUrl without convexUrl.", and field rules elsewhere.
 */
export const installSettingsSchema = z
  .strictObject({
    ...sharedFields,
    convexUrl: httpsOrigin.optional(),
    workerName: dnsLabel,
    host: z.string().refine(isDnsHostname, {
      message: "Use a lowercase domain name, with no scheme or port.",
    }),
    convexSiteUrl: httpsOrigin.optional(),
    additionalConvexDeployments: z
      .array(deploymentSchema)
      .max(MAX_ADDITIONAL_DEPLOYMENTS)
      .optional(),
    // Stored as each URL's normalised form, which security.txt prints.
    securityContacts: z
      .array(z.string())
      .refine(isSecurityContactList, SECURITY_CONTACTS_RULE)
      .transform((contacts) => contacts.map((contact) => new URL(contact).href))
      .optional(),
  })
  .superRefine(checkSettings);

/** Validated install settings. */
export type InstallSettings = z.infer<typeof installSettingsSchema>;

/** The hosts an install's CSP allows, as CSP source expressions. */
export interface CspSources {
  /** `connect-src`: each Convex cloud host (https, wss) and site host. */
  connect: string[];
  /** `img-src`: each Convex site host, which serves file links. */
  img: string[];
}

/**
 * The HTTP actions URL of a Convex deployment, which serves its file links.
 *
 * @param deployment - The deployment's URL and, for a custom domain, its site.
 * @returns `convexSiteUrl` when given; otherwise the `.convex.site` twin of a
 *   `<name>.convex.cloud` URL.
 * @throws {Error} {@link CONVEX_SITE_URL_REQUIRED}, with the URL, for a custom
 *   domain without `convexSiteUrl`.
 * @throws {TypeError} When `convexUrl` is not a URL.
 */
export function convexSiteUrlOf(deployment: {
  convexUrl: string;
  convexSiteUrl?: string;
}): string {
  const site = deployment.convexSiteUrl ?? derivedSiteUrl(deployment.convexUrl);
  if (site === undefined)
    throw new Error(`${CONVEX_SITE_URL_REQUIRED} (${deployment.convexUrl})`);
  return site;
}

/**
 * The sources an install's pinned CSP needs: every Convex deployment a device
 * may still reach, then the Sentry ingest host.
 *
 * @param settings - The install's validated settings.
 * @param sentryDsn - The DSN error reports go to, already validated by
 *   {@link installConfigSchema}; absent when reporting is off.
 * @returns The deployments are `convexUrl`'s, when set, then each additional
 *   one in settings order. Per deployment, `connect` gets the cloud host over
 *   https and wss, then the site host over https, and `img` the site host; the
 *   Sentry origin comes last in `connect`. With no deployment (a demo-only
 *   install), neither lists a Convex source.
 * @throws {TypeError} When `sentryDsn` is not a URL.
 */
export function cspSourcesFor(
  settings: InstallSettings,
  sentryDsn?: string,
): CspSources {
  const deployments = deploymentsOf(settings);
  const sites = deployments.map(convexSiteUrlOf);
  const connect = deployments.flatMap((deployment, index) => {
    const { host } = new URL(deployment.convexUrl);
    return [`https://${host}`, `wss://${host}`, sites[index]];
  });
  if (sentryDsn !== undefined) connect.push(new URL(sentryDsn).origin);
  return { connect, img: sites };
}

/**
 * One line naming every problem a schema found, for deploy logs and Worker
 * errors.
 *
 * @param error - The failed parse's error.
 * @returns `"<path>: <message>"` per issue, joined by `"; "`; the path's
 *   segments are joined by dots, and an empty path reads `(root)`.
 */
export function describeIssues(error: z.ZodError): string {
  return error.issues
    .map((issue) => {
      const path = issue.path.map(String).join(".") || "(root)";
      return `${path}: ${issue.message}`;
    })
    .join("; ");
}

/**
 * Whether a hostname is a DNS name a pinned CSP may name exactly.
 *
 * @param hostname - As `URL` gives it: lowercase, IPv4 as dotted digits.
 * @returns True for two or more labels of lowercase letters, digits and
 *   inner dashes, the last with a letter; false for wildcards, IP literals,
 *   ports, a trailing dot and every other character.
 */
export function isDnsHostname(hostname: string): boolean {
  return DNS_HOSTNAME.test(hostname);
}

/**
 * Whether text can be written into a one-line value: an app name, a Worker
 * variable, a line of security.txt.
 *
 * @param text - Any text.
 * @returns False when it holds a control character (C0, DEL, C1) or a line
 *   or paragraph separator; spaces are allowed.
 */
export function isPrintableText(text: string): boolean {
  return !NON_PRINTABLE.test(text);
}

function deploymentsOf(settings: InstallSettings): ConvexDeployment[] {
  const additional = settings.additionalConvexDeployments ?? [];
  if (settings.convexUrl === undefined) return additional;
  const { convexUrl, convexSiteUrl } = settings;
  return [{ convexUrl, convexSiteUrl }, ...additional];
}

function checkBackendForDemo(
  config: { demo: (typeof DEMO_MODES)[number]; convexUrl?: string },
  ctx: z.RefinementCtx,
): void {
  if (config.demo === "off" && config.convexUrl === undefined)
    addIssue(ctx, ["convexUrl"], CONVEX_URL_REQUIRED);
  if (config.demo === "only" && config.convexUrl !== undefined)
    addIssue(ctx, ["convexUrl"], CONVEX_URL_FORBIDDEN);
}

function checkSettings(settings: InstallSettings, ctx: z.RefinementCtx): void {
  checkBackendForDemo(settings, ctx);
  if (settings.demo !== "only" && settings.securityContacts === undefined)
    addIssue(ctx, ["securityContacts"], SECURITY_CONTACTS_RULE);
  if (settings.convexUrl !== undefined)
    checkSiteKnown(settings.convexUrl, settings.convexSiteUrl, [], ctx);
  else if (settings.convexSiteUrl !== undefined)
    addIssue(
      ctx,
      ["convexSiteUrl"],
      "Leave out convexSiteUrl without convexUrl.",
    );
  settings.additionalConvexDeployments?.forEach((deployment, index) => {
    const path = ["additionalConvexDeployments", index];
    if (deployment.convexUrl === settings.convexUrl)
      addIssue(ctx, [...path, "convexUrl"], ADDITIONAL_DEPLOYMENT_DUPLICATE);
    checkSiteKnown(deployment.convexUrl, deployment.convexSiteUrl, path, ctx);
  });
}

function checkSiteKnown(
  convexUrl: string,
  convexSiteUrl: string | undefined,
  path: PropertyKey[],
  ctx: z.RefinementCtx,
): void {
  if (convexSiteUrl === undefined && derivedSiteUrl(convexUrl) === undefined)
    addIssue(ctx, [...path, "convexSiteUrl"], CONVEX_SITE_URL_REQUIRED);
}

function addIssue(
  ctx: z.RefinementCtx,
  path: PropertyKey[],
  message: string,
): void {
  ctx.addIssue({ code: "custom", path, message });
}

// A deployment at <name>.convex.cloud answers its HTTP actions at
// <name>.convex.site; a custom domain's site cannot be guessed.
function derivedSiteUrl(convexUrl: string): string | undefined {
  const { hostname } = new URL(convexUrl);
  const name = hostname.slice(0, -CONVEX_CLOUD_SUFFIX.length);
  if (!hostname.endsWith(CONVEX_CLOUD_SUFFIX) || !name) return undefined;
  return `https://${name}${CONVEX_SITE_SUFFIX}`;
}

function isBackendUrl(text: string): boolean {
  if (!isOriginOnly(text)) return false;
  const { protocol, hostname } = new URL(text);
  if (protocol === "http:") return LOOPBACK_HOSTS.has(hostname);
  return isHttpsOnDnsName(text);
}

// The DSN's user name is its public key; a password would be the secret key,
// which must never reach a browser.
function isSentryDsn(text: string): boolean {
  return (
    isParsableUrl(text) && isHttpsOnDnsName(text) && !new URL(text).password
  );
}

function isHttpsOnDnsName(text: string): boolean {
  const { protocol, port, hostname } = new URL(text);
  return protocol === "https:" && port === "" && isDnsHostname(hostname);
}

function isParsableUrl(text: string): boolean {
  return !SPACE_OR_CONTROL.test(text) && URL.canParse(text);
}

function isOriginOnly(text: string): boolean {
  if (!isParsableUrl(text)) return false;
  const url = new URL(text);
  return (
    !url.username &&
    !url.password &&
    url.pathname === "/" &&
    !url.search &&
    !url.hash
  );
}

function isSecurityContactList(contacts: string[]): boolean {
  if (contacts.length === 0 || contacts.length > MAX_SECURITY_CONTACTS)
    return false;
  const schemes = contacts.map(contactScheme);
  return !schemes.includes(undefined) && schemes.includes("mailto:");
}

function contactScheme(contact: string): string | undefined {
  if (!isParsableUrl(contact)) return undefined;
  const { protocol, pathname, username, password } = new URL(contact);
  if (protocol === "https:")
    return isHttpsOnDnsName(contact) && !username && !password
      ? protocol
      : undefined;
  return protocol === "mailto:" && isEmailAddress(pathname)
    ? protocol
    : undefined;
}

function isEmailAddress(address: string): boolean {
  const [local, domain, ...rest] = address.split("@");
  return (
    rest.length === 0 &&
    domain !== undefined &&
    EMAIL_LOCAL_PART.test(local) &&
    isDnsHostname(domain.toLowerCase())
  );
}

function originOf(text: string): string {
  return new URL(text).origin;
}
