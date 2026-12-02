/**
 * Responsibility: Pins the setup-code command line's promises: a code made
 *   here is printed only by the modes that make it, and the fingerprint modes
 *   take a well-formed fingerprint, never a code, and never print one.
 * Layer: Test. A recording fake stands in for the Convex CLI.
 * Dependencies: vitest, node:child_process, node:fs, node:os, node:path,
 *   scripts/setupCode.ts, scripts/setup-code.mjs, src/domain/setupCode.ts.
 *
 * @vitest-environment node
 */
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  main,
  openSetupWithNewCode,
  type ConvexCliResult,
  type EnvFileName,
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
const LOCAL_FILES: EnvFiles = {
  ".env.local": "CONVEX_DEPLOYMENT=anonymous:anonymous-agent\n",
};
// Each one sends the Convex CLI to a deployment other than CONVEX_DEPLOYMENT.
const REMOTE_VARIABLES = [
  "CONVEX_DEPLOY_KEY",
  "CONVEX_DEPLOYMENT_TOKEN",
  "CONVEX_SELF_HOSTED_URL",
  "CONVEX_SELF_HOSTED_ADMIN_KEY",
  "CONVEX_OVERRIDE_ACCESS_TOKEN",
  "CONVEX_PROVISION_HOST",
];
const SECRET = "happy-otter-123|secret-part";
// The reason for any CONVEX_DEPLOYMENT value that is set but not allowed; the
// value itself is never repeated, since it may be a misplaced deploy key.
const NOT_DEVELOPMENT =
  "CONVEX_DEPLOYMENT is set, but not to local:<name>, anonymous:anonymous-<name> or dev:<name>";
const CI_REFUSAL = (variable: string) =>
  `A setup code is never made in a CI or workflow run, whose log others can read: ${variable} found in the environment. Ask the customer for the fingerprint from their setup-code page.`;
// A code whose fingerprint's first digest holds "RWfVzfaga1vDaPI": three
// groups of code characters, unless the fingerprint is removed first.
const GROUPED_FINGERPRINT_CODE = "0D1N9-4RK72-PH50M-F3YJD-1WGBZ";
const LAUNCHER = path.resolve(__dirname, "setup-code.mjs");
// From an ASCII letter or digit to its fullwidth form (U+FF01 block).
const FULLWIDTH_OFFSET = 0xfee0;
const HOLDS_CODE =
  "SETUP_CODE_FINGERPRINT holds a setup code, or part of one, not its fingerprint. Do not use it: ask the customer to make a new code and send only its fingerprint.";
const OPEN_REFUSAL =
  "--open makes the code in this terminal, so it runs only on a local or development deployment";

// Each file's text, as the Convex CLI would read it; absent files are left out.
type EnvFiles = Partial<Record<EnvFileName, string>>;

afterEach(() => {
  vi.restoreAllMocks();
});

async function fingerprintOfCode(code: string): Promise<string> {
  const normalized = normalizeSetupCode(code);
  if (normalized === null) throw new Error(`Not a setup code: ${code}`);
  return fingerprintOf(await setupCodeHashes(normalized));
}

function harness(
  env: Readonly<Record<string, string | undefined>> = {},
  answer: ConvexCliResult = OPENED,
  files: EnvFiles = LOCAL_FILES,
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
    readEnvFile: (name) => files[name],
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
        expect(errors).toEqual([HOLDS_CODE]);
        expect(output).toEqual([]);
        expect(printed()).not.toContain(code.trim());
        expect(printed()).not.toContain(CODE.replace(/-/g, "").slice(0, 5));
        expect(calls).toEqual([]);
      }
  });
});

describe("a pasted code", () => {
  it("is refused as a code, with anything around it, and never printed", async () => {
    const fingerprint = await fingerprintOfCode(CODE);
    const groups = CODE.split("-");
    for (const pasted of [
      `Setup code:  ${CODE}`,
      `Setup code:  ${CODE}\nFingerprint: ${fingerprint}`,
      `"${CODE}"`,
      `${CODE} ${fingerprint}`,
      groups.join(" ").toLowerCase(),
      `1. Your setup code\n${CODE}\nCopy the code\n2. Its fingerprint\n${fingerprint}`,
      groups.join("\u200B"),
      `> ${groups.slice(0, 2).join("-")}-\n> ${groups.slice(2).join("-")}`,
      `> ${groups.slice(0, 2).join("-")}-\n> ${groups.slice(2, 4).join("-")}-\n> ${groups[4]}`,
      groups.join("."),
      groups.join("_"),
      groups.join("/"),
      ...[",", ":", "|", "+", "\u2022", "\u00B7", " \u{1F511} "].map((mark) =>
        groups.join(mark),
      ),
      groups.map((group) => `(${group})`).join(" "),
      groups.map((group) => `"${group}"`).join(", "),
      toFullwidth(CODE),
      groups.join(" ".repeat(12)),
      // Four groups and the fingerprint give up the fifth offline at once;
      // three give up the selector.
      groups.slice(0, 4).join("-"),
      `${groups.slice(0, 3).join("-")}\n${fingerprint}`,
      `${fingerprint}\n${groups.slice(2).join("-")}`,
      `${fingerprint.slice(4)}\n${groups.slice(2).join("-")}`,
      `${groups.slice(0, 3).join("-")}${fingerprint.slice(4)}`,
    ])
      for (const mode of FINGERPRINT_MODES) {
        const { run, calls, output, errors, printed } = harness({
          SETUP_CODE_FINGERPRINT: pasted,
        });
        expect(await run(mode), pasted).toBe(1);
        expect(errors, pasted).toEqual([HOLDS_CODE]);
        expect(output).toEqual([]);
        for (const group of groups) expect(printed()).not.toContain(group);
        expect(calls).toEqual([]);
      }
  });

  it("does not read a labelled, wrapped or quoted fingerprint as a code", async () => {
    for (const code of [CODE, GROUPED_FINGERPRINT_CODE]) {
      const fingerprint = await fingerprintOfCode(code);
      const wrapped = `${fingerprint.slice(0, 40)}\n${fingerprint.slice(40)}`;
      for (const pasted of [
        `Fingerprint: ${fingerprint}`,
        `"${fingerprint}"`,
        wrapped,
        `> ${fingerprint.slice(0, 60)}\n> ${fingerprint.slice(60)}`,
        `Fingerprint:\n${wrapped}`,
        // Damaged in transit or by an editor.
        fingerprint.replace("sc1.", "SC1."),
        fingerprint.slice("sc1.".length),
        fingerprint.replace("sc1.", "sc1 ."),
        `${fingerprint.slice(0, 20)}\u200B${fingerprint.slice(20)}`,
        `${fingerprint.slice(0, 30)}-\n${fingerprint.slice(30)}`,
        `${fingerprint}\n${fingerprint}`,
      ]) {
        const { run, errors } = harness({ SETUP_CODE_FINGERPRINT: pasted });
        expect(await run("--check"), pasted).toBe(1);
        expect(errors, pasted).toEqual([FINGERPRINT_INVALID]);
      }
    }
  });

  it("does not read two groups as part of a code", async () => {
    const { run, errors } = harness({
      SETUP_CODE_FINGERPRINT: `Fingerprint: ${CODE.slice(0, 11)}`,
    });
    expect(await run("--check")).toBe(1);
    expect(errors).toEqual([FINGERPRINT_INVALID]);
  });

  it("does not read U as a code character, as the code reader does not", async () => {
    const { run, errors } = harness({
      SETUP_CODE_FINGERPRINT: "UUUUU-UUUUU-UUUUU-UUUUU-UUUUU",
    });
    expect(await run("--check")).toBe(1);
    expect(errors).toEqual([FINGERPRINT_INVALID]);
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

  it("counts a failed call as a failure even when it printed an expiry", async () => {
    const env = { SETUP_CODE_FINGERPRINT: await fingerprintOfCode(CODE) };
    const { run, output } = harness(env, { ...OPENED, status: 1 });
    expect(await run("--open-fingerprint")).toBe(1);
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
        "The deployment did not say when setup closes, so setup may be open. Run this again to open it afresh.",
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

  it("opens only a local or development deployment the CLI would select", async () => {
    for (const [reason, env, files] of openRefusals()) {
      const message = `${OPEN_REFUSAL}: ${reason}. To open setup on an install, use the customer's fingerprint with --open-fingerprint.`;
      const { run, deps, calls, output, errors, printed } = harness(
        env,
        OPENED,
        files,
      );
      expect(await run("--open")).toBe(1);
      expect(errors).toEqual([message]);
      expect(output).toEqual([]);
      await expect(openSetupWithNewCode(deps)).rejects.toThrow(message);
      expect(printed()).not.toContain("secret-part");
      expect(calls).toEqual([]);
    }
  });

  it("reads the files as the Convex CLI's dotenv does", async () => {
    for (const text of [
      "CONVEX_DEPLOYMENT=prod:cust\n",
      "﻿CONVEX_DEPLOYMENT=prod:cust\n",
      "CONVEX_DEPLOYMENT: prod:cust\n",
      "A=1\rCONVEX_DEPLOYMENT=prod:cust\rB=2",
      " CONVEX_DEPLOYMENT=prod:cust\n",
      "\vCONVEX_DEPLOYMENT=prod:cust\n",
      "CONVEX_DEPLOYMENT=dev:mine\nCONVEX_DEPLOYMENT=prod:cust\n",
    ]) {
      const { run, errors, calls } = harness({}, OPENED, {
        ".env.local": text,
        ".env": "CONVEX_DEPLOYMENT=dev:mine\n",
      });
      expect(await run("--open")).toBe(1);
      expect(errors.join("\n")).toContain(`${NOT_DEVELOPMENT}. To open`);
      expect(calls).toEqual([]);
    }
  });

  it("opens a deployment that CONVEX_DEPLOYMENT names as local or development", async () => {
    for (const deployment of [
      "local:local-x",
      "anonymous:anonymous-agent",
      "dev:calm-heron-456",
    ]) {
      const fromFile = harness({}, OPENED, {
        ".env": `CONVEX_DEPLOYMENT=${deployment}\n`,
      });
      expect(await fromFile.run("--open")).toBe(0);
      const fromEnv = harness({ CONVEX_DEPLOYMENT: deployment }, OPENED, {});
      expect(await fromEnv.run("--open")).toBe(0);
    }
  });

  it("reads quoted, exported, commented and CRLF lines as the CLI does", async () => {
    for (const text of [
      "# Deployment used by `npx convex dev`\r\nCONVEX_DEPLOYMENT=dev:calm-heron-456 # team: t\r\n",
      'export CONVEX_DEPLOYMENT="dev:calm-heron-456"\n',
      "CONVEX_DEPLOYMENT = 'dev:calm-heron-456'\n",
    ]) {
      const { run, errors } = harness({}, OPENED, { ".env.local": text });
      expect(await run("--open")).toBe(0);
      expect(errors).toEqual([]);
    }
  });

  it("makes no code in a CI or workflow run, whatever CI is set to", async () => {
    for (const [env, named] of [
      [{ CI: "1" }, "CI"],
      [{ CI: "false" }, "CI"],
      [{ GITHUB_ACTIONS: "true" }, "GITHUB_ACTIONS"],
      [{ TF_BUILD: "True" }, "TF_BUILD"],
      [{ CODEBUILD_BUILD_ID: "b:1" }, "CODEBUILD_BUILD_ID"],
      [{ JENKINS_URL: "https://ci.example/" }, "JENKINS_URL"],
      [
        { BUILD_ID: "7", JENKINS_HOME: "/var/jenkins" },
        "BUILD_ID and JENKINS_HOME",
      ],
      [{ TEAMCITY_VERSION: "2025.1" }, "TEAMCITY_VERSION"],
      [{ tf_build: "True" }, "TF_BUILD"],
    ] as const)
      for (const argv of [[], ["--open"]]) {
        const { run, calls, output, errors } = harness(env);
        expect(await run(...argv), named).toBe(1);
        expect(errors).toEqual([CI_REFUSAL(named)]);
        expect(output).toEqual([]);
        expect(calls).toEqual([]);
      }
  });

  it("makes a code where BUILD_ID is set without JENKINS_HOME", async () => {
    expect(await harness({ BUILD_ID: "7" }).run("--open")).toBe(0);
  });

  it("never prints a deploy key put in CONVEX_DEPLOYMENT, in CI or out", async () => {
    const key = `prod:${SECRET}`;
    for (const [env, files, error] of [
      [{ CONVEX_DEPLOYMENT: key }, {}, NOT_DEVELOPMENT],
      [{}, { ".env.local": `CONVEX_DEPLOYMENT=${key}\n` }, NOT_DEVELOPMENT],
      [{ CI: "true", CONVEX_DEPLOYMENT: key }, {}, CI_REFUSAL("CI")],
      [
        { CI: "true" },
        { ".env.local": `CONVEX_DEPLOYMENT=${key}\n` },
        CI_REFUSAL("CI"),
      ],
    ] as const) {
      const { run, errors, printed } = harness(env, OPENED, files);
      expect(await run("--open")).toBe(1);
      expect(errors.join("\n")).toContain(error);
      expect(printed()).not.toContain("secret-part");
      expect(printed()).not.toContain("happy-otter");
    }
  });

  it("writes only through its printers", async () => {
    const writes = [
      vi.spyOn(console, "log"),
      vi.spyOn(console, "error"),
      vi.spyOn(console, "info"),
      vi.spyOn(console, "warn"),
      vi.spyOn(process.stdout, "write"),
      vi.spyOn(process.stderr, "write"),
    ];
    for (const argv of [[], ["--open"], ["--open", "x"]])
      await harness().run(...argv);
    for (const write of writes) expect(write).not.toHaveBeenCalled();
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

// Each refusal's reason, environment and files. A remote variable is refused
// wherever a file names it, in every shape dotenv 16 reads (a BOM, a colon,
// bare CR line ends, NBSP or VT before the name) and in a comment.
function openRefusals(): [string, Record<string, string>, EnvFiles][] {
  const refusals: [string, Record<string, string>, EnvFiles][] = [];
  const local = LOCAL_FILES[".env.local"];
  for (const name of [...REMOTE_VARIABLES, "DOTENV_KEY"]) {
    refusals.push([
      `${name} is set in the environment`,
      { [name]: SECRET },
      LOCAL_FILES,
    ]);
    refusals.push([
      `${name} is set in the environment`,
      { [mixedCase(name)]: SECRET },
      LOCAL_FILES,
    ]);
    for (const file of [".env.local", ".env"] as const)
      for (const line of [
        `${name}=${SECRET}`,
        `${mixedCase(name)}=${SECRET}`,
        `${name.toLowerCase()}: ${SECRET}`,
        `﻿${name}=${SECRET}`,
        `${name}: ${SECRET}`,
        ` ${name}=${SECRET}`,
        `\v${name}=${SECRET}`,
        `# ${name}=${SECRET}`,
      ])
        refusals.push([
          `${name} is named in ${file}`,
          {},
          { ...LOCAL_FILES, [file]: `${line}\r${local}` },
        ]);
  }
  for (const vault of [".env.vault", ".env.local.vault"] as const)
    refusals.push([`${vault} exists`, {}, { ...LOCAL_FILES, [vault]: "" }]);
  const prod = "prod:happy-otter-123";
  const dev = "CONVEX_DEPLOYMENT=dev:calm-heron-456\n";
  refusals.push(
    [NOT_DEVELOPMENT, { CONVEX_DEPLOYMENT: prod }, LOCAL_FILES],
    [NOT_DEVELOPMENT, {}, { ".env.local": `CONVEX_DEPLOYMENT=${prod}` }],
    [NOT_DEVELOPMENT, {}, { ".env": `CONVEX_DEPLOYMENT=${prod}` }],
    // The CLI keeps the name after the last colon, whatever precedes it.
    [NOT_DEVELOPMENT, { CONVEX_DEPLOYMENT: "prod:dev:x" }, {}],
    [NOT_DEVELOPMENT, { CONVEX_DEPLOYMENT: "dev:prod:x" }, {}],
    [NOT_DEVELOPMENT, { CONVEX_DEPLOYMENT: "dev:" }, {}],
    // The CLI reads only `anonymous-` names as anonymous; any other is a
    // cloud deployment.
    [NOT_DEVELOPMENT, { CONVEX_DEPLOYMENT: "anonymous:customer-prod" }, {}],
    // Windows reads names in any case: these reach the CLI as
    // CONVEX_DEPLOYMENT there.
    [
      "CONVEX_DEPLOYMENT is named in .env.local in another case",
      {},
      { ".env.local": "convex_deployment=prod:cust\n", ".env": dev },
    ],
    [
      "CONVEX_DEPLOYMENT is named in .env in another case",
      {},
      { ".env": `${dev}Convex_Deployment=prod:cust\n` },
    ],
    [
      "CONVEX_DEPLOYMENT is set in the environment in another case",
      { convex_deployment: prod },
      { ".env.local": dev },
    ],
    ["CONVEX_DEPLOYMENT is not set", {}, {}],
    // dotenv never replaces a value already set, even an empty one.
    ["CONVEX_DEPLOYMENT is not set", { CONVEX_DEPLOYMENT: "" }, LOCAL_FILES],
    [
      "CONVEX_DEPLOYMENT is not set",
      {},
      { ".env.local": "CONVEX_DEPLOYMENT=\n", ".env": local },
    ],
    [
      "CONVEX_DEPLOYMENT is named in .env.local, but not on a line this check reads",
      {},
      { ".env.local": `#${local}`, ".env": local },
    ],
  );
  return refusals;
}

describe("--open through the launcher", () => {
  // The files' real reader, run where they are, with a fake `npx` first on
  // PATH that records each call and answers as `convex run` does.
  function launch(files: EnvFiles) {
    const dir = mkdtempSync(path.join(tmpdir(), "setup-code-"));
    try {
      const bin = path.join(dir, "bin");
      const calls = path.join(dir, "calls");
      mkdirSync(bin);
      const npx = path.join(bin, "npx");
      writeFileSync(
        npx,
        `#!/bin/sh\necho "$*" >> "${calls}"\necho '{"expiresAt": ${EXPIRES_AT}}'\n`,
      );
      chmodSync(npx, 0o755);
      for (const [name, text] of Object.entries(files))
        writeFileSync(path.join(dir, name), text);
      const run = spawnSync(process.execPath, [LAUNCHER, "--open"], {
        cwd: dir,
        encoding: "utf8",
        env: { PATH: `${bin}:${process.env.PATH}`, HOME: dir },
      });
      const called = existsSync(calls) ? readFileSync(calls, "utf8") : "";
      return { status: run.status, stderr: run.stderr, called };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  it("refuses a remote deployment that only the CLI's dotenv would read", () => {
    const key = `CONVEX_DEPLOY_KEY=${SECRET}`;
    const dev = "CONVEX_DEPLOYMENT=dev:calm-heron-456";
    for (const [files, reason] of [
      [
        { ".env.local": `\uFEFF${key}\n${dev}\n` },
        "CONVEX_DEPLOY_KEY is named in .env.local",
      ],
      [
        { ".env.local": `${dev}\rCONVEX_DEPLOY_KEY: x\r` },
        "CONVEX_DEPLOY_KEY is named in .env.local",
      ],
      [
        {
          ".env.local": "\uFEFFCONVEX_DEPLOYMENT=prod:cust\n",
          ".env": `${dev}\n`,
        },
        NOT_DEVELOPMENT,
      ],
    ] as const) {
      const { status, stderr, called } = launch(files);
      expect(status).toBe(1);
      expect(stderr).toContain(`${OPEN_REFUSAL}: ${reason}.`);
      expect(stderr).not.toContain("secret-part");
      expect(called).toBe("");
    }
  });

  it("opens setup on the development deployment a real file names", () => {
    const { status, called } = launch({
      ".env.local": "CONVEX_DEPLOYMENT=dev:calm-heron-456\n",
    });
    expect(status).toBe(0);
    expect(called).toMatch(/^--no-install convex run setupCode:open /);
  });
});

// The code in fullwidth forms, as some input methods type it.
function toFullwidth(text: string): string {
  return text.replace(/[0-9A-Z]/g, (character) =>
    String.fromCodePoint(character.codePointAt(0)! + FULLWIDTH_OFFSET),
  );
}

// The name with its letters in alternating case, as a Windows user may type
// it.
function mixedCase(name: string): string {
  return [...name]
    .map((letter, index) =>
      index % 2 ? letter.toLowerCase() : letter.toUpperCase(),
    )
    .join("");
}
