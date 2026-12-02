/**
 * Responsibility: Pins the setup-code command line's promises: a code made
 *   here is printed only by the modes that make it, and the fingerprint modes
 *   take a well-formed fingerprint, never a code, and never print one.
 * Layer: Test. A recording fake stands in for the Convex CLI.
 * Dependencies: vitest, scripts/setupCode.ts, src/domain/setupCode.ts.
 *
 * @vitest-environment node
 */
import { describe, expect, it } from "vitest";
import {
  main,
  openSetupWithNewCode,
  type ConvexCliResult,
  type SetupCodeDeps,
} from "./setupCode";
import {
  FINGERPRINT_INVALID,
  fingerprintOf,
  normalizeSetupCode,
  SETUP_HAS_ACCOUNTS,
  setupCodeHashes,
} from "../src/domain/setupCode";

// The code the domain makes from the bytes 0 to 15 (src/domain/setupCode.ts).
const ASCENDING_BYTES = Uint8Array.from({ length: 16 }, (_, i) => i);
const CODE = "000G4-0R40M-30E20-9185G-R38E1";
const EXPIRES_AT = Date.UTC(2026, 11, 9, 12);
const OPENED: ConvexCliResult = {
  status: 0,
  stdout: `${JSON.stringify({ expiresAt: EXPIRES_AT }, null, 2)}\n`,
  stderr: "",
};
const FINGERPRINT_MODES = ["--check", "--open-fingerprint"] as const;

async function fingerprintOfCode(code: string): Promise<string> {
  const normalized = normalizeSetupCode(code);
  if (normalized === null) throw new Error(`Not a setup code: ${code}`);
  return fingerprintOf(await setupCodeHashes(normalized));
}

function harness(
  env: Readonly<Record<string, string | undefined>> = {},
  answer: ConvexCliResult = OPENED,
) {
  const calls: (readonly string[])[] = [];
  const output: string[] = [];
  const errors: string[] = [];
  const deps: SetupCodeDeps = {
    env,
    convex: (args) => {
      calls.push(args);
      return answer;
    },
    random: (bytes) => {
      bytes.set(ASCENDING_BYTES);
      return bytes;
    },
    print: (line) => output.push(line),
    printError: (line) => errors.push(line),
  };
  const run = (...argv: string[]) => main(argv, deps);
  const printed = () => [...output, ...errors].join("\n");
  return { deps, calls, output, errors, run, printed };
}

describe("making a code", () => {
  it("prints a code and its fingerprint, and nothing else", async () => {
    const { run, calls, output, errors } = harness();
    expect(await run()).toBe(0);
    expect(output).toEqual([
      `Setup code:  ${CODE}`,
      `Fingerprint: ${await fingerprintOfCode(CODE)}`,
    ]);
    expect(errors).toEqual([]);
    expect(calls).toEqual([]);
  });

  it("refuses other arguments without repeating them", async () => {
    const fingerprint = await fingerprintOfCode(CODE);
    for (const argv of [
      [CODE],
      ["--open", CODE],
      ["--open", "--check"],
      [`--fingerprint=${fingerprint}`],
      ["--open-fingerprint", fingerprint],
    ]) {
      const { run, calls, output, errors, printed } = harness();
      expect(await run(...argv)).toBe(1);
      expect(errors.join("\n")).toMatch(/^Usage: npm run setup:code/);
      expect(output).toEqual([]);
      expect(printed()).not.toContain(CODE.slice(0, 5));
      expect(printed()).not.toContain(fingerprint.slice(4, 12));
      expect(calls).toEqual([]);
    }
  });
});

describe("--check", () => {
  it("--check passes a valid SETUP_CODE_FINGERPRINT and refuses a bad one without printing it", async () => {
    const fingerprint = await fingerprintOfCode(CODE);
    const valid = harness({ SETUP_CODE_FINGERPRINT: `  ${fingerprint}\n` });
    expect(await valid.run("--check")).toBe(0);
    expect(valid.output).toEqual([
      "The setup-code fingerprint is well formed. Nothing was sent to the deployment.",
    ]);
    expect(valid.calls).toEqual([]);
    for (const bad of [
      fingerprint.replace("sc1.", "sc2."),
      fingerprint.slice(0, -1),
      `${fingerprint.slice(0, -1)}+`,
    ]) {
      const { run, calls, errors, printed } = harness({
        SETUP_CODE_FINGERPRINT: bad,
      });
      expect(await run("--check")).toBe(1);
      expect(errors).toEqual([FINGERPRINT_INVALID]);
      expect(printed()).not.toContain(bad);
      expect(calls).toEqual([]);
    }
  });

  it("asks for SETUP_CODE_FINGERPRINT when it is unset or blank", async () => {
    for (const value of [undefined, "", "  \n"]) {
      const { run, errors } = harness({ SETUP_CODE_FINGERPRINT: value });
      expect(await run("--check")).toBe(1);
      expect(errors).toEqual([
        "SETUP_CODE_FINGERPRINT is not set. Set it to the fingerprint from the customer's setup-code page.",
      ]);
    }
  });
});

describe("the fingerprint modes", () => {
  it("refuse a setup code given as the fingerprint, and never print it", async () => {
    for (const mode of FINGERPRINT_MODES)
      for (const code of [CODE, " 000g40r40m30e209185gr38e1 "]) {
        const { run, calls, output, errors, printed } = harness({
          SETUP_CODE_FINGERPRINT: code,
        });
        expect(await run(mode)).toBe(1);
        expect(errors).toEqual([
          "SETUP_CODE_FINGERPRINT holds a setup code, not its fingerprint. Do not use it: ask the customer to make a new code and send only its fingerprint.",
        ]);
        expect(output).toEqual([]);
        expect(printed()).not.toContain(code.trim());
        expect(printed()).not.toContain(CODE.replace(/-/g, "").slice(0, 5));
        expect(calls).toEqual([]);
      }
  });
});

describe("--open-fingerprint", () => {
  it("--open-fingerprint opens setup with the fingerprint as one argument and prints expires-at", async () => {
    const fingerprint = await fingerprintOfCode(CODE);
    const { run, calls, output, errors } = harness({
      SETUP_CODE_FINGERPRINT: ` ${fingerprint}\n`,
    });
    expect(await run("--open-fingerprint")).toBe(0);
    expect(calls).toEqual([
      ["run", "setupCode:open", JSON.stringify({ fingerprint })],
    ]);
    expect(output).toEqual(["expires-at=2026-12-09T12:00:00.000Z"]);
    expect(errors).toEqual([]);
  });

  it("stops on a bad fingerprint before calling Convex", async () => {
    const { run, calls } = harness({ SETUP_CODE_FINGERPRINT: "sc1.short" });
    expect(await run("--open-fingerprint")).toBe(1);
    expect(calls).toEqual([]);
  });

  it("reports the deployment's refusal and prints no expiry", async () => {
    const env = { SETUP_CODE_FINGERPRINT: await fingerprintOfCode(CODE) };
    const refused = {
      status: 1,
      stdout: "",
      stderr: `${SETUP_HAS_ACCOUNTS}\n`,
    };
    const { run, output, errors } = harness(env, refused);
    expect(await run("--open-fingerprint")).toBe(1);
    expect(errors).toEqual([SETUP_HAS_ACCOUNTS]);
    expect(output).toEqual([]);
  });

  it("refuses an answer without a usable expiry", async () => {
    const env = { SETUP_CODE_FINGERPRINT: await fingerprintOfCode(CODE) };
    for (const stdout of ["", "null\n", '{ "expiresAt": "soon" }\n']) {
      const { run, output, errors } = harness(env, {
        status: 0,
        stdout,
        stderr: "",
      });
      expect(await run("--open-fingerprint")).toBe(1);
      expect(errors).toEqual([
        "The deployment did not say when setup closes, so setup may be open. Run this again to open it with the same fingerprint.",
      ]);
      expect(output).toEqual([]);
    }
  });
});

describe("--open", () => {
  it("--open makes a code and opens setup on the selected deployment", async () => {
    const fingerprint = await fingerprintOfCode(CODE);
    const { run, calls, output } = harness();
    expect(await run("--open")).toBe(0);
    expect(calls).toEqual([
      ["run", "setupCode:open", JSON.stringify({ fingerprint })],
    ]);
    expect(output).toEqual([
      `Setup code:  ${CODE}`,
      `Fingerprint: ${fingerprint}`,
      "Setup is open until 2026-12-09T12:00:00.000Z.",
    ]);
  });

  it("refuses to make a code for a deployment that a deploy key selects", async () => {
    const { run, calls, output, errors } = harness({
      CONVEX_DEPLOY_KEY: "prod:happy-otter-123|secret",
    });
    expect(await run("--open")).toBe(1);
    expect(errors).toEqual([
      "--open makes the code in this terminal, so it runs only on the development deployment .env.local selects. Unset CONVEX_DEPLOY_KEY. To open setup on an install, use the customer's fingerprint with --open-fingerprint.",
    ]);
    expect(output).toEqual([]);
    expect(calls).toEqual([]);
  });

  it("prints no code when setup does not open", async () => {
    const refused = { status: 1, stdout: "", stderr: "" };
    const { run, output, errors, printed } = harness({}, refused);
    expect(await run("--open")).toBe(1);
    expect(output).toEqual([]);
    expect(errors).toEqual(["Opening setup failed."]);
    expect(printed()).not.toContain(CODE);
  });

  it("hands back the code whose fingerprint opened setup", async () => {
    const { deps, calls } = harness();
    const fingerprint = await fingerprintOfCode(CODE);
    expect(await openSetupWithNewCode(deps)).toEqual({
      code: CODE,
      fingerprint,
      expiresAt: EXPIRES_AT,
    });
    expect(calls).toEqual([
      ["run", "setupCode:open", JSON.stringify({ fingerprint })],
    ]);
  });
});
