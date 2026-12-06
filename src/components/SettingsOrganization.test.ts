/**
 * Responsibility: Pins Settings → Organization's Flight types block: the
 *   rows it lists, the commands it sends, offline read-only, refusals, the
 *   result it announces and where focus goes; where the Privacy and terms
 *   block mounts; and the cards the section's blocks are grouped in.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/SettingsOrganization.tsx, react-dom/server,
 *   src/data/demo.ts (seed), src/domain (flightTypes, model, rejection).
 *
 * Server rendering keeps no state and calls no handlers, so mocks keep each
 * component's useState values by name and key, record effects, and capture
 * buttons and forms: a test renders, acts, and renders again.
 */
// @vitest-environment node
import { createElement as h, type FunctionComponent } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { demoSnapshot } from "../data/demo";
import {
  DEFAULT_FLIGHT_TYPES,
  type FlightTypeCommand,
} from "../domain/flightTypes";
import type { Snapshot } from "../domain/model";
import {
  Rejection,
  STALE_RECORD_MESSAGE,
  StaleRecordRejection,
} from "../domain/rejection";
import { ORGANIZATION_ANCHORS } from "../domain/settingsAnchors";
import { ORGANIZATION_CARDS, OrganizationBlocks } from "./SettingsOrganization";

type Props = Record<string, unknown>;

const ui = vi.hoisted(() => ({
  states: new Map<string, unknown[]>(),
  frames: [] as { key: string; next: number }[],
  wrappers: new Map<unknown, Map<unknown, unknown>>(),
  effects: [] as (() => unknown)[],
  buttons: new Map<string, Props>(),
  forms: new Map<string, Props>(),
  workspace: {} as Props,
}));
vi.mock("react", async (importOriginal) => {
  const react = await importOriginal<typeof import("react")>();
  return {
    ...react,
    useState: (initial: unknown) => {
      const frame = ui.frames[ui.frames.length - 1];
      const slots = ui.states.get(frame.key) ?? [];
      ui.states.set(frame.key, slots);
      const slot = frame.next++;
      if (!(slot in slots))
        slots[slot] = typeof initial === "function" ? initial() : initial;
      const set = (update: unknown) => {
        slots[slot] =
          typeof update === "function" ? update(slots[slot]) : update;
      };
      return [slots[slot], set];
    },
    // A ref lives in the same slots, so it survives a render.
    useRef: (initial: unknown) => {
      const frame = ui.frames[ui.frames.length - 1];
      const slots = ui.states.get(frame.key) ?? [];
      ui.states.set(frame.key, slots);
      const slot = frame.next++;
      if (!(slot in slots)) slots[slot] = { current: initial };
      return slots[slot];
    },
    useEffect: (effect: () => unknown) => {
      ui.effects.push(effect);
    },
  };
});
vi.mock("react/jsx-dev-runtime", async (importOriginal) => {
  const runtime =
    await importOriginal<typeof import("react/jsx-dev-runtime")>();
  const tracked = (type: FunctionComponent, key: unknown) => {
    const byKey = ui.wrappers.get(type) ?? new Map<unknown, unknown>();
    ui.wrappers.set(type, byKey);
    if (!byKey.has(key))
      byKey.set(key, (props: object) => {
        ui.frames.push({ key: `${type.name}:${String(key)}`, next: 0 });
        try {
          return type(props);
        } finally {
          ui.frames.pop();
        }
      });
    return byKey.get(key);
  };
  return {
    ...runtime,
    jsxDEV: (...args: Parameters<typeof runtime.jsxDEV>) => {
      const [type, props] = args;
      const control = props as Props;
      if (type === "button" && control["aria-label"])
        ui.buttons.set(String(control["aria-label"]), control);
      if (typeof type === "function")
        args[0] = tracked(type as FunctionComponent, args[2]) as never;
      return runtime.jsxDEV(...args);
    },
  };
});
// Modal is a plain element: the real dialog's effects need a DOM.
vi.mock("./ui", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./ui")>();
  const { createElement } = await import("react");
  return {
    ...actual,
    Modal: (props: Parameters<typeof actual.Modal>[0]) =>
      createElement("dialog", { "aria-label": props.title }, props.children),
    AsyncForm: (props: Parameters<typeof actual.AsyncForm>[0]) => {
      ui.forms.set(props.submitLabel ?? "Save", props as never);
      return actual.AsyncForm(props);
    },
  };
});
vi.mock("../data/store", () => ({
  useWorkspace: Object.assign(
    (select?: (state: Props) => unknown) =>
      select ? select(ui.workspace) : ui.workspace,
    { getState: () => ui.workspace },
  ),
}));

const VERSION = 3;
const BANNER = { id: "banner-tow", label: "Banner tow", retired: true };
let s: Snapshot;
let sent: { command: FlightTypeCommand; version: number }[];
let focused: string[];
let refuse: (version: number) => void;

beforeEach(() => {
  ui.states.clear();
  sent = [];
  focused = [];
  refuse = () => undefined;
  s = demoSnapshot();
  // A retired type between the second and third types in use, so a move
  // must count it.
  const [a, b, ...rest] = DEFAULT_FLIGHT_TYPES.types;
  s.installProfile = {
    flightTypes: { types: [a, b, BANNER, ...rest], defaultId: a.id },
    versions: { flightType: VERSION } as never,
  };
  ui.workspace = {
    snapshot: s,
    online: true,
    connected: true,
    backend: {
      flightTypes: async (input: (typeof sent)[number]) => {
        refuse(input.version);
        sent.push(input);
      },
      // The Look block reads the stored branding to offer its repair.
      brandingRecord: async () => ({
        value: { accent: "cobalt" },
        version: 0,
        damaged: false,
      }),
      // And lists the replaced images an administrator may remove.
      brandingImages: async () => ({
        current: { accent: "cobalt" },
        replaced: [],
        removed: [],
        damaged: [],
      }),
    },
  };
  vi.stubGlobal("document", {
    getElementById: (id: string) => ({ focus: () => focused.push(id) }),
    activeElement: null,
  });
});

afterEach(() => vi.unstubAllGlobals());

function render() {
  ui.buttons.clear();
  ui.forms.clear();
  ui.effects = [];
  ui.frames = [{ key: "root", next: 0 }];
  return renderToStaticMarkup(h(OrganizationBlocks));
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

async function click(name: string) {
  const button = ui.buttons.get(name);
  if (!button) throw Error(`No button named ${name}`);
  await (button.onClick as (e: object) => Promise<void>)({
    currentTarget: { contains: () => false },
    nativeEvent: {},
  });
  await settle();
  return render();
}

async function submit(label: string, fields: Record<string, string>) {
  const data = new FormData();
  for (const [key, text] of Object.entries(fields)) data.set(key, text);
  const form = ui.forms.get(label)!;
  await (form.onSubmit as (d: FormData) => Promise<void>)(data);
  return render();
}

function runEffects() {
  for (const effect of ui.effects) effect();
}

it("puts every anchor in exactly one card, in the order of ORGANIZATION_ANCHORS", () => {
  expect(ORGANIZATION_CARDS.flat()).toEqual([...ORGANIZATION_ANCHORS]);
});

it("renders one card per entry of ORGANIZATION_CARDS", () => {
  const html = render();
  expect(html.match(/class="set-card"/g)).toHaveLength(
    ORGANIZATION_CARDS.length,
  );
});

it("mounts the Privacy and terms block after the Flight types block", () => {
  const html = render();
  expect(html.indexOf('id="privacy-and-terms"')).toBeGreaterThan(
    html.indexOf('id="organization-flight-types"'),
  );
  expect(html).toContain('id="organization-flight-types"');
});

describe("the Flight types block", () => {
  it("lists active types, the default, and retired types with Restore", () => {
    const html = render();
    expect(html).toContain('id="organization-flight-types"');
    expect(html).toMatch(/Private \(Part 91\)<\/span><span[^>]*>Default</);
    expect(html).toContain('<h4 class="set-types-heading">Retired</h4>');
    const names = [...ui.buttons.keys()];
    expect(names).not.toContain("Make default: Private (Part 91)");
    expect(names).not.toContain("Retire: Private (Part 91)");
    expect(names).not.toContain("Retire: Banner tow");
    expect(names).toContain("Restore: Banner tow");
    expect(names).toContain("Retire: Maintenance/ferry");
    expect(ui.buttons.get("Move up: Private (Part 91)")!.disabled).toBe(true);
    expect(ui.buttons.get("Move down: Private (Part 91)")!.disabled).toBe(
      false,
    );
    expect(ui.buttons.get("Move down: Maintenance/ferry")!.disabled).toBe(true);
    expect(html).toContain(
      "Flights keep the type they were logged with. To fix a spelling, add the corrected type and retire the old one.",
    );
  });

  it("sends each command with the profile's flightType version", async () => {
    render();
    await click("Make default: Training (Part 61/141)");
    await click("Move up: Commercial (Part 135)");
    await click("Move down: Training (Part 61/141)");
    await click("Restore: Banner tow");
    await click("Retire: Maintenance/ferry");
    await submit("Retire type", { reason: "  Sold the tug " });
    await submit("Add a flight type", { label: "Glider tow" });
    expect(sent.map((x) => x.version)).toEqual(Array(6).fill(VERSION));
    expect(sent.map((x) => x.command)).toEqual([
      { action: "makeDefault", id: "training-61-141" },
      // Index 1 of the whole list, retired types included.
      { action: "move", id: "commercial-135", to: 1 },
      { action: "move", id: "training-61-141", to: 3 },
      { action: "restore", id: "banner-tow" },
      { action: "retire", id: "maintenance-ferry", reason: "Sold the tug" },
      { action: "add", label: "Glider tow" },
    ]);
  });

  it("announces each result and focuses the changed type once its list arrives", async () => {
    render();
    await click("Restore: Banner tow");
    expect(render()).toContain(
      'role="status" class="set-hint set-live">“Banner tow” restored.<',
    );
    runEffects();
    expect(focused).toEqual([]);
    s.installProfile = {
      ...s.installProfile,
      versions: { flightType: VERSION + 1 } as never,
    };
    render();
    runEffects();
    expect(focused).toEqual(["flight-type-banner-tow"]);
  });

  it("is read-only offline and says Reconnect to change.", () => {
    ui.workspace.online = false;
    const html = render();
    expect(html).toContain("Reconnect to change.");
    for (const [name, button] of ui.buttons)
      expect(button.disabled, name).toBe(true);
    expect(ui.forms.get("Add a flight type")!.disabled).toBe(true);
    ui.workspace.online = true;
    ui.workspace.connected = false;
    expect(render()).toContain("Reconnect to change.");
  });

  it("shows the list rules' refusal", async () => {
    render();
    refuse = () => {
      throw new Rejection("Keep at least one flight type in use.");
    };
    await click("Retire: Training (Part 61/141)");
    // AsyncForm shows a form's refusal; the block shows a button's.
    await expect(submit("Retire type", {})).rejects.toThrow(
      "Keep at least one flight type in use.",
    );
    expect(await click("Move up: Commercial (Part 135)")).toContain(
      '<p role="alert" class="error">Keep at least one flight type in use.</p>',
    );
    refuse = () => undefined;
    expect(await click("Move up: Commercial (Part 135)")).not.toContain(
      'role="alert"',
    );
  });

  it("locks every row button while a change runs", async () => {
    render();
    let finish = () => {};
    ui.workspace.backend = {
      flightTypes: () => new Promise<void>((resolve) => (finish = resolve)),
    };
    void click("Move up: Commercial (Part 135)");
    render();
    for (const [name, button] of ui.buttons)
      expect(button.disabled, name).toBe(true);
    finish();
    await settle();
    render();
    expect(ui.buttons.get("Restore: Banner tow")!.disabled).toBe(false);
  });

  it("refuses a second command sent before the new version arrives, with the stale-save message", async () => {
    render();
    let stored = VERSION;
    refuse = (version) => {
      if (version !== stored) throw new StaleRecordRejection("flightType", 0);
      stored++;
    };
    await click("Move up: Commercial (Part 135)");
    expect(render()).not.toContain('role="alert"');
    await click("Move up: Commercial (Part 135)");
    expect(render()).toContain(
      `<p role="alert" class="error">${STALE_RECORD_MESSAGE}</p>`,
    );
    expect(sent).toHaveLength(1);
  });
});
