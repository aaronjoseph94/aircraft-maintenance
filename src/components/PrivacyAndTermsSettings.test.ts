/**
 * Responsibility: Pins Settings → Organization → Privacy and terms: the
 *   versions it lists, where the editor starts, the device draft, the checks
 *   that hold Publish back, filling in the organization, the preview, the
 *   demo and offline, and a stale publish.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/PrivacyAndTermsSettings.tsx, react-dom/server,
 *   src/domain (legalTemplates, legalTexts, rejection).
 *
 * Server rendering keeps no state and runs no effects, so mocks keep each
 * component's useState values by name and key, collect the effects whose
 * dependencies changed, and capture buttons and fields: a test renders, runs
 * the effects, acts, and renders again.
 */
// @vitest-environment node
import { createElement as h, type FunctionComponent } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PRIVACY_TEMPLATE, TERMS_TEMPLATE } from "../domain/legalTemplates";
import type {
  LegalKind,
  LegalVersionSummary,
  PublishedLegalText,
  PublishLegalInput,
} from "../domain/legalTexts";
import { StaleRecordRejection } from "../domain/rejection";
import { PrivacyAndTermsSettings } from "./PrivacyAndTermsSettings";

type Props = Record<string, unknown>;

const ui = vi.hoisted(() => ({
  states: new Map<string, unknown[]>(),
  frames: [] as { key: string; next: number }[],
  wrappers: new Map<unknown, Map<unknown, unknown>>(),
  effects: [] as (() => unknown)[],
  controls: new Map<string, Props>(),
  workspace: {} as Props,
}));
vi.mock("react", async (importOriginal) => {
  const react = await importOriginal<typeof import("react")>();
  const slots = () => {
    const frame = ui.frames[ui.frames.length - 1];
    const kept = ui.states.get(frame.key) ?? [];
    ui.states.set(frame.key, kept);
    return { kept, slot: frame.next++ };
  };
  return {
    ...react,
    useState: (initial: unknown) => {
      const { kept, slot } = slots();
      if (!(slot in kept))
        kept[slot] = typeof initial === "function" ? initial() : initial;
      const set = (update: unknown) => {
        kept[slot] = typeof update === "function" ? update(kept[slot]) : update;
      };
      return [kept[slot], set];
    },
    useRef: (initial: unknown) => {
      const { kept, slot } = slots();
      if (!(slot in kept)) kept[slot] = { current: initial };
      return kept[slot];
    },
    // An effect runs again only when its dependencies change, as in React.
    useEffect: (effect: () => unknown, deps: unknown[]) => {
      const { kept, slot } = slots();
      const before = kept[slot] as unknown[] | undefined;
      kept[slot] = deps;
      if (!before || deps.some((dep, n) => !Object.is(dep, before[n])))
        ui.effects.push(effect);
    },
  };
});
// Buttons are found by their accessible name, fields by their name.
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
      if (type === "button")
        ui.controls.set(
          String(control["aria-label"] ?? [control.children].flat().join("")),
          control,
        );
      if (type === "form") ui.controls.set("form", control);
      if (type === "textarea" || type === "input")
        ui.controls.set(String(control.name), control);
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
  };
});
vi.mock("../data/store", () => ({
  useWorkspace: Object.assign(
    (select?: (state: Props) => unknown) =>
      select ? select(ui.workspace) : ui.workspace,
    { getState: () => ui.workspace },
  ),
}));

const NAMESPACE = "live:test";
const PRIVACY_DRAFT_KEY = `mr-legal:${NAMESPACE}:privacyNotice`;
const NOTICE = "# Our notice\n\nWrite to mailto:dpo@skyline.example.";
const DEMO_REASON =
  "Publishing needs the connected app. In the demo, an install's administrator publishes its own.";

let versions: Record<LegalKind, LegalVersionSummary[]>;
let published: Record<LegalKind, PublishedLegalText | null>;
let sent: PublishLegalInput[];
let publishFails: Error | undefined;
let storage: Map<string, string>;

function summary(version: number, damaged = false): LegalVersionSummary {
  return {
    version,
    savedAt: Date.UTC(2026, 1, 4, 12),
    savedByName: "Alex Admin",
    reason: "Why",
    characters: NOTICE.length,
    damaged,
  };
}

beforeEach(() => {
  ui.states.clear();
  ui.wrappers.clear();
  sent = [];
  publishFails = undefined;
  versions = { privacyNotice: [summary(2), summary(1)], termsOfUse: [] };
  published = {
    privacyNotice: { version: 2, text: NOTICE, savedAt: 1 },
    termsOfUse: null,
  };
  storage = new Map();
  vi.stubGlobal("document", { activeElement: null });
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });
  ui.workspace = {
    snapshot: { user: { isAdmin: true } },
    namespace: NAMESPACE,
    online: true,
    connected: true,
    demo: false,
    backend: {
      legalVersions: async (kind: LegalKind) => versions[kind],
      legalText: async (kind: LegalKind) => published[kind],
      organizationRecord: async () => ({
        organization: {
          name: "Skyline Aviation",
          website: "https://skyline.example",
          address: { email: "office@skyline.example", phone: "555-0100" },
        },
        version: 1,
        damaged: false,
      }),
      publishLegalText: async (input: PublishLegalInput) => {
        if (publishFails) throw publishFails;
        sent.push(input);
        return { version: input.version + 1 };
      },
    },
  };
});

afterEach(() => vi.unstubAllGlobals());

function render() {
  ui.controls.clear();
  ui.effects = [];
  ui.frames = [{ key: "root", next: 0 }];
  return renderToStaticMarkup(h(PrivacyAndTermsSettings));
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

// Runs the effects until the screen stops changing, as React would.
async function load() {
  let html = render();
  for (let round = 0; round < 4; round++) {
    for (const effect of ui.effects) effect();
    await settle();
    html = render();
  }
  return html;
}

function control(name: string): Props {
  const found = ui.controls.get(name);
  if (!found) throw Error(`No control named ${name}`);
  return found;
}

// A submit button submits its form, as a browser would.
async function click(name: string) {
  const button = control(name);
  const handler =
    button.type === "submit" ? control("form").onSubmit : button.onClick;
  await (handler as (e: object) => unknown)({
    currentTarget: { contains: () => false, focus: () => undefined },
    nativeEvent: {},
    preventDefault: () => undefined,
  });
  return load();
}

// Closing unmounts the editor, so it keeps nothing but the device's draft.
async function close() {
  await click("Close");
  ui.states.clear();
  return load();
}

async function type(name: string, value: string) {
  (control(name).onChange as (e: object) => void)({ target: { value } });
  return load();
}

async function openEditor(kind: "privacy notice" | "terms of use") {
  await load();
  return click(`Edit ${kind}`);
}

describe("the Privacy and terms block", () => {
  it("lists each text with its version, date and publisher, or as not published with a draft", async () => {
    const html = await load();
    expect(html).toContain('id="privacy-and-terms"');
    expect(html).toMatch(/Version 2 · published [^<]*2026 by Alex Admin/);
    expect(html).toContain("Not published (the shipped text is a draft)");
    expect(html).toContain(
      "Have each text reviewed before you publish it. Everyone can read the published version from the sign-in screen and About these records.",
    );
  });

  it("asks for a connection before it can list or edit offline", async () => {
    ui.workspace.online = false;
    const html = await load();
    expect(html).toContain("Reconnect to publish.");
    expect(control("Edit privacy notice").disabled).toBe(true);
  });

  it("says when the current version's stored text cannot be read", async () => {
    versions.privacyNotice = [summary(3, true), summary(2)];
    expect(await load()).toContain(
      "Version 3 cannot be read. Publish a new version to replace it.",
    );
  });

  it("starts the editor from the latest version, else from the template", async () => {
    await openEditor("privacy notice");
    expect(control("text").value).toBe(NOTICE);
    await close();
    await click("Edit terms of use");
    expect(control("text").value).toBe(TERMS_TEMPLATE);
  });

  it("starts from the template when the current text cannot be read", async () => {
    versions.privacyNotice = [summary(3, true)];
    published.privacyNotice = null;
    await openEditor("privacy notice");
    expect(control("text").value).toBe(PRIVACY_TEMPLATE);
    expect(control("Publish version 4").disabled).toBe(true);
  });

  it("keeps the draft on the device and starts from it next time", async () => {
    await openEditor("privacy notice");
    await type("text", `${NOTICE}\nMore.`);
    await type("reason", "Added a line");
    expect(JSON.parse(storage.get(PRIVACY_DRAFT_KEY)!)).toEqual({
      version: 2,
      text: `${NOTICE}\nMore.`,
      reason: "Added a line",
    });
    await close();
    await click("Edit privacy notice");
    expect(control("text").value).toBe(`${NOTICE}\nMore.`);
    expect(control("reason").value).toBe("Added a line");
  });

  it("lists the placeholders left and keeps Publish disabled while any remain", async () => {
    await openEditor("privacy notice");
    const html = await type("text", "Hi [[contact email]] [[contact email]]");
    await type("reason", "Contact");
    expect(html).toContain(
      "Fill in or delete these before publishing: [[contact email]].",
    );
    expect(control("Publish version 3").disabled).toBe(true);
  });

  it("requires a note saying what changed before Publish version N", async () => {
    await openEditor("privacy notice");
    await type("text", `${NOTICE}\nMore.`);
    expect(control("Publish version 3").disabled).toBe(true);
    await type("reason", "  Added a line ");
    expect(control("Publish version 3").disabled).toBe(false);
    versions.privacyNotice = [summary(3), ...versions.privacyNotice];
    const html = await click("Publish version 3");
    expect(sent).toEqual([
      {
        kind: "privacyNotice",
        text: `${NOTICE}\nMore.`,
        reason: "  Added a line ",
        version: 2,
      },
    ]);
    expect(storage.has(PRIVACY_DRAFT_KEY)).toBe(false);
    expect(html).not.toContain("<dialog");
    expect(html).toContain("Privacy notice version 3 published.");
    expect(html).toMatch(/Version 3 · published/);
  });

  it("shows the error-report section read-only under the privacy notice", async () => {
    const html = await openEditor("privacy notice");
    expect(html).toMatch(/aria-label="Preview".*<h2>Error reports<\/h2>/s);
    expect(html).toContain("Draft wording, pending legal review");
    expect(ui.controls.has("errorReports")).toBe(false);
  });

  it("names the lines holding hidden reading-direction characters and removes them on request", async () => {
    await openEditor("privacy notice");
    await type("reason", "Links");
    const html = await type("text", `${NOTICE}\nhttps://x.example/\u202Efdp`);
    expect(html).toContain(
      "Remove the hidden characters that change the reading direction, on line 4.",
    );
    expect(control("Publish version 3").disabled).toBe(true);
    await click("Remove hidden characters");
    expect(control("text").value).toBe(`${NOTICE}\nhttps://x.example/fdp`);
    expect(control("Publish version 3").disabled).toBe(false);
  });

  it("fills in the organization's details, contact included", async () => {
    await openEditor("privacy notice");
    await type(
      "text",
      "[[organization name]]: [[contact email]], [[contact phone]], [[website]]",
    );
    await click("Fill in organization details");
    expect(control("text").value).toBe(
      "Skyline Aviation: office@skyline.example, 555-0100, https://skyline.example",
    );
  });

  it("disables Publish with the reason in the demo, and offline", async () => {
    ui.workspace.demo = true;
    await openEditor("terms of use");
    await type("text", "Our terms.");
    let html = await type("reason", "First");
    expect(html).toContain(DEMO_REASON.replace("'", "&#x27;"));
    expect(control("Publish version 1").disabled).toBe(true);
    ui.workspace.demo = false;
    ui.workspace.online = false;
    html = render();
    expect(html).toContain("Reconnect to publish.");
    expect(control("Publish version 1").disabled).toBe(true);
  });

  it("after a stale refusal, asks before publishing over the newer version", async () => {
    await openEditor("privacy notice");
    await type("text", `${NOTICE}\nMine.`);
    await type("reason", "Mine");
    publishFails = new StaleRecordRejection("privacyNotice", 3);
    versions.privacyNotice = [summary(3), ...versions.privacyNotice];
    let html = await click("Publish version 3");
    expect(html).toContain(
      "Version 3 was published after this draft was started. Read it before you publish over it.",
    );
    expect(control("Publish version 3").disabled).toBe(true);
    await click("Keep my draft");
    publishFails = undefined;
    html = await click("Publish version 4");
    expect(sent.map((input) => input.version)).toEqual([3]);
    expect(html).toContain("Privacy notice version 4 published.");
  });

  it("starts again from the newer version on request", async () => {
    storage.set(
      PRIVACY_DRAFT_KEY,
      JSON.stringify({ version: 1, text: "Old draft", reason: "Old" }),
    );
    await openEditor("privacy notice");
    expect(control("text").value).toBe("Old draft");
    await click("Start from version 2");
    expect(control("text").value).toBe(NOTICE);
    expect(control("reason").value).toBe("");
    expect(storage.has(PRIVACY_DRAFT_KEY)).toBe(false);
  });
});
