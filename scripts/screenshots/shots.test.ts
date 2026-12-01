/**
 * Responsibility: Pins the screenshot shot list: the committed list passes
 *   and covers every user-guide image, and capture.mjs --check refuses a bad
 *   entry, naming the shot (and action) by its index. Also pins the install
 *   the pictures are taken on.
 * Layer: Test. Runs capture.mjs --check on temporary shot lists; no browser.
 * Dependencies: vitest, scripts/screenshots/capture.mjs, shots.json,
 *   install-demo.json, src/domain/installConfig.ts.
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
const SHOTS = path.resolve(__dirname, "shots.json");
const INSTALL = path.resolve(__dirname, "install-demo.json");
const REPO = path.resolve(__dirname, "../..");
const IMAGE_DIRS = ["docs/wiki/images", "docs/previews"];
const VIEWPORT = { width: 1280, height: 800 };

let dir: string;

beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), "screenshot-shots-"));
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("the committed shot list", () => {
  it("passes the check", () => {
    const result = checkFile(SHOTS);
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
  });

  it("has exactly one shot for every user-guide image", () => {
    const listed: { file: string }[] = JSON.parse(readFileSync(SHOTS, "utf8"));
    const images = IMAGE_DIRS.flatMap((folder) =>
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
      'shots[1]: "file" must be a .png path under docs/wiki/images/ or docs/previews/.',
    );
  });

  it("rejects a file outside the user-guide image folders", () => {
    expectRefusal(
      [{ ...shot("a.png"), file: "public/a.png" }],
      'shots[0] (public/a.png): "file" must be a .png path under docs/wiki/images/ or docs/previews/.',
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
