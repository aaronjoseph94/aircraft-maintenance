/**
 * Responsibility: The setup-code command line: makes a code in this terminal,
 *   or checks the customer's fingerprint and opens setup with it.
 * Layer: Script. Operator tooling; never imported by the app or by Convex.
 * Dependencies: src/domain/setupCode.ts, src/domain/rejection.ts, zod,
 *   node:child_process, node:fs.
 *
 * On a customer's install the deploy step runs only the fingerprint modes,
 * which take a fingerprint from SETUP_CODE_FINGERPRINT, never a code, and
 * never print one, so whoever deploys never sees the customer's code. Only
 * the modes that make a code here print it, for the person at this terminal,
 * and `--open` refuses any deployment but a local or development one. That
 * guards against a mistake, not a key holder, who can open setup directly:
 * the `dev:` prefix is the user's own claim, which the CLI never checks.
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { z } from "zod";
import { Rejection } from "../src/domain/rejection";
import {
  fingerprintOf,
  generateSetupCode,
  normalizeSetupCode,
  parseFingerprint,
  setupCodeHashes,
} from "../src/domain/setupCode";

/** One finished Convex CLI call; `status` is null when it could not start. */
export interface ConvexCliResult {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

/**
 * Runs `npx --no-install convex <args>` on the deployment the CLI selects
 * from the environment, .env.local and .env.
 */
export type ConvexCli = (args: readonly string[]) => ConvexCliResult;

/** Everything the command reads from or writes to; tests pass fakes. */
export interface SetupCodeDeps {
  readonly convex: ConvexCli;
  readonly env: Readonly<Record<string, string | undefined>>;
  /** Fills the 16 bytes a code is made from; crypto.getRandomValues if absent. */
  readonly random?: (bytes: Uint8Array<ArrayBuffer>) => Uint8Array;
  /** The text of one of the files the Convex CLI loads; undefined if absent. */
  readonly readEnvFile: (name: EnvFileName) => string | undefined;
  /** Standard output: what a workflow step may capture. */
  readonly print: (line: string) => void;
  /** Standard error: refusals and failures. */
  readonly printError: (line: string) => void;
}

/**
 * The files the Convex CLI reads its deployment from: .env.local, then .env,
 * or their encrypted `.vault` forms when DOTENV_KEY is set.
 */
export type EnvFileName =
  ".env.local" | ".env" | ".env.local.vault" | ".env.vault";

/** A code made here, and the setup its fingerprint opened. */
export interface OpenedSetup {
  /** The code in five groups of five. */
  readonly code: string;
  readonly fingerprint: string;
  /** When setup closes unless claimed, in milliseconds since the epoch. */
  readonly expiresAt: number;
}

const EXIT_OK = 0;
const EXIT_FAILURE = 1;

const OPEN_FLAG = "--open";
const CHECK_FLAG = "--check";
const OPEN_FINGERPRINT_FLAG = "--open-fingerprint";
const FINGERPRINT_VARIABLE = "SETUP_CODE_FINGERPRINT";
const DEPLOYMENT_VARIABLE = "CONVEX_DEPLOYMENT";
const ENV_FILES = [".env.local", ".env"] as const;
const VAULT_FILES = [".env.local.vault", ".env.vault"] as const;
// Each one sends the Convex CLI (1.49) somewhere other than CONVEX_DEPLOYMENT;
// DOTENV_KEY makes its dotenv read the vault files instead.
const REMOTE_CLI_VARIABLES = [
  "CONVEX_DEPLOY_KEY",
  "CONVEX_DEPLOYMENT_TOKEN",
  "CONVEX_SELF_HOSTED_URL",
  "CONVEX_SELF_HOSTED_ADMIN_KEY",
  "CONVEX_OVERRIDE_ACCESS_TOKEN",
  "CONVEX_PROVISION_HOST",
  "DOTENV_KEY",
];
// What `convex dev --local` writes, or a cloud project's own development
// deployment. A `local:` name reads only local state, whatever it is; the CLI
// treats only `anonymous-` names as anonymous, and any other anonymous: or
// dev: name as a cloud deployment. One colon only: the CLI keeps the name
// after the last one, so `dev:prod:x` reaches x.
const DEVELOPMENT_DEPLOYMENT =
  /^(?:local:[\w-]+|anonymous:anonymous-[\w-]+|dev:[\w-]+)$/;
// A CI run's log is readable by everyone with access to the repository or the
// CI service. Most services set CI; Jenkins, Azure Pipelines, AWS CodeBuild
// and TeamCity set only their own markers. Jenkins's BUILD_ID is too common a
// name to count alone.
const CI_MARKERS: readonly (readonly string[])[] = [
  ["CI"],
  ["GITHUB_ACTIONS"],
  ["TF_BUILD"],
  ["CODEBUILD_BUILD_ID"],
  ["JENKINS_URL"],
  ["BUILD_ID", "JENKINS_HOME"],
  ["TEAMCITY_VERSION"],
];
const OPEN_FUNCTION = "setupCode:open";

// Never repeats the arguments: a person may have pasted a code as one.
const USAGE = [
  `Usage: npm run setup:code [-- ${OPEN_FLAG} | ${CHECK_FLAG} | ${OPEN_FINGERPRINT_FLAG}]`,
  "  (none)              make a setup code; print it and its fingerprint",
  `  ${OPEN_FLAG}              also open setup with it on a local or development deployment`,
  `  ${CHECK_FLAG}             check the fingerprint in ${FINGERPRINT_VARIABLE}`,
  `  ${OPEN_FINGERPRINT_FLAG}  open setup with the fingerprint in ${FINGERPRINT_VARIABLE}`,
].join("\n");

// Crockford base32 as normalizeSetupCode reads it: any letter or digit but U.
const CODE_GROUP = "[0-9A-TV-Za-tv-z]{5}";
// What people and their tools put between groups: spaces, invisible marks,
// any punctuation or symbol (dashes, email quoting, commas, bullets, brackets,
// quotes, emoji).
const GROUP_SEPARATOR = String.raw`[\s\p{P}\p{S}\p{Cf}]*`;
// Three groups are the selector (src/domain/setupCode.ts), and with four the
// fingerprint gives up the fifth offline at once.
const LEAKED_GROUPS = 3;
const CODE_GROUPS = new RegExp(
  `(?<![0-9A-Za-z])${CODE_GROUP}(?:${GROUP_SEPARATOR}${CODE_GROUP}){${LEAKED_GROUPS - 1},}(?![0-9A-Za-z])`,
  "u",
);

// What `convex run setupCode:open` prints when its output is not a terminal.
const openAnswerSchema = z.object({ expiresAt: z.number().int().positive() });

/** A refusal or failure the command reports in place of its output. */
class CommandFailure extends Error {}

/**
 * Runs `npm run setup:code`. With no flag it makes a code and prints it with
 * its fingerprint; `--open` also opens setup with it on the development
 * deployment; `--check` validates SETUP_CODE_FINGERPRINT without contacting
 * the deployment; `--open-fingerprint` opens setup with it for 7 days, which
 * replaces any pending code (audited as the deploy).
 *
 * @param argv - At most one of the flags above; anything else is refused.
 * @param deps - Where it reads and writes; the real terminal and CLI if omitted.
 * @returns 0 on success, else 1 after printing why to standard error. The
 *   fingerprint modes print only `expires-at=<ISO time>` (for a workflow's
 *   step output) or the check's confirmation, and never a code.
 */
export async function main(
  argv: readonly string[],
  deps: SetupCodeDeps = TERMINAL,
): Promise<number> {
  try {
    await runMode(argv, deps);
    return EXIT_OK;
  } catch (error) {
    if (!(error instanceof CommandFailure)) throw error;
    deps.printError(error.message);
    return EXIT_FAILURE;
  }
}

/**
 * Makes a code in this process and opens setup with its fingerprint on a
 * local or development deployment, for a person or a local test about to
 * claim it.
 *
 * @param deps - The CLI, the environment, its files and the random source.
 * @returns The code, its fingerprint and when setup closes.
 * @throws Error before making a code: "A setup code is never made in a CI
 *   or workflow run…" when a CI marker is set; "--open makes the code in this
 *   terminal, so it runs only on a local or development deployment: <why>…"
 *   when a remote-selecting or DOTENV_KEY variable is set in the environment
 *   or named in .env.local or .env, in any case, a `.vault` file exists, or
 *   CONVEX_DEPLOYMENT is in another case or, as the CLI's dotenv reads it,
 *   not `local:<name>`, `anonymous:anonymous-<name>` or `dev:<name>`. No
 *   value is ever printed. After it: the deployment's refusal, or a missing
 *   expiry.
 */
export async function openSetupWithNewCode(
  deps: Pick<
    SetupCodeDeps,
    "convex" | "env" | "random" | "readEnvFile"
  > = TERMINAL,
): Promise<OpenedSetup> {
  // First, so no refusal below can print a value into a CI log.
  assertNotInCi(deps.env);
  assertDevelopmentDeployment(deps);
  const { code, fingerprint } = await makeCode(deps);
  const expiresAt = openSetup(deps.convex, fingerprint);
  return { code, fingerprint, expiresAt };
}

async function runMode(argv: readonly string[], deps: SetupCodeDeps) {
  const [mode, ...rest] = argv;
  if (rest.length > 0) throw new CommandFailure(USAGE);
  switch (mode) {
    case undefined:
      assertNotInCi(deps.env);
      return printCode(await makeCode(deps), deps);
    case OPEN_FLAG:
      return printOpened(deps);
    case CHECK_FLAG:
      readFingerprint(deps.env);
      return deps.print(
        "The setup-code fingerprint is well formed. Nothing was sent to the deployment.",
      );
    case OPEN_FINGERPRINT_FLAG:
      return printOpenedFromFingerprint(deps);
    default:
      throw new CommandFailure(USAGE);
  }
}

async function printOpened(deps: SetupCodeDeps) {
  const opened = await openSetupWithNewCode(deps);
  printCode(opened, deps);
  deps.print(
    `Setup is open until ${new Date(opened.expiresAt).toISOString()}.`,
  );
}

// Only `expires-at=`: a workflow step appends this output to its outputs.
function printOpenedFromFingerprint(deps: SetupCodeDeps) {
  const expiresAt = openSetup(deps.convex, readFingerprint(deps.env));
  deps.print(`expires-at=${new Date(expiresAt).toISOString()}`);
}

function printCode(
  made: { code: string; fingerprint: string },
  deps: SetupCodeDeps,
) {
  deps.print(`Setup code:  ${made.code}`);
  deps.print(`Fingerprint: ${made.fingerprint}`);
}

function assertDevelopmentDeployment(
  deps: Pick<SetupCodeDeps, "env" | "readEnvFile">,
) {
  const remote = REMOTE_CLI_VARIABLES.find((name) => isSet(deps.env, name));
  if (remote) refuseOpen(`${remote} is set in the environment`);
  for (const vault of VAULT_FILES)
    if (deps.readEnvFile(vault) !== undefined) refuseOpen(`${vault} exists`);
  assertOneCase(deps.env, "set in the environment");
  const files = ENV_FILES.map((name) => readLikeConvexCli(name, deps));
  // dotenv never replaces a value already set, so the first one set wins.
  const deployment = [deps.env, ...files]
    .map((values) => values[DEPLOYMENT_VARIABLE])
    .find((value) => value !== undefined);
  if (!deployment) refuseOpen(`${DEPLOYMENT_VARIABLE} is not set`);
  // The value is never repeated: it may be a deploy key put there by mistake.
  if (!DEVELOPMENT_DEPLOYMENT.test(deployment))
    refuseOpen(
      `${DEPLOYMENT_VARIABLE} is set, but not to local:<name>, anonymous:anonymous-<name> or dev:<name>`,
    );
}

// Refuses a file that names a remote variable anywhere, even where no parser
// would read it, so a parser that differs from the CLI's cannot hide one.
function readLikeConvexCli(
  name: EnvFileName,
  deps: Pick<SetupCodeDeps, "readEnvFile">,
): Readonly<Record<string, string>> {
  const text = deps.readEnvFile(name) ?? "";
  const remote = REMOTE_CLI_VARIABLES.find((variable) =>
    namesVariable(text, variable),
  );
  if (remote) refuseOpen(`${remote} is named in ${name}`);
  const values = parseLikeDotenv16(text);
  assertOneCase(values, `named in ${name}`);
  if (
    namesVariable(text, DEPLOYMENT_VARIABLE) &&
    !(DEPLOYMENT_VARIABLE in values)
  )
    refuseOpen(
      `${DEPLOYMENT_VARIABLE} is named in ${name}, but not on a line this check reads`,
    );
  return values;
}

// Windows reads environment names in any case (Node's process.env), and the
// CLI's dotenv writes each file's values into it, so on Windows
// `convex_deployment` reaches the CLI as CONVEX_DEPLOYMENT. Every name check
// here ignores case for that reason.
function assertOneCase(
  values: Readonly<Record<string, string | undefined>>,
  where: string,
) {
  const other = Object.keys(values).some(
    (key) =>
      key !== DEPLOYMENT_VARIABLE &&
      key.toUpperCase() === DEPLOYMENT_VARIABLE &&
      values[key] !== undefined,
  );
  if (other) refuseOpen(`${DEPLOYMENT_VARIABLE} is ${where} in another case`);
}

function isSet(
  values: Readonly<Record<string, string | undefined>>,
  variable: string,
): boolean {
  return Object.entries(values).some(
    ([key, value]) => key.toUpperCase() === variable && Boolean(value),
  );
}

function namesVariable(text: string, variable: string): boolean {
  return new RegExp(`(?<![\\w.-])${variable}(?![\\w.-])`, "i").test(text);
}

// dotenv 16.6.1's parse, as the Convex CLI 1.49 bundles it. Its `\s` takes a
// BOM, NBSP or VT before a name, and it reads `KEY: value` and bare-CR line
// ends; node:util parseEnv drops all of those lines.
function parseLikeDotenv16(text: string): Readonly<Record<string, string>> {
  const line =
    /(?:^|^)\s*(?:export\s+)?([\w.-]+)(?:\s*=\s*?|:\s+?)(\s*'(?:\\'|[^'])*'|\s*"(?:\\"|[^"])*"|\s*`(?:\\`|[^`])*`|[^#\r\n]+)?\s*(?:#.*)?(?:$|$)/gm;
  const values = new Map<string, string>();
  for (const [, name, raw = ""] of text
    .replace(/\r\n?/g, "\n")
    .matchAll(line)) {
    const value = raw.trim();
    const unquoted = value.replace(/^(['"`])([\s\S]*)\1$/gm, "$2");
    values.set(
      name,
      value.startsWith('"')
        ? unquoted.replace(/\\n/g, "\n").replace(/\\r/g, "\r")
        : unquoted,
    );
  }
  return Object.fromEntries(values);
}

function refuseOpen(reason: string): never {
  throw new CommandFailure(
    `${OPEN_FLAG} makes the code in this terminal, so it runs only on a local or development deployment: ${reason}. To open setup on an install, use the customer's fingerprint with ${OPEN_FINGERPRINT_FLAG}.`,
  );
}

function assertNotInCi(env: SetupCodeDeps["env"]) {
  const marker = CI_MARKERS.find((names) =>
    names.every((name) => isSet(env, name)),
  );
  if (marker)
    throw new CommandFailure(
      `A setup code is never made in a CI or workflow run, whose log others can read: ${marker.join(" and ")} found in the environment. Ask the customer for the fingerprint from their setup-code page.`,
    );
}

async function makeCode(deps: Pick<SetupCodeDeps, "random">) {
  const code = generateSetupCode(deps.random);
  const normalized = normalizeSetupCode(code);
  if (normalized === null)
    throw new Error("A generated setup code did not read back as a code.");
  return {
    code,
    fingerprint: fingerprintOf(await setupCodeHashes(normalized)),
  };
}

function readFingerprint(env: SetupCodeDeps["env"]): string {
  const text = env[FINGERPRINT_VARIABLE] ?? "";
  if (!text.trim())
    throw new CommandFailure(
      `${FINGERPRINT_VARIABLE} is not set. Set it to the fingerprint from the customer's setup-code page.`,
    );
  try {
    return fingerprintOf(parseFingerprint(text));
  } catch (error) {
    if (!(error instanceof Rejection)) throw error;
    // A code that reached the deploy step is no longer only the customer's.
    if (holdsCode(text))
      throw new CommandFailure(
        `${FINGERPRINT_VARIABLE} holds a setup code, or part of one, not its fingerprint. Do not use it: ask the customer to make a new code and send only its fingerprint.`,
      );
    // The Rejection's message never repeats the value.
    throw new CommandFailure(error.message);
  }
}

// Three or more groups of five code characters, apart or run together,
// anywhere in a paste: with a label, quoted in an email, or beside the
// fingerprint. Every fingerprint's digest pair is removed first, even one
// wrapped, quoted or holding invisible marks, so its digests are not read as
// groups; what is left of a damaged scheme is too short to. Five-letter words
// can read as groups; asking for a new code is the safe error.
function holdsCode(text: string): boolean {
  const rest = text
    .normalize("NFKC")
    .replace(
      /(?:[\s\p{Cf}>]*[\w-]){43}[\s\p{Cf}>]*\.(?:[\s\p{Cf}>]*[\w-]){43}/gu,
      " ",
    );
  return CODE_GROUPS.test(rest);
}

// The fingerprint goes in an argument: it is not secret, and no code ever does.
function openSetup(convex: ConvexCli, fingerprint: string): number {
  const result = convex([
    "run",
    OPEN_FUNCTION,
    JSON.stringify({ fingerprint }),
  ]);
  if (result.status !== 0)
    throw new CommandFailure(result.stderr.trim() || "Opening setup failed.");
  const answer = openAnswerSchema.safeParse(parseJson(result.stdout));
  if (!answer.success)
    throw new CommandFailure(
      "The deployment did not say when setup closes, so setup may be open. Run this again to open it afresh.",
    );
  return answer.data.expiresAt;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (error) {
    // Unreadable output is refused by the schema like any other wrong shape.
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
}

function runConvex(args: readonly string[]): ConvexCliResult {
  const result = spawnSync("npx", ["--no-install", "convex", ...args], {
    encoding: "utf8",
  });
  return {
    status: result.status,
    stdout: result.stdout ?? "",
    stderr: result.stderr || (result.error?.message ?? ""),
  };
}

// The CLI reads these files from the directory it runs in, as this does.
function readEnvFileHere(name: EnvFileName): string | undefined {
  try {
    return readFileSync(name, "utf8");
  } catch (error) {
    // A file that is not there sets nothing, for the CLI too.
    if (isMissingFile(error)) return undefined;
    throw error;
  }
}

function isMissingFile(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

const TERMINAL: SetupCodeDeps = {
  convex: runConvex,
  env: process.env,
  readEnvFile: readEnvFileHere,
  print: (line) => process.stdout.write(`${line}\n`),
  printError: (line) => process.stderr.write(`${line}\n`),
};
