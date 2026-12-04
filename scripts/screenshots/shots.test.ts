/**
 * Responsibility: Pins the screenshot shot lists: each committed list passes
 *   and covers every image in its folders, and capture.mjs --check refuses a
 *   bad entry, naming the shot (and action) by its index. Also pins the
 *   installs the pictures are taken on.
 * Layer: Test. Runs capture.mjs --check on temporary shot lists; no browser.
 * Dependencies: vitest, scripts/screenshots/capture.mjs, shots.json,
 *   docs-shots.json, install-demo.json, install-sign-in.json,
 *   src/domain/installConfig.ts.
 *
 * @vitest-environment node
 */
import { spawnSync } from "node:child_process";
import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { installConfigSchema } from "../../src/domain/installConfig";

const CAPTURE = path.resolve(__dirname, "capture.mjs");
const INSTALL = path.resolve(__dirname, "install-demo.json");
const SIGN_IN_INSTALL = path.resolve(__dirname, "install-sign-in.json");
const REPO = path.resolve(__dirname, "../..");
// Each committed list and the folders whose pictures it alone retakes.
const SHOT_LISTS = [
  { list: "shots.json", folders: ["docs/wiki/images", "docs/previews"] },
  { list: "docs-shots.json", folders: ["docs/images"] },
];
const VIEWPORT = { width: 1280, height: 800 };

let dir: string;

beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), "screenshot-shots-"));
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe.each(SHOT_LISTS)("the committed $list", ({ list, folders }) => {
  const file = path.resolve(__dirname, list);

  it("passes the check", () => {
    const result = checkFile(file);
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
  });

  it("has exactly one shot for every image in its folders", () => {
    const listed: { file: string }[] = JSON.parse(readFileSync(file, "utf8"));
    const images = folders.flatMap((folder) =>
      readdirSync(path.join(REPO, folder))
        .filter((name) => name.endsWith(".png"))
        .map((name) => `${folder}/${name}`),
    );
    expect(listed.map((shot) => shot.file).sort()).toEqual(images.sort());
  });
});

// The pictures show the demo's fictional fleet, opened with no sign-in.
describe("the screenshot install", () => {
  it("is a valid install config that opens only the demo", () => {
    const install = JSON.parse(readFileSync(INSTALL, "utf8"));

    expect(installConfigSchema.parse(install).demo).toBe("only");
  });

  // The sign-in card shows only on an install that names a backend; a
  // loopback port with nothing listening means no real backend is reached.
  it("switches to a valid install with a backend for the sign-in card", () => {
    const install = installConfigSchema.parse(
      JSON.parse(readFileSync(SIGN_IN_INSTALL, "utf8")),
    );

    expect(new URL(install.convexUrl ?? "").hostname).toBe("127.0.0.1");
    expect(install.demo).toBe("offered");
  });
});

describe("capture.mjs --check", () => {
  it("accepts a valid list and counts it", () => {
    const result = check([shot("a.png"), shot("b.png", { actions: [] })]);
    expect(result.stdout.trim()).toBe("2 shots are valid.");
    expect(result.status).toBe(0);
  });

  it("rejects an unknown key on a shot, naming its index and file", () => {
    expectRefusal(
      [shot("a.png"), shot("b.png", { colour: "dark" })],
      'shots[1] (docs/wiki/images/b.png): unknown key "colour".',
    );
  });

  it("rejects a shot without a file, naming its index", () => {
    const { route, viewport } = shot("a.png");
    expectRefusal(
      [shot("a.png"), { route, viewport }],
      'shots[1]: "file" must be a .png path under docs/wiki/images/, docs/previews/, docs/images/.',
    );
  });

  it("rejects a file outside the documentation image folders", () => {
    expectRefusal(
      [{ ...shot("a.png"), file: "public/a.png" }],
      'shots[0] (public/a.png): "file" must be a .png path under docs/wiki/images/, docs/previews/, docs/images/.',
    );
  });

  it("rejects a shot without a route, naming its index and file", () => {
    const { file, viewport } = shot("b.png");
    expectRefusal(
      [shot("a.png"), { file, viewport }],
      'shots[1] (docs/wiki/images/b.png): "route" must start with "/".',
    );
  });

  it("rejects an unknown key on an action, naming both indexes", () => {
    const actions = [
      { do: "wait", text: "Ready" },
      { do: "click", text: "Go", speed: "fast" },
    ];
    expectRefusal(
      [shot("a.png", { actions })],
      'shots[0] (docs/wiki/images/a.png).actions[1]: unknown key "speed".',
    );
  });

  it("rejects an unknown action", () => {
    expectRefusal(
      [shot("a.png", { actions: [{ do: "hover", text: "Go" }] })],
      'shots[0] (docs/wiki/images/a.png).actions[0]: "do" must be one of click, check, fill, select, upload, wait, scroll, goto.',
    );
  });

  it("rejects a viewport whose scale gives part of a pixel", () => {
    const viewport = { width: 391, height: 664, deviceScaleFactor: 1.5 };
    expectRefusal(
      [shot("a.png", { viewport })],
      'shots[0] (docs/wiki/images/a.png).viewport: "deviceScaleFactor" must give whole image pixels.',
    );
  });

  it("rejects an install config outside the screenshot folder", () => {
    expectRefusal(
      [shot("a.png", { install: "tests/fixtures/install-e2e.json" })],
      'shots[0] (docs/wiki/images/a.png): "install" must be a .json path under scripts/screenshots/.',
    );
  });

  it("rejects two shots of the same file", () => {
    expectRefusal(
      [shot("a.png"), shot("a.png")],
      "shots[1] (docs/wiki/images/a.png): repeats an earlier shot's file.",
    );
  });
});

/** A valid wiki shot of `name`, with `extra` keys merged over it. */
function shot(name: string, extra: Record<string, unknown> = {}) {
  return {
    file: `docs/wiki/images/${name}`,
    route: "/",
    viewport: VIEWPORT,
    ...extra,
  };
}

function expectRefusal(shots: unknown, message: string) {
  const result = check(shots);
  expect(result.stderr.trim()).toBe(message);
  expect(result.status).toBe(1);
}

function check(shots: unknown) {
  const file = path.join(dir, "shots.json");
  writeFileSync(file, JSON.stringify(shots));
  return checkFile(file);
}

function checkFile(file: string) {
  return spawnSync(process.execPath, [CAPTURE, "--check", "--shots", file], {
    encoding: "utf8",
  });
}
