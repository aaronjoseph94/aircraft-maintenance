/**
 * Responsibility: The setup-code command line: makes a code in this terminal,
 *   or checks the customer's fingerprint and opens setup with it.
 * Layer: Script. Operator tooling; never imported by the app or by Convex.
 * Dependencies: src/domain/setupCode.ts, src/domain/rejection.ts, zod,
 *   node:child_process, node:fs, node:util.
 *
 * On a customer's install the deploy step runs only the fingerprint modes,
 * which take a fingerprint from SETUP_CODE_FINGERPRINT, never a code, and
 * never print one, so whoever deploys never sees the customer's code. Only
 * the modes that make a code here print it, for the person at this terminal,
 * and `--open` refuses any deployment but a local or development one. That
 * guards against a mistake, not a key holder, who can open setup directly.
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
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
  /** The variables in one of the files the Convex CLI loads; {} if absent. */
  readonly readEnvFile: (
    name: EnvFileName,
  ) => Readonly<Record<string, string | undefined>>;
  /** Standard output: what a workflow step may capture. */
  readonly print: (line: string) => void;
  /** Standard error: refusals and failures. */
  readonly printError: (line: string) => void;
}

/** The files the Convex CLI reads its deployment from, in its order. */
export type EnvFileName = ".env.local" | ".env";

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
const ENV_FILES: readonly EnvFileName[] = [".env.local", ".env"];
// Each one sends the Convex CLI (1.49) somewhere other than CONVEX_DEPLOYMENT.
const REMOTE_CLI_VARIABLES = [
  "CONVEX_DEPLOY_KEY",
  "CONVEX_DEPLOYMENT_TOKEN",
  "CONVEX_SELF_HOSTED_URL",
  "CONVEX_SELF_HOSTED_ADMIN_KEY",
  "CONVEX_OVERRIDE_ACCESS_TOKEN",
];
// `convex dev --local` writes local: or anonymous:; a cloud project's own
// development deployment is dev:. A production one is prod:.
const DEVELOPMENT_DEPLOYMENT = /^(local|anonymous|dev):/;
const OPEN_FUNCTION = "setupCode:open";

// Never repeats the arguments: a person may have pasted a code as one.
const USAGE = [
  `Usage: npm run setup:code [-- ${OPEN_FLAG} | ${CHECK_FLAG} | ${OPEN_FINGERPRINT_FLAG}]`,
  "  (none)              make a setup code; print it and its fingerprint",
  `  ${OPEN_FLAG}              also open setup with it on a local or development deployment`,
  `  ${CHECK_FLAG}             check the fingerprint in ${FINGERPRINT_VARIABLE}`,
  `  ${OPEN_FINGERPRINT_FLAG}  open setup with the fingerprint in ${FINGERPRINT_VARIABLE}`,
].join("\n");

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
 * @throws Error before making a code: "A setup code is never made in a
 *   workflow run…" under GITHUB_ACTIONS; "--open makes the code in this
 *   terminal, so it runs only on a local or development deployment: <why>…"
 *   when a key or self-hosted variable is set in the environment, .env.local
 *   or .env (named, never printed), or CONVEX_DEPLOYMENT is not local:,
 *   anonymous: or dev:. After it: the deployment's refusal, or a missing
 *   expiry.
 */
export async function openSetupWithNewCode(
  deps: Pick<
    SetupCodeDeps,
    "convex" | "env" | "random" | "readEnvFile"
  > = TERMINAL,
): Promise<OpenedSetup> {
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
  const sources = [
    { where: "the environment", values: deps.env },
    ...ENV_FILES.map((name) => ({
      where: name,
      values: deps.readEnvFile(name),
    })),
  ];
  for (const { where, values } of sources) {
    const remote = REMOTE_CLI_VARIABLES.find((name) => values[name]);
    if (remote) refuseOpen(`${remote} is set in ${where}`);
  }
  // The environment wins over the files, as it does for the CLI.
  const deployment =
    sources.map(({ values }) => values[DEPLOYMENT_VARIABLE]).find(Boolean) ??
    "";
  if (!DEVELOPMENT_DEPLOYMENT.test(deployment))
    refuseOpen(`${DEPLOYMENT_VARIABLE} is ${deployment || "not set"}`);
}

function refuseOpen(reason: string): never {
  throw new CommandFailure(
    `${OPEN_FLAG} makes the code in this terminal, so it runs only on a local or development deployment: ${reason}. To open setup on an install, use the customer's fingerprint with ${OPEN_FINGERPRINT_FLAG}.`,
  );
}

async function makeCode(deps: Pick<SetupCodeDeps, "env" | "random">) {
  // A run's log is readable by everyone with access to the repository.
  if (deps.env.GITHUB_ACTIONS)
    throw new CommandFailure(
      "A setup code is never made in a workflow run. Ask the customer for the fingerprint from their setup-code page.",
    );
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
        `${FINGERPRINT_VARIABLE} holds a setup code, not its fingerprint. Do not use it: ask the customer to make a new code and send only its fingerprint.`,
      );
    // The Rejection's message never repeats the value.
    throw new CommandFailure(error.message);
  }
}

// Five groups of five code characters, apart or run together, anywhere in a
// paste: with a label, in quotes, or beside the fingerprint. A fingerprint's
// own digests are removed first. A line-wrapped fingerprint may now and then
// read as a code; asking for a new code is the safe error.
function holdsCode(text: string): boolean {
  const rest = text.replace(/sc1\.[\w-]{43}\.[\w-]{43}/g, " ");
  const candidates = rest.matchAll(
    /(?<![0-9A-Za-z])[0-9A-Za-z]{5}(?:[\s\p{Pd}]*[0-9A-Za-z]{5}){4}(?![0-9A-Za-z])/gu,
  );
  return [...candidates].some(([found]) => normalizeSetupCode(found) !== null);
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
function readEnvFileHere(
  name: EnvFileName,
): Readonly<Record<string, string | undefined>> {
  try {
    return parseEnv(readFileSync(name, "utf8"));
  } catch (error) {
    // A file that is not there sets nothing, for the CLI too.
    if (isMissingFile(error)) return {};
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
