/**
 * Responsibility: Writes one install's deploy files from its settings: the
 *   pinned CSP in _headers, security.txt and its policy, the install epoch in
 *   sw.js, and the wrangler config that sets the Worker's variables.
 * Layer: Script. Deploy-time tooling behind scripts/install-overlay.mjs; pure
 *   functions, and `main`, the only one that reads or writes files.
 * Dependencies: src/domain/hiddenCharacters.ts,
 *   src/domain/installConfig.ts, worker/installConfig.ts,
 *   wrangler (types only), node:crypto, node:fs, node:path, node:util.
 *
 * Every install is deployed from the same release build, so these files are
 * what make an install's security headers and contacts its own. A refusal is
 * always found before anything is written.
 */
import { createHash } from "node:crypto";
import { cpSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import type { Unstable_RawConfig } from "wrangler";
import { hasHiddenCharacter } from "../src/domain/hiddenCharacters";
import {
  convexSiteUrlOf,
  cspSourcesFor,
  describeIssues,
  installConfigSchema,
  installSettingsSchema,
  isDnsHostname,
  isPrintableText,
  type CspSources,
  type InstallConfig,
  type InstallSettings,
} from "../src/domain/installConfig";
import { workerVarsFor, type WorkerVars } from "../worker/installConfig";

/** Who runs the install: a customer, or the vendor (staging, the demo). */
export type InstallKind = "customer" | "vendor";
/** wrangler's configuration file, as written and as wrangler reads it. */
export type RawWranglerConfig = Unstable_RawConfig;

/** What the deploy adds to an install's settings. */
export interface DeployInputs {
  kind: InstallKind;
  /** `VENDOR_SECURITY_CONTACT`: the mailto: contact every install lists first. */
  vendorContact: string;
  /** The vendor's Sentry DSN; absent turns error reporting off. */
  sentryDsn?: string;
}

const HIDDEN_APP_NAME =
  "The install's app name cannot hold hidden characters, such as " +
  "reading-direction marks.";

/** Settings, or a release build, the overlay will not deploy. */
export class InstallOverlayError extends Error {}

// The header line, never a "#" comment that names the policy. It matches any
// case, and spaces before the colon, so no spelling escapes the host check.
const POLICY_LINE = /^([ \t]*)(content-security-policy[ \t]*:[ \t]*)(.*)$/im;
// public/_headers keeps these wildcards for local and test builds, which reach
// any Convex deployment; an install's CSP allows only its own deployments.
const PINNED_DIRECTIVES = [
  { name: "img-src", sources: "img", wildcards: ["https://*.convex.site"] },
  {
    name: "connect-src",
    sources: "connect",
    wildcards: [
      "https://*.convex.cloud",
      "wss://*.convex.cloud",
      "https://*.convex.site",
    ],
  },
] as const satisfies readonly {
  name: string;
  sources: keyof CspSources;
  wildcards: readonly string[];
}[];
// Every host a published policy names is exact: an https or wss origin on a
// DNS name. Besides hosts it holds only keywords such as 'self', and the two
// schemes the app uses; `https:` or `*` would allow every host.
const HOST_SOURCE = /^(?:https|wss):\/\/([^/]*)$/;
const KEYWORD_SOURCE = /^'[a-z-]+'$/;
const SCHEME_SOURCES = new Set(["data:", "blob:"]);
const NO_POLICY = "_headers has no Content-Security-Policy line to pin.";
// The length of Workbox's own revisions (an MD5 in hex).
const REVISION_LENGTH = 32;
const SECURITY_TXT = ".well-known/security.txt";
const SECURITY_POLICY = ".well-known/security-policy.txt";
// RFC 9116 §2.5.5 recommends an Expires less than a year away; every deploy
// renews it.
const SECURITY_TXT_DAYS = 364;
const DAY_MS = 86_400_000;
// What public/.well-known/security-policy.txt holds until a deploy fills it.
const POLICY_TEMPLATE_NOTE =
  "Each install replaces the contact address and the web address below.\n\n";
const POLICY_EMAIL_PLACEHOLDER = "security@example.com";
const POLICY_SITE_PLACEHOLDER = "https://app.example.com";
const WORKER_ENTRY = "worker/index.ts";
const SITE_DIRECTORY = "site";
const WRANGLER_CONFIG = "wrangler.json";
const HEADERS_FILE = "_headers";
const SERVICE_WORKER = "sw.js";
const NOT_IN_RELEASE = "The release build has no";
const STDIN = "-";
const EXIT_OK = 0;
const EXIT_REFUSED = 1;
const OPTIONS = {
  kind: { type: "string" },
  "vendor-contact": { type: "string" },
  "sentry-dsn": { type: "string" },
  "settings-file": { type: "string" },
  dist: { type: "string", default: "dist" },
  out: { type: "string", default: ".install" },
  check: { type: "boolean", default: false },
} as const;
const USAGE =
  "Usage: node scripts/install-overlay.mjs --kind customer|vendor " +
  "--vendor-contact <uri> [--sentry-dsn <dsn>] " +
  "[--settings-file <path>|-] [--dist dist] [--out .install] [--check]";
const WORKERS_DEV_SUFFIX = ".workers.dev";
// <worker>.<account subdomain>.workers.dev
const WORKERS_DEV_LABELS = 4;

/**
 * Narrows the release build's CSP to the install's own hosts.
 *
 * @param headers - The build's `_headers`.
 * @param sources - From `cspSourcesFor`.
 * @param options - `noindex` (staging) adds `X-Robots-Tag: noindex` on the
 *   line after the policy.
 * @returns The headers with `img-src`'s and `connect-src`'s Convex wildcards
 *   replaced by `sources.img` and `sources.connect`, in order, where the first
 *   wildcard stood; nothing else changes.
 * @throws {InstallOverlayError} When there is no policy line, or a directive
 *   lacks one of its wildcards (a policy edited out of step); or `The
 *   Content-Security-Policy would allow "<source>": name only exact https or
 *   wss DNS hosts.` for a given source, or any source in any policy line of
 *   the result, that is not such a host, a keyword, `data:` or `blob:`.
 */
export function pinContentSecurityPolicy(
  headers: string,
  sources: CspSources,
  options: { noindex: boolean },
): string {
  [...sources.connect, ...sources.img].forEach(assertExactHost);
  const match = headers.match(POLICY_LINE);
  if (match?.index === undefined) throw new InstallOverlayError(NO_POLICY);
  const [line, indent, name, policy] = match;
  const robots = options.noindex ? `\n${indent}X-Robots-Tag: noindex` : "";
  const pinned =
    headers.slice(0, match.index) +
    indent +
    name +
    pinPolicy(policy, sources) +
    robots +
    headers.slice(match.index + line.length);
  pinned
    .split("\n")
    .flatMap(policySourcesOf)
    .filter((source) => !isKeywordOrScheme(source))
    .forEach(assertExactHost);
  return pinned;
}

/**
 * The install epoch: what, besides the release, the cached shell must be
 * refreshed for.
 *
 * @param pinnedHeaders - The install's `_headers`, from
 *   {@link pinContentSecurityPolicy}.
 * @param noindex - Whether the install is marked `noindex`.
 * @returns JSON of the policy line and `noindex`.
 * @throws {InstallOverlayError} When the headers have no policy line.
 */
export function installEpochFor(
  pinnedHeaders: string,
  noindex: boolean,
): string {
  const line = pinnedHeaders.match(POLICY_LINE)?.[0];
  if (line === undefined) throw new InstallOverlayError(NO_POLICY);
  return JSON.stringify({ policy: line.trim(), noindex });
}

/**
 * Makes the service worker refetch the app shell when the install epoch
 * changes. The cached shell keeps the CSP it was cached with until its
 * precache revision changes, which a release alone would do; without the
 * epoch, a settings-only deploy (a Convex address, a DSN) would not reach
 * installed apps.
 *
 * @param sw - The build's `sw.js`.
 * @param epoch - From {@link installEpochFor}.
 * @returns `sw.js` with the revision of its `index.html` precache entry set
 *   to the first 32 hex digits of `sha256(<revision> + "|" + epoch)`.
 * @throws {InstallOverlayError} Unless exactly one such entry exists.
 */
export function stampInstallEpoch(sw: string, epoch: string): string {
  const entries = [
    ...sw.matchAll(/\{"revision":"([^"]+)","url":"index\.html"\}/g),
  ];
  const [entry] = entries;
  if (entries.length !== 1 || entry.index === undefined)
    throw new InstallOverlayError(
      "sw.js must precache index.html exactly once to carry the install epoch.",
    );
  const [text, revision] = entry;
  const stamped = createHash("sha256")
    .update(`${revision}|${epoch}`)
    .digest("hex")
    .slice(0, REVISION_LENGTH);
  return (
    sw.slice(0, entry.index) +
    text.replace(revision, stamped) +
    sw.slice(entry.index + text.length)
  );
}

/**
 * Reads and checks an install's settings (`INSTALL_SETTINGS`).
 *
 * @param text - The settings as JSON.
 * @param inputs - The install's kind and the vendor's contact.
 * @returns The validated settings.
 * @throws {InstallOverlayError} First `The vendor's security contact must be
 *   a mailto: address, not "<vendorContact>".`; then `INSTALL_SETTINGS is not
 *   JSON.`, or `INSTALL_SETTINGS is not valid: <issues>` (the deploy sets
 *   `sentryDsn` and `installId`, so either is an unknown key); for a
 *   customer, `A customer install never offers the demo: set demo to "off".`
 *   or `A customer install cannot use environment "staging".`; `The first
 *   security contact must be the vendor's (<vendorContact>).`, compared in
 *   normalised form; `A workers.dev host must be
 *   <workerName>.<subdomain>.workers.dev.`
 */
export function readInstallSettings(
  text: string,
  inputs: DeployInputs,
): InstallSettings {
  const vendorContact = vendorContactOf(inputs.vendorContact);
  const parsed = installSettingsSchema.safeParse(parseJson(text));
  if (!parsed.success)
    throw new InstallOverlayError(
      `INSTALL_SETTINGS is not valid: ${describeIssues(parsed.error)}`,
    );
  const refusal = refusalOf(parsed.data, { ...inputs, vendorContact });
  if (refusal !== undefined) throw new InstallOverlayError(refusal);
  return parsed.data;
}

/**
 * The browser config the install's Worker serves.
 *
 * @param settings - The install's validated settings.
 * @param inputs - The deploy's Sentry DSN, if any.
 * @returns The settings' browser fields, with `sentryDsn` from the deploy and
 *   `installId` set to `workerName`; no key for an unset optional field.
 * @throws {InstallOverlayError} `The install's browser config is not valid:
 *   <issues>`, as for a Sentry DSN that is not https; "The install's app name
 *   cannot hold hidden characters, such as reading-direction marks."
 */
export function installConfigFor(
  settings: InstallSettings,
  inputs: DeployInputs,
): InstallConfig {
  const { schemaVersion, convexUrl, demo, environment, appName } = settings;
  // The browser and the Worker read such a name tolerantly, so the deploy is
  // where it is refused, as a save of the organization's name refuses it.
  if (hasHiddenCharacter(appName))
    throw new InstallOverlayError(HIDDEN_APP_NAME);
  const parsed = installConfigSchema.safeParse({
    schemaVersion,
    demo,
    environment,
    appName,
    installId: settings.workerName,
    ...(convexUrl !== undefined && { convexUrl }),
    ...(inputs.sentryDsn !== undefined && { sentryDsn: inputs.sentryDsn }),
  });
  if (!parsed.success)
    throw new InstallOverlayError(
      `The install's browser config is not valid: ${describeIssues(parsed.error)}`,
    );
  return parsed.data;
}

/**
 * The install's `security.txt` (RFC 9116).
 *
 * @param settings - The install's validated settings.
 * @param now - When the deploy runs.
 * @returns One `Contact` per security contact, in order (the vendor first),
 *   `Expires` 364 days after `now`, `Preferred-Languages: en`, and
 *   `Canonical` and `Policy` on the install's host.
 * @throws {InstallOverlayError} When the install lists no security contacts,
 *   or `security.txt cannot hold "<value>": it has a control character or
 *   line break.`, which would add a line such as a second `Policy`.
 */
export function securityTxtFor(settings: InstallSettings, now: Date): string {
  const site = writable(SECURITY_TXT, siteUrlOf(settings));
  const expires = new Date(now.getTime() + SECURITY_TXT_DAYS * DAY_MS);
  const lines = [
    ...contactsOf(settings).map(
      (contact) => `Contact: ${writable(SECURITY_TXT, contact)}`,
    ),
    `Expires: ${expires.toISOString()}`,
    "Preferred-Languages: en",
    `Canonical: ${site}/${SECURITY_TXT}`,
    `Policy: ${site}/${SECURITY_POLICY}`,
  ];
  return `${lines.join("\n")}\n`;
}

/**
 * The install's security policy, from the release build's template.
 *
 * @param template - The build's `.well-known/security-policy.txt`.
 * @param settings - The install's validated settings.
 * @returns The template with its email placeholder replaced by the first
 *   `mailto:` contact's address, its site placeholder by the install's
 *   address, and its note for installs removed.
 * @throws {InstallOverlayError} When the install lists no security contacts
 *   or no `mailto:` one; `The security policy template has no "<text>" to
 *   replace.`; or, as {@link securityTxtFor}, for a value with a control
 *   character or line break.
 */
export function securityPolicyFor(
  template: string,
  settings: InstallSettings,
): string {
  const email = contactsOf(settings)
    .map((contact) => new URL(contact))
    .find(({ protocol }) => protocol === "mailto:")?.pathname;
  if (email === undefined)
    throw new InstallOverlayError(
      "The security policy needs a mailto: security contact.",
    );
  const replacements = [
    [POLICY_TEMPLATE_NOTE, ""],
    [POLICY_EMAIL_PLACEHOLDER, writable(SECURITY_POLICY, email)],
    [POLICY_SITE_PLACEHOLDER, writable(SECURITY_POLICY, siteUrlOf(settings))],
  ] as const;
  return replacements.reduce((policy, [placeholder, value]) => {
    if (!policy.includes(placeholder))
      throw new InstallOverlayError(
        `The security policy template has no "${placeholder.trim()}" to replace.`,
      );
    return policy.replaceAll(placeholder, () => value);
  }, template);
}

/**
 * The install's wrangler config, written beside its site.
 *
 * @param template - `wrangler.jsonc`, as wrangler reads it.
 * @param settings - The install's validated settings.
 * @param inputs - The deploy's inputs, for the Worker's variables.
 * @param outDir - The directory the config is written to; wrangler resolves
 *   `main` and `assets.directory` against it.
 * @returns The template with the Worker's `name`; `main` pointing at
 *   `worker/index.ts`; the assets in `./site`; `preview_urls: false`; `vars`
 *   from {@link installConfigFor}, plus `CONVEX_SITE_URL` (the Convex site
 *   the Worker reads branding from) when the install has a backend; and,
 *   for a custom domain, its route with `workers_dev: false`, or for a
 *   workers.dev host `workers_dev: true` and no routes.
 * @throws {InstallOverlayError} As {@link installConfigFor}.
 */
export function wranglerConfigFor(
  template: RawWranglerConfig,
  settings: InstallSettings,
  inputs: DeployInputs,
  outDir: string,
): RawWranglerConfig {
  const config: RawWranglerConfig = {
    ...template,
    name: settings.workerName,
    main: path.relative(outDir, WORKER_ENTRY),
    assets: { ...template.assets, directory: `./${SITE_DIRECTORY}` },
    preview_urls: false,
    vars: {
      ...workerVarsFor(installConfigFor(settings, inputs)),
      ...brandingSiteOf(settings),
    },
    workers_dev: isWorkersDev(settings.host),
    routes: [{ pattern: settings.host, custom_domain: true }],
  };
  if (config.workers_dev) delete config.routes;
  return config;
}

/** What `main` reads outside the release build; the launcher supplies it. */
export interface OverlayIo {
  /** `wrangler.jsonc`, through wrangler's own reader. */
  readWranglerTemplate(): RawWranglerConfig;
  readStdin(): Promise<string>;
}

/**
 * The command line (`USAGE` below). Unless `--check`, it replaces
 * `<out>/site` with a copy of `<dist>` whose `_headers`, `sw.js` and security
 * files are the install's own (the security files removed when it lists no
 * contacts), and writes `<out>/wrangler.json`. A refusal writes nothing.
 *
 * @param argv - The arguments after the script name.
 * @param env - `INSTALL_SETTINGS`, read when no `--settings-file` is named.
 * @param io - The wrangler template and stdin (`--settings-file -`).
 * @returns 0 after printing `convex-url=`, `convex-site-url=` and `site-url=`
 *   lines (empty when the install has none); 1 after printing a refusal or
 *   the usage to stderr.
 * @throws What the file system throws while writing.
 */
export async function main(
  argv: readonly string[],
  env: { readonly INSTALL_SETTINGS?: string },
  io: OverlayIo,
): Promise<number> {
  try {
    const options = parseOptions(argv);
    const text = await settingsTextOf(options.settingsFile, env, io);
    const settings = readInstallSettings(text, options.inputs);
    // Refuses a bad Sentry DSN under --check too.
    installConfigFor(settings, options.inputs);
    if (!options.check) writeInstall(options, settings, io);
    console.log(addressLinesOf(settings));
    return EXIT_OK;
  } catch (error) {
    if (!(error instanceof InstallOverlayError)) throw error;
    console.error(error.message);
    return EXIT_REFUSED;
  }
}

interface OverlayOptions {
  inputs: DeployInputs;
  settingsFile?: string;
  dist: string;
  out: string;
  check: boolean;
}

function parseOptions(argv: readonly string[]): OverlayOptions {
  const { values } = parseArgsOrRefuse(argv);
  const { kind, dist, out, check } = values;
  if (kind !== "customer" && kind !== "vendor")
    throw usageError("--kind must be customer or vendor.");
  const vendorContact = values["vendor-contact"];
  if (!vendorContact) throw usageError("--vendor-contact is required.");
  // The deploy passes an unset repository variable as an empty string.
  const sentryDsn = values["sentry-dsn"] || undefined;
  return {
    inputs: { kind, vendorContact, ...(sentryDsn && { sentryDsn }) },
    settingsFile: values["settings-file"],
    dist,
    out,
    check,
  };
}

// parseArgs keeps the last of a repeated option, so a pasted command with a
// second --kind could turn a customer's checks into a vendor's.
function parseArgsOrRefuse(argv: readonly string[]) {
  const parsed = parseStrictly(argv);
  const names = parsed.tokens.flatMap((token) =>
    token.kind === "option" ? [token.name] : [],
  );
  const repeated = names.find((name, index) => names.indexOf(name) !== index);
  if (repeated !== undefined)
    throw usageError(`--${repeated} is given more than once.`);
  return parsed;
}

function parseStrictly(argv: readonly string[]) {
  try {
    const args = [...argv];
    return parseArgs({ args, options: OPTIONS, strict: true, tokens: true });
  } catch (error) {
    // parseArgs refuses an unknown option or a missing value with a TypeError.
    if (error instanceof TypeError) throw usageError(error.message);
    throw error;
  }
}

function usageError(problem: string): InstallOverlayError {
  return new InstallOverlayError(`${problem}\n${USAGE}`);
}

async function settingsTextOf(
  file: string | undefined,
  env: { readonly INSTALL_SETTINGS?: string },
  io: OverlayIo,
): Promise<string> {
  if (file === STDIN) return io.readStdin();
  if (file !== undefined) return readTextFile(file, "No settings file");
  if (env.INSTALL_SETTINGS === undefined)
    throw usageError("Name a --settings-file, or set INSTALL_SETTINGS.");
  return env.INSTALL_SETTINGS;
}

function writeInstall(
  { dist, out, inputs }: OverlayOptions,
  settings: InstallSettings,
  io: OverlayIo,
): void {
  const site = path.join(out, SITE_DIRECTORY);
  // Replacing the site would delete a release inside it, or copy a release
  // into its own subdirectory.
  if (isWithin(dist, site) || isWithin(site, dist))
    throw new InstallOverlayError(
      `--dist (${dist}) and the site it writes (${site}) must not contain ` +
        "each other.",
    );
  const files = siteFilesFor(dist, settings, inputs, new Date());
  const config = wranglerConfigFor(
    io.readWranglerTemplate(),
    settings,
    inputs,
    out,
  );
  rmSync(site, { recursive: true, force: true });
  cpSync(dist, site, { recursive: true });
  for (const [file, text] of files) {
    rmSync(path.join(site, file), { force: true });
    if (text !== undefined) writeFileSync(path.join(site, file), text);
  }
  writeFileSync(
    path.join(out, WRANGLER_CONFIG),
    `${JSON.stringify(config, null, 2)}\n`,
  );
  console.error(`Wrote ${site} and ${path.join(out, WRANGLER_CONFIG)}.`);
}

function isWithin(parent: string, child: string): boolean {
  const relative = path.relative(path.resolve(parent), path.resolve(child));
  const outside =
    relative === ".." ||
    relative.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relative);
  return !outside;
}

// The release build's files an install replaces; `undefined` removes one.
function siteFilesFor(
  dist: string,
  settings: InstallSettings,
  inputs: DeployInputs,
  now: Date,
): Map<string, string | undefined> {
  const release = (file: string) =>
    readTextFile(path.join(dist, file), NOT_IN_RELEASE);
  // The Worker marks its own answers the same way (INSTALL_ENVIRONMENT).
  const noindex = settings.environment === "staging";
  const headers = pinContentSecurityPolicy(
    release(HEADERS_FILE),
    cspSourcesFor(settings, inputs.sentryDsn),
    { noindex },
  );
  const sw = stampInstallEpoch(
    release(SERVICE_WORKER),
    installEpochFor(headers, noindex),
  );
  const listed = settings.securityContacts !== undefined;
  return new Map([
    [HEADERS_FILE, headers],
    [SERVICE_WORKER, sw],
    [SECURITY_TXT, listed ? securityTxtFor(settings, now) : undefined],
    [
      SECURITY_POLICY,
      listed
        ? securityPolicyFor(release(SECURITY_POLICY), settings)
        : undefined,
    ],
  ]);
}

function readTextFile(file: string, missing: string): string {
  try {
    return readFileSync(file, "utf8");
  } catch (error) {
    // A missing file is the operator's mistake; anything else is a fault.
    if (isMissingFile(error))
      throw new InstallOverlayError(`${missing} ${file}.`);
    throw error;
  }
}

function isMissingFile(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

function brandingSiteOf({
  convexUrl,
  convexSiteUrl,
}: InstallSettings): Pick<WorkerVars, "CONVEX_SITE_URL"> {
  if (convexUrl === undefined) return {};
  return { CONVEX_SITE_URL: convexSiteUrlOf({ convexUrl, convexSiteUrl }) };
}

function addressLinesOf(settings: InstallSettings): string {
  const { convexUrl, convexSiteUrl } = settings;
  const site =
    convexUrl === undefined
      ? ""
      : convexSiteUrlOf({ convexUrl, convexSiteUrl });
  return [
    `convex-url=${convexUrl ?? ""}`,
    `convex-site-url=${site}`,
    `site-url=${siteUrlOf(settings)}`,
  ].join("\n");
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (error) {
    // JSON.parse throws only SyntaxError, and its text can quote the input.
    if (error instanceof SyntaxError)
      throw new InstallOverlayError("INSTALL_SETTINGS is not JSON.");
    throw error;
  }
}

// The policy's email is the first mailto: contact, and the vendor's comes
// first, so only a mailto: vendor contact keeps the vendor's address there. A
// list of that contact alone passes the settings rule only if it is one; it
// comes back normalised, as the settings' own contacts do.
function vendorContactOf(contact: string): string {
  const parsed = installSettingsSchema.shape.securityContacts.safeParse([
    contact,
  ]);
  const [normalised] = parsed.data ?? [];
  if (normalised === undefined)
    throw new InstallOverlayError(
      "The vendor's security contact must be a mailto: address, not " +
        `${JSON.stringify(contact)}.`,
    );
  return normalised;
}

function refusalOf(
  settings: InstallSettings,
  { kind, vendorContact }: DeployInputs,
): string | undefined {
  // A customer could log a real flight in the demo, where it never reaches
  // the records.
  if (kind === "customer" && settings.demo !== "off")
    return 'A customer install never offers the demo: set demo to "off".';
  if (kind === "customer" && settings.environment === "staging")
    return 'A customer install cannot use environment "staging".';
  // Only the vendor can fix the software, so its contact comes first.
  const [first] = settings.securityContacts ?? [];
  if (first !== undefined && first !== vendorContact)
    return `The first security contact must be the vendor's (${vendorContact}).`;
  if (isWorkersDev(settings.host) && !isWorkersDevOf(settings))
    return `A workers.dev host must be ${settings.workerName}.<subdomain>${WORKERS_DEV_SUFFIX}.`;
  return undefined;
}

function contactsOf(settings: InstallSettings): string[] {
  if (settings.securityContacts === undefined)
    throw new InstallOverlayError(
      "An install without security contacts publishes no security.txt.",
    );
  return settings.securityContacts;
}

// The settings schema refuses such values already; this keeps each file
// writer safe for settings that never went through it.
function writable(file: string, value: string): string {
  if (!isPrintableText(value))
    throw new InstallOverlayError(
      `${path.basename(file)} cannot hold ${JSON.stringify(value)}: it has ` +
        "a control character or line break.",
    );
  return value;
}

function siteUrlOf(settings: InstallSettings): string {
  return `https://${settings.host}`;
}

function isWorkersDev(host: string): boolean {
  return host.endsWith(WORKERS_DEV_SUFFIX);
}

// Cloudflare serves a Worker at <name>.<subdomain>.workers.dev, so another
// name there is another Worker's address.
function isWorkersDevOf({ host, workerName }: InstallSettings): boolean {
  const labels = host.split(".");
  return labels.length === WORKERS_DEV_LABELS && labels[0] === workerName;
}

// Every wildcard must be in the directive the browser applies (the first of
// its name), so a policy edited out of step stops the deploy.
function pinPolicy(policy: string, sources: CspSources): string {
  const directives = policy.split(";");
  for (const { name, wildcards } of PINNED_DIRECTIVES) {
    const tokens = directives.map(tokensOf).find(([first]) => first === name);
    const missing = wildcards.find((wildcard) => !tokens?.includes(wildcard));
    if (missing !== undefined)
      throw new InstallOverlayError(
        `The Content-Security-Policy's ${name} has no ${missing} to pin.`,
      );
  }
  return directives
    .map((directive) => pinDirective(directive, sources))
    .join(";");
}

function pinDirective(directive: string, sources: CspSources): string {
  const tokens = tokensOf(directive);
  const rule = PINNED_DIRECTIVES.find(({ name }) => name === tokens[0]);
  const wildcards: readonly string[] = rule?.wildcards ?? [];
  const at = tokens.findIndex((token) => wildcards.includes(token));
  if (rule === undefined || at === -1) return directive;
  const pinned = tokens.filter((token) => !wildcards.includes(token));
  pinned.splice(at, 0, ...sources[rule.sources]);
  return directive.replace(directive.trim(), () => pinned.join(" "));
}

function tokensOf(directive: string): string[] {
  return directive.trim().split(/\s+/);
}

// The sources of every directive on a policy line; none for any other line.
function policySourcesOf(line: string): string[] {
  const policy = POLICY_LINE.exec(line)?.[3] ?? "";
  return policy.split(";").flatMap((directive) => tokensOf(directive).slice(1));
}

function isKeywordOrScheme(source: string): boolean {
  return KEYWORD_SOURCE.test(source) || SCHEME_SOURCES.has(source);
}

// URL keeps `*`, `;`, `,` and `'` in a hostname, so a settings host could
// otherwise widen the pinned policy to every host, or split it.
function assertExactHost(source: string): void {
  const host = HOST_SOURCE.exec(source)?.[1];
  if (host === undefined || !isDnsHostname(host))
    throw new InstallOverlayError(
      `The Content-Security-Policy would allow ${JSON.stringify(source)}: ` +
        "name only exact https or wss DNS hosts.",
    );
}
