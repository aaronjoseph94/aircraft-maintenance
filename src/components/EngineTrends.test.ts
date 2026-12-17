/**
 * Responsibility: Pins the engine trends window: loading, flagged imports,
 *   charts and table, choosing a log (its summary shows at once and nothing is
 *   stored until Save), removing an import and saving limits.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/EngineTrends.tsx, react-dom/server,
 *   src/data/demo.ts (seed), src/domain/engineTrends.ts, tests/fixtures
 *   (JPI and Garmin exports).
 *
 * Server rendering keeps no state, runs no effects and calls no handlers, so
 * mocks keep each component's useState values by name and key (dropped once
 * it stops rendering, as on unmount), record each render's effects, and
 * capture buttons and forms: a test mounts, acts, and renders again.
 */
// @vitest-environment node
import { readFileSync } from "node:fs";
import { createElement as h, type FunctionComponent } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { demoSnapshot } from "../data/demo";
import {
  engineFlags,
  parseEngineLog,
  type EngineTrend,
  type EngineTrendData,
} from "../domain/engineTrends";
import { AircraftEngineTrends, trendSorts } from "./EngineTrends";
import { sortRows, type ColumnSort } from "../domain/tableView";

type Frame = { key: string; next: number };
type Props = Record<string, unknown>;

const ui = vi.hoisted(() => ({
  states: new Map<string, unknown[]>(),
  frames: [] as Frame[],
  rendered: new Set<string>(),
  wrappers: new Map<unknown, Map<unknown, unknown>>(),
  effects: [] as (() => unknown)[],
  buttons: [] as { text: string; props: Props }[],
  forms: new Map<string, Props>(),
  workspace: {} as Props,
  close: undefined as (() => void) | undefined,
  enqueued: [] as unknown[],
  fileInput: undefined as
    { onChange: (e: unknown) => void; disabled?: boolean } | undefined,
  filled: [] as unknown[],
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
        const id = `${type.name}:${String(key)}`;
        ui.rendered.add(id);
        ui.frames.push({ key: id, next: 0 });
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
      if (type === "button")
        ui.buttons.push({ text: textOf(props).trim(), props: props as Props });
      if (type === "input" && (props as Props).type === "file")
        ui.fileInput = props as typeof ui.fileInput;
      if (typeof type === "function")
        args[0] = tracked(type as FunctionComponent, args[2]) as never;
      return runtime.jsxDEV(...args);
    },
  };
  function textOf(node: unknown): string {
    if (node == null || typeof node === "boolean") return "";
    if (Array.isArray(node)) return node.map(textOf).join("");
    if (typeof node === "object" && "children" in node)
      return textOf(node.children);
    return typeof node === "object" ? "" : String(node);
  }
});
// markFormFilled needs a DOM event; the test records who it was told about.
vi.mock("./design", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./design")>()),
  markFormFilled: (field: unknown) => ui.filled.push(field),
}));
// Modal is a plain element: the real dialog's effects need a DOM.
vi.mock("./ui", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./ui")>();
  const { createElement } = await import("react");
  return {
    ...actual,
    Modal: (props: Parameters<typeof actual.Modal>[0]) => {
      ui.close = props.onClose;
      return createElement(
        "dialog",
        { "aria-label": props.title },
        props.children,
      );
    },
    AsyncForm: (props: Parameters<typeof actual.AsyncForm>[0]) => {
      ui.forms.set(
        props.submitName ?? props.submitLabel ?? "Save",
        props as never,
      );
      return actual.AsyncForm(props);
    },
  };
});
vi.mock("../data/store", () => ({
  useWorkspace: Object.assign(() => ui.workspace, {
    getState: () => ui.workspace,
  }),
}));

const fixture = (name: string) =>
  readFileSync(`tests/fixtures/${name}`, "utf8");
const JPI = fixture("engine-jpi-edm830.csv");
const G1000 = fixture("engine-g1000.csv");
const trend = (text: string, file: string, uuid: string): EngineTrend => ({
  ...parseEngineLog(text, file),
  uuid,
  aircraftUuid: "demo-206",
  importedAt: 1,
  importedBy: "demo-admin",
});
const UUID_1 = "00000000-0000-4000-8000-000000000001";
const UUID_2 = "00000000-0000-4000-8000-000000000002";
let data: EngineTrendData;
let calls: unknown[][];
let element: Parameters<typeof renderToStaticMarkup>[0];

beforeEach(() => {
  ui.states.clear();
  ui.enqueued = [];
  ui.filled = [];
  calls = [];
  data = {
    trends: [trend(G1000, "g.csv", UUID_2), trend(JPI, "j.csv", UUID_1)],
    limits: { chtMaxF: 435, oilPressureMinPsi: 25 },
  };
  ui.workspace = {
    snapshot: demoSnapshot(),
    online: true,
    connected: true,
    enqueue: (command: unknown) => ui.enqueued.push(command),
    backend: {
      engineTrends: async (aircraftUuid: string) => {
        calls.push(["load", aircraftUuid]);
        return structuredClone(data);
      },
      engineTrend: async (aircraftUuid: string, command: unknown) => {
        calls.push(["command", aircraftUuid, command]);
      },
    },
  };
  element = h(AircraftEngineTrends, {
    aircraftUuid: "demo-206",
    registration: "N206DF",
  });
});

function render() {
  ui.buttons = [];
  ui.fileInput = undefined;
  ui.effects = [];
  ui.forms.clear();
  ui.rendered.clear();
  ui.frames = [{ key: "root", next: 0 }];
  const html = renderToStaticMarkup(element);
  for (const key of ui.states.keys())
    if (key !== "root" && !ui.rendered.has(key)) ui.states.delete(key);
  return html;
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

// Opens the window, runs its load, and renders again.
async function open() {
  render();
  click("Engine trends");
  for (const effect of ui.effects) effect();
  await settle();
  return render();
}

function click(text: string) {
  const found = ui.buttons.find((b) => b.text === text);
  if (!found) throw Error(`No button "${text}"`);
  (found.props.onClick as () => unknown)();
  return render();
}

async function submit(label: string, fields: Record<string, string | File>) {
  const form = new FormData();
  for (const [key, field] of Object.entries(fields)) form.set(key, field);
  await (ui.forms.get(label)!.onSubmit as (d: FormData) => unknown)(form);
  await settle();
  return render();
}

const backend = () => ui.workspace.backend as Props;

// Chooses the file the way the window's file input reports it; the input is
// cleared at once, so the same file can be chosen again.
async function chooseLog(file: File, field = { files: [file], value: "x" }) {
  ui.fileInput!.onChange({ currentTarget: field });
  expect(field.value).toBe("");
  await settle();
  return render();
}

// The refusal the window shows for a file it cannot read.
async function refusalOf(file: File) {
  const html = await chooseLog(file);
  return html.match(/<p role="alert" class="error">([^<]*)<\/p>/)?.[1];
}

describe("AircraftEngineTrends", () => {
  it("opens the aircraft's trends, or asks to reconnect", async () => {
    expect(render()).toMatch(
      /^<button type="button" class="button small"><svg [^>]*aria-hidden="true">.*<\/svg> Engine trends<\/button>$/,
    );
    const html = await open();
    expect(html).toContain("Engine trends · N206DF");
    expect(calls).toEqual([["load", "demo-206"]]);
    ui.states.clear();
    ui.workspace.online = false;
    expect(await open()).toContain(
      "Reconnect to view and import engine trends.",
    );
  });

  it("shows loading, then a load failure", async () => {
    render();
    expect(click("Engine trends")).toContain("Loading engine trends…");
    ui.states.clear();
    backend().engineTrends = async () => {
      throw Error("[CONVEX Q(engineTrends:list)] Server Error");
    };
    expect(await open()).toContain(
      '<p role="alert" class="error">Engine trends could not be loaded.</p>',
    );
  });

  it("lists flagged imports and charts each series", async () => {
    data.limits = { chtMaxF: 300, oilPressureMinPsi: 25 };
    const html = await open();
    expect(html).toContain("<h3>Flagged imports</h3>");
    expect(html.match(/<li><strong>/g)!.length).toBe(2);
    expect(html).toMatch(
      /<strong>\d{4}-\d\d-\d\d · j\.csv<\/strong>: Hottest CHT/,
    );
    expect(
      html.match(/<figure class="engine-chart">/g)!.length,
    ).toBeGreaterThan(3);
    expect(html).toMatch(
      /<desc[^>]*>CHT \(hottest cylinder\) across 2 imports from .* Latest max: \d+ °F\. Limit 300 °F\.<\/desc>/,
    );
    expect(html).toMatch(/r="4" class="engine-point-flag"/);
    expect(html).toMatch(/r="2.5" class="engine-point-1"/);
    const secondLines = html
      .split("<g>")
      .filter((g) => g.includes('class="engine-line engine-line-1"'));
    expect(secondLines.length).toBeGreaterThan(0);
    for (const g of secondLines)
      expect(g.split("</g>")[0]).not.toContain("engine-point-flag");
    expect(html).not.toContain("<table>");
  });

  it("shows the data table in date order and removes an import", async () => {
    await open();
    const html = click("Show data table");
    expect(html).toContain("Hide data table");
    const files = [...html.matchAll(/<td>([gj])\.csv<\/td>/g)].map((m) => m[1]);
    expect(files).toHaveLength(2);
    const dated = [...data.trends].sort((a, b) =>
      (a.start ?? a.date).localeCompare(b.start ?? b.date),
    );
    expect(files).toEqual(dated.map((t) => t.fileName[0]));
    (
      ui.buttons.filter((b) => b.text === "Remove")[0].props
        .onClick as () => void
    )();
    await settle();
    expect(calls.at(-2)).toEqual([
      "command",
      "demo-206",
      { action: "remove", uuid: dated[0].uuid },
    ]);
    expect(calls.at(-1)).toEqual(["load", "demo-206"]);
    backend().engineTrend = async () => {
      throw Error("Import not found.");
    };
    render();
    (
      ui.buttons.filter((b) => b.text === "Remove")[0].props
        .onClick as () => void
    )();
    await settle();
    expect(render()).toContain(
      '<p role="alert" class="error">Import not found.</p>',
    );
  });

  it("offers imports, removal and limits only with maintenance access", async () => {
    const s = demoSnapshot();
    s.user = { ...s.user, isAdmin: false, groupIds: [] };
    ui.workspace.snapshot = s;
    await open();
    expect(click("Show data table")).not.toContain("Remove");
    expect(ui.forms.size).toBe(0);
    expect(ui.fileInput).toBeUndefined();
  });

  it("saves limits, then reloads", async () => {
    const html = await open();
    expect(html).toMatch(/min="200" max="700"[^>]*name="cht"/);
    expect(html).toMatch(/min="0" max="200"[^>]*name="oil"/);
    expect(html).toMatch(/placeholder="435"[^>]*name="cht"/);
    expect(html).toMatch(/placeholder="25"[^>]*name="oil"/);
    await submit("Save limits", { cht: " 440 ", oil: "30" });
    expect(calls.slice(1)).toEqual([
      [
        "command",
        "demo-206",
        { action: "limits", limits: { chtMaxF: 440, oilPressureMinPsi: 30 } },
      ],
      ["load", "demo-206"],
    ]);
  });

  it("sets the limits in a labelled section with a plain Save", async () => {
    const html = await open();
    expect(html).toMatch(
      /<section class="engine-limits" aria-labelledby="([^"]+)"><h3 id="\1">Limits<\/h3><form>/,
    );
    expect(html).toContain(
      '<button class="button" aria-label="Save limits"> Save limits</button>',
    );
    expect(html).not.toContain("Limits for this aircraft");
    const chosen = await chooseLog(new File([JPI], "jpi.csv"));
    expect(chosen.match(/<button class="button primary"/g)).toHaveLength(1);
    expect(chosen).toContain(
      '<button class="button primary" aria-label="Save engine summary"> Save engine summary</button>',
    );
  });

  it("shows the summary of a chosen log at once, with a Save under it", async () => {
    vi.spyOn(crypto, "randomUUID").mockReturnValue(UUID_1);
    const html = await open();
    expect(html).toContain(
      '<label class="button engine-import-button primary">',
    );
    expect(html).not.toContain("Engine summary to save");
    const chosen = await chooseLog(new File([JPI], "jpi.csv"));
    expect(chosen).toMatch(
      /<h3 id="[^"]+">Engine summary to save<\/h3>.*<strong>jpi\.csv<\/strong>: JPI EDM log, \d{4}-\d\d-\d\d, \d+\.\d h, \d+ engine-running samples\./,
    );
    expect(chosen).toContain('<label class="button engine-import-button">');
    expect(chosen).toContain(
      '<p class="sr-only" role="status">Summary of jpi.csv is ready to save.</p>',
    );
    await submit("Save engine summary", {});
    expect(render()).not.toContain("Save engine summary");
    expect(render()).toContain('<p class="sr-only" role="status"></p>');
  });

  it("refuses an empty or oversized file with the size rule, and shows no Save", async () => {
    await open();
    const tooBig = { size: 7 * 1024 * 1024 + 1 } as File;
    for (const file of [new File([], "x.csv"), tooBig]) {
      expect(await refusalOf(file)).toBe(
        "Choose an engine monitor CSV up to 7 MiB.",
      );
      expect(render()).not.toContain("Save engine summary");
    }
    expect(calls).toEqual([["load", "demo-206"]]);
  });

  it("tells the window to ask before closing only for a summary it shows", async () => {
    await open();
    await refusalOf(new File([], "x.csv"));
    expect(ui.filled).toEqual([]);
    const file = new File([JPI], "jpi.csv");
    const field = { files: [file], value: "x" };
    await chooseLog(file, field);
    expect(ui.filled).toEqual([field]);
  });

  it("shows only the newest choice when two reads overlap", async () => {
    await open();
    let finishFirst!: (bytes: ArrayBuffer) => void;
    const slow = new File([JPI], "slow.csv");
    slow.arrayBuffer = () => new Promise((resolve) => (finishFirst = resolve));
    ui.fileInput!.onChange({ currentTarget: { files: [slow], value: "x" } });
    await chooseLog(new File([G1000], "fast.csv"));
    finishFirst(new TextEncoder().encode(JPI).buffer);
    await settle();
    const html = render();
    expect(html).toContain("<strong>fast.csv</strong>");
    expect(html).not.toContain("slow.csv");
    expect(ui.filled).toHaveLength(1);
  });

  it("keeps a file chosen while another is saving, and saves only the first", async () => {
    vi.spyOn(crypto, "randomUUID").mockReturnValue(UUID_1);
    let finish!: () => void;
    backend().engineTrend = (aircraftUuid: string, command: unknown) => {
      calls.push(["command", aircraftUuid, command]);
      return new Promise<void>((resolve) => (finish = resolve));
    };
    await open();
    await chooseLog(new File([JPI], "a.csv"));
    const saving = (
      ui.forms.get("Save engine summary")!.onSubmit as () => Promise<void>
    )();
    await chooseLog(new File([G1000], "b.csv"));
    finish();
    await saving;
    await settle();
    const html = render();
    expect(html).toContain("<strong>b.csv</strong>");
    expect(html).toContain("Save engine summary");
    expect(calls.filter((c) => c[0] === "command")).toHaveLength(1);
    expect(calls.find((c) => c[0] === "command")![2]).toMatchObject({
      summary: { fileName: "a.csv" },
    });
  });

  it("disables the import button while a Save runs, and keeps a failed Save's summary and error", async () => {
    let fail!: (e: Error) => void;
    backend().engineTrend = () =>
      new Promise<void>((_, reject) => (fail = reject));
    await open();
    await chooseLog(new File([JPI], "a.csv"));
    expect(ui.fileInput!.disabled).toBeFalsy();
    const saving = (
      ui.forms.get("Save engine summary")!.onSubmit as () => Promise<void>
    )();
    render();
    expect(ui.fileInput!.disabled).toBe(true);
    fail(new Error("Scratch failure."));
    await expect(saving).rejects.toThrow("Scratch failure.");
    await settle();
    const html = render();
    expect(ui.fileInput!.disabled).toBeFalsy();
    expect(html).toContain("<strong>a.csv</strong>");
    expect(html).toContain("Save engine summary");
  });

  it("asks for the first import quietly", async () => {
    data.trends = [];
    const html = await open();
    expect(html).toContain(
      '<p class="muted engine-empty">No engine data imported.</p>',
    );
    expect(html).not.toContain("No imports exceed the limits.");
    expect(html).not.toContain("<h3>Flagged imports</h3>");
    const chosen = await chooseLog(new File([JPI], "jpi.csv"));
    expect(chosen).not.toContain("No engine data imported.");
  });

  it("names Flagged imports only when an import is flagged", async () => {
    data.trends = [trend(G1000, "g.csv", UUID_2)];
    data.limits = { chtMaxF: 700, oilPressureMinPsi: 0 };
    expect(await open()).not.toContain("Flagged imports");
    ui.states.clear();
    data.limits = { chtMaxF: 700, oilPressureMinPsi: 25 };
    expect(await open()).toContain("<h3>Flagged imports</h3>");
  });
});

describe.each([
  ["a JPI EDM export", JPI, "jpi.csv"],
  ["a Garmin G1000 log", G1000, "g1000.csv"],
])("saving %s", (_, text, name) => {
  const summary = () => parseEngineLog(text, name);

  it("stores nothing until Save: one import command, then a reload", async () => {
    vi.spyOn(crypto, "randomUUID").mockReturnValue(UUID_1);
    await open();
    const html = await chooseLog(new File([text], name));
    expect(calls).toEqual([["load", "demo-206"]]);
    expect(html).toContain(`<strong>${name}</strong>`);
    for (const flag of engineFlags(summary(), data.limits))
      expect(html).toContain(flag);
    await submit("Save engine summary", {});
    expect(calls.slice(1)).toEqual([
      [
        "command",
        "demo-206",
        { action: "import", uuid: UUID_1, summary: summary() },
      ],
      ["load", "demo-206"],
    ]);
    expect(ui.enqueued).toEqual([]);
  });

  it("stores nothing when the window is closed with the summary showing", async () => {
    await open();
    await chooseLog(new File([text], name));
    ui.close!();
    render();
    expect(calls).toEqual([["load", "demo-206"]]);
    expect(ui.enqueued).toEqual([]);
  });
});

describe("choosing another engine log", () => {
  it("replaces the first summary, and Save sends the second only", async () => {
    vi.spyOn(crypto, "randomUUID").mockReturnValue(UUID_2);
    await open();
    await chooseLog(new File([JPI], "first.csv"));
    const html = await chooseLog(new File([G1000], "second.csv"));
    expect(html).toContain("<strong>second.csv</strong>");
    expect(html).not.toContain("first.csv");
    await submit("Save engine summary", {});
    expect(calls.slice(1, 2)).toEqual([
      [
        "command",
        "demo-206",
        {
          action: "import",
          uuid: UUID_2,
          summary: parseEngineLog(G1000, "second.csv"),
        },
      ],
    ]);
  });

  it("refuses a file that is not an engine log, with no Save and no command", async () => {
    await open();
    await chooseLog(new File([JPI], "good.csv"));
    const message = await refusalOf(new File(["a,b\n1,2\n"], "notes.csv"));
    expect(message).toBe(
      "Unrecognized engine data file. Use a JPI EDM or Garmin G1000/G3X CSV export with CHT or EGT columns.",
    );
    expect(render()).not.toContain("Save engine summary");
    expect(calls).toEqual([["load", "demo-206"]]);
  });
});

describe("trend table sorts", () => {
  it("orders flights by file name or by duration", () => {
    const sorts = trendSorts("", {} as Parameters<typeof trendSorts>[1]);
    type Trend =
      (typeof sorts)[string] extends ColumnSort<infer Row> ? Row : never;
    const rows = [
      { fileName: "b.csv", durationSeconds: 60 },
      { fileName: "a.csv", durationSeconds: 180 },
      { fileName: "c.csv", durationSeconds: 120 },
    ] as unknown as Trend[];
    const files = (key: string, dir: "asc" | "desc") =>
      sortRows(rows, sorts[key], dir).map((t) => t.fileName);
    expect(files("File", "asc")).toEqual(["a.csv", "b.csv", "c.csv"]);
    expect(files("Duration", "desc")).toEqual(["a.csv", "c.csv", "b.csv"]);
  });
});
