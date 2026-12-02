/**
 * Responsibility: The setup-code command line: makes a code in this terminal,
 *   or checks the customer's fingerprint and opens setup with it.
 * Layer: Script. Operator tooling; never imported by the app or by Convex.
 * Dependencies: src/domain/setupCode.ts, src/domain/rejection.ts, zod,
 *   node:child_process.
 *
 * On a customer's install the deploy step runs only the fingerprint modes,
 * which take a fingerprint from SETUP_CODE_FINGERPRINT, never a code, and
 * never print one, so whoever deploys never sees the customer's code. Only
 * the modes that make a code here print it, for the person at this terminal.
 */
import { spawnSync } from "node:child_process";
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
 * Runs `npx --no-install convex <args>` on the deployment the CLI selects:
 * CONVEX_DEPLOY_KEY's, else the development deployment in .env.local.
 */
export type ConvexCli = (args: readonly string[]) => ConvexCliResult;

/** Everything the command reads from or writes to; tests pass fakes. */
export interface SetupCodeDeps {
  readonly convex: ConvexCli;
  readonly env: Readonly<Record<string, string | undefined>>;
  /** Fills the 16 bytes a code is made from; crypto.getRandomValues if absent. */
  readonly random?: (bytes: Uint8Array<ArrayBuffer>) => Uint8Array;
  /** Standard output: what a workflow step may capture. */
  readonly print: (line: string) => void;
  /** Standard error: refusals and failures. */
  readonly printError: (line: string) => void;
}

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
const DEPLOY_KEY_VARIABLE = "CONVEX_DEPLOY_KEY";
const OPEN_FUNCTION = "setupCode:open";

// Never repeats the arguments: a person may have pasted a code as one.
const USAGE = [
  `Usage: npm run setup:code [-- ${OPEN_FLAG} | ${CHECK_FLAG} | ${OPEN_FINGERPRINT_FLAG}]`,
  "  (none)              make a setup code; print it and its fingerprint",
  `  ${OPEN_FLAG}              also open setup with it on the development deployment`,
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
 * Makes a code in this process and opens setup with its fingerprint on the
 * development deployment, for a person or a local test about to claim it.
 *
 * @param deps - The CLI, the environment and the random source.
 * @returns The code, its fingerprint and when setup closes.
 * @throws Error naming the refusal when CONVEX_DEPLOY_KEY is set, so no code
 *   made here can open a deployment a deploy key reaches, or when the
 *   deployment refuses or gives no expiry.
 */
export async function openSetupWithNewCode(
  deps: Pick<SetupCodeDeps, "convex" | "env" | "random"> = TERMINAL,
): Promise<OpenedSetup> {
  if (deps.env[DEPLOY_KEY_VARIABLE])
    throw new CommandFailure(
      `${OPEN_FLAG} makes the code in this terminal, so it runs only on the development deployment .env.local selects. Unset ${DEPLOY_KEY_VARIABLE}. To open setup on an install, use the customer's fingerprint with ${OPEN_FINGERPRINT_FLAG}.`,
    );
  const { code, fingerprint } = await makeCode(deps.random);
  const expiresAt = openSetup(deps.convex, fingerprint);
  return { code, fingerprint, expiresAt };
}

async function runMode(argv: readonly string[], deps: SetupCodeDeps) {
  const [mode, ...rest] = argv;
  if (rest.length > 0) throw new CommandFailure(USAGE);
  switch (mode) {
    case undefined:
      return printCode(await makeCode(deps.random), deps);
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

async function makeCode(random: SetupCodeDeps["random"]) {
  const code = generateSetupCode(random);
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
  // A code that reached the deploy step is no longer only the customer's.
  if (normalizeSetupCode(text) !== null)
    throw new CommandFailure(
      `${FINGERPRINT_VARIABLE} holds a setup code, not its fingerprint. Do not use it: ask the customer to make a new code and send only its fingerprint.`,
    );
  try {
    return fingerprintOf(parseFingerprint(text));
  } catch (error) {
    // The Rejection's message never repeats the value.
    if (error instanceof Rejection) throw new CommandFailure(error.message);
    throw error;
  }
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
      "The deployment did not say when setup closes, so setup may be open. Run this again to open it with the same fingerprint.",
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

const TERMINAL: SetupCodeDeps = {
  convex: runConvex,
  env: process.env,
  print: (line) => process.stdout.write(`${line}\n`),
  printError: (line) => process.stderr.write(`${line}\n`),
};
