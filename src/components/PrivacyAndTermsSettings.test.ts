/**
 * Responsibility: Pins Settings → Organization → Privacy and terms: the
 *   versions it lists, where the editor starts, each administrator's device
 *   draft, the checks that hold Publish back, filling in the organization,
 *   the preview, the demo and offline, a draft from another version, and
 *   reopening the editor just after a publish.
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
const PRIVACY_DRAFT_KEY = `mr-legal:${NAMESPACE}:admin-a:privacyNotice`;
const STALE = "This record was changed by someone else.";
const KEPT = "Unpublished draft on this device";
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
    snapshot: { user: { id: "admin-a", isAdmin: true } },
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
    expect(html).toMatch(
      /aria-label="Preview"[^>]*><article[^>]*><h3>Privacy notice<\/h3>.*<h4>Error reports<\/h4>/s,
    );
    expect(html).toContain("Draft wording, pending legal review");
    expect(ui.controls.has("errorReports")).toBe(false);
  });

  it("names the lines holding hidden characters, as typed, and removes them on request", async () => {
    await openEditor("privacy notice");
    await type("reason", "Links\u200B");
    const html = await type(
      "text",
      `\n${NOTICE}\nhttps://x.example/\u202Efdp\u200F`,
    );
    expect(html).toMatch(
      /role="status"[^>]*>(<p>[^<]*<\/p>)*<p>Remove the hidden or control characters on line 5\.<\/p><p>Remove the hidden or control characters from what changed\.<\/p>/,
    );
    expect(control("Publish version 3").disabled).toBe(true);
    const focus = vi.fn();
    (control("text").ref as { current: unknown }).current = { focus };
    await click("Remove hidden characters");
    expect(control("text").value).toBe(`\n${NOTICE}\nhttps://x.example/fdp`);
    expect(control("reason").value).toBe("Links");
    expect(control("Publish version 3").disabled).toBe(false);
    expect(focus).toHaveBeenCalled();
  });

  it("accepts the joiners some scripts and emoji need", async () => {
    await openEditor("terms of use");
    await type("reason", "Joiners\u200C\u200D");
    const html = await type(
      "text",
      "\u0645\u06CC\u200C\u062E \u{1F468}\u200D\u{1F4BB}",
    );
    expect(html).not.toContain("hidden or control characters");
    expect(control("Publish version 1").disabled).toBe(false);
  });

  it("counts an emoji as one character, as the server does", async () => {
    await openEditor("terms of use");
    await type("reason", "\u{1F600}".repeat(500));
    let html = await type("text", "\u{1F600}".repeat(40_000));
    expect(html).toContain("40,000 of 40,000 characters.");
    expect(control("Publish version 1").disabled).toBe(false);
    html = await type("text", "\u{1F600}".repeat(40_001));
    expect(html).toContain("The text is longer than 40,000 characters.");
    await type("text", "Our terms.");
    html = await type("reason", "\u{1F600}".repeat(501));
    expect(html).toContain("Say what changed, in up to 500 characters.");
    expect(control("Publish version 1").disabled).toBe(true);
  });

  it("labels the text box by the text it holds", async () => {
    const html = await openEditor("terms of use");
    expect(html).toMatch(/<label[^>]*>Terms of use text<\/label><textarea/);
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
      "This draft started from version 2; the newest published version is 3. Read it before you publish over it.",
    );
    expect(html).toContain(STALE);
    expect(control("Publish version 3").disabled).toBe(true);
    const focus = vi.fn();
    (control("text").ref as { current: unknown }).current = { focus };
    html = await click("Keep my draft");
    expect(html).not.toContain(STALE);
    expect(focus).toHaveBeenCalled();
    publishFails = undefined;
    html = await click("Publish version 4");
    expect(sent.map((input) => input.version)).toEqual([3]);
    expect(html).toContain("Privacy notice version 4 published.");
  });

  it("shows the lines the newest version and the draft do not share", async () => {
    storage.set(
      PRIVACY_DRAFT_KEY,
      JSON.stringify({ version: 1, text: `${NOTICE}\nMine.`, reason: "Mine" }),
    );
    published.privacyNotice = {
      version: 2,
      text: `${NOTICE}\nTheirs.`,
      savedAt: 1,
    };
    await openEditor("privacy notice");
    const html = await click("Review the differences");
    expect(html).toContain(
      "Lines marked − are only in version 2; lines marked + are only in your draft.",
    );
    expect(html).toMatch(/<del>− Theirs\.<\/del>.*<ins>\+ Mine\.<\/ins>/s);
    expect(html).not.toMatch(/<(del|ins)>[^<]*Write to mailto/);
  });

  it("asks before publishing a draft newer than the newest version, and lets it go", async () => {
    storage.set(
      PRIVACY_DRAFT_KEY,
      JSON.stringify({
        version: 5,
        text: "From a reset install",
        reason: "Old",
      }),
    );
    let html = await openEditor("privacy notice");
    expect(html).toContain(
      "This draft started from version 5; the newest published version is 2. Read it before you publish over it.",
    );
    expect(control("Publish version 6").disabled).toBe(true);
    await click("Keep my draft");
    html = await click("Publish version 3");
    expect(sent.map((input) => input.version)).toEqual([2]);
    expect(html).toContain("Privacy notice version 3 published.");
  });

  it("says so when no version is published under a kept draft's version", async () => {
    storage.set(
      `mr-legal:${NAMESPACE}:admin-a:termsOfUse`,
      JSON.stringify({ version: 4, text: "Our terms.", reason: "Old" }),
    );
    const html = await openEditor("terms of use");
    expect(html).toContain(
      "This draft started from version 4; no version is published now.",
    );
    expect(ui.controls.has("Review the differences")).toBe(false);
    await click("Keep my draft");
    expect(control("Publish version 1").disabled).toBe(false);
  });

  it("never opens another administrator's draft", async () => {
    await openEditor("privacy notice");
    await type("text", "A's unreviewed draft");
    await close();
    ui.workspace.snapshot = { user: { id: "admin-b", isAdmin: true } };
    const html = await load();
    expect(html).not.toContain(KEPT);
    await click("Edit privacy notice");
    expect(control("text").value).toBe(NOTICE);
  });

  it("marks a text with a draft kept on this device", async () => {
    await openEditor("privacy notice");
    await type("text", `${NOTICE}\nMore.`);
    const html = await close();
    expect(html).toMatch(
      new RegExp(
        `by Alex Admin · ${KEPT}</p>.*Not published \\(the shipped text is a draft\\)</p>`,
        "s",
      ),
    );
  });

  it("asks for a connection when the editor opens offline with no draft", async () => {
    await load();
    let asked = 0;
    ui.workspace.backend = {
      ...(ui.workspace.backend as object),
      legalText: async () => {
        asked++;
        return published.privacyNotice;
      },
    };
    ui.workspace.online = false;
    const html = await click("Edit privacy notice");
    expect(html).toContain(
      "Reconnect to load the current version. Only a draft kept on this device opens offline.",
    );
    expect(asked).toBe(0);
    ui.workspace.online = true;
    await load();
    expect(control("text").value).toBe(NOTICE);
  });

  it("offers Try again when the published versions cannot be loaded", async () => {
    let fails = true;
    const backend = ui.workspace.backend as Props;
    ui.workspace.backend = {
      ...backend,
      legalVersions: async (kind: LegalKind) => {
        if (fails) throw new Error("Network down");
        return versions[kind];
      },
    };
    let html = await load();
    expect(html).toMatch(/role="alert"><p class="error">Network down<\/p>/);
    expect(control("Edit privacy notice").disabled).toBe(true);
    fails = false;
    html = await click("Try again");
    expect(html).not.toContain("Network down");
    expect(html).toMatch(/Version 2 · published/);
  });

  it("says to save the organization's details first when there are none", async () => {
    ui.workspace.backend = {
      ...(ui.workspace.backend as object),
      organizationRecord: async () => ({
        organization: null,
        version: 0,
        damaged: false,
      }),
    };
    await openEditor("privacy notice");
    const html = await click("Fill in organization details");
    expect(html).toContain(
      "Save the organization&#x27;s details under Details first, then fill them in.",
    );
    expect(control("text").value).toBe(NOTICE);
  });

  it("starts again from the newer version on request", async () => {
    storage.set(
      PRIVACY_DRAFT_KEY,
      JSON.stringify({ version: 1, text: "Old draft", reason: "Old" }),
    );
    await openEditor("privacy notice");
    expect(control("text").value).toBe("Old draft");
    const focus = vi.fn();
    (control("text").ref as { current: unknown }).current = { focus };
    await click("Start from version 2");
    expect(focus).toHaveBeenCalled();
    expect(control("text").value).toBe(NOTICE);
    expect(control("reason").value).toBe("");
    expect(storage.has(PRIVACY_DRAFT_KEY)).toBe(false);
  });

  it("disables Start from version N offline, and says why", async () => {
    storage.set(
      PRIVACY_DRAFT_KEY,
      JSON.stringify({ version: 1, text: "Old draft", reason: "Old" }),
    );
    await openEditor("privacy notice");
    ui.workspace.online = false;
    const html = render();
    expect(control("Start from version 2").disabled).toBe(true);
    expect(html).toContain(
      "Reconnect to review the differences or start from version 2.",
    );
    expect(storage.has(PRIVACY_DRAFT_KEY)).toBe(true);
  });

  it("starts again on a second try after the newer version failed to load", async () => {
    storage.set(
      PRIVACY_DRAFT_KEY,
      JSON.stringify({ version: 1, text: "Old draft", reason: "Old" }),
    );
    let fails = true;
    ui.workspace.backend = {
      ...(ui.workspace.backend as object),
      legalText: async (kind: LegalKind) => {
        if (fails) throw new Error("Network down");
        return published[kind];
      },
    };
    await openEditor("privacy notice");
    let html = await click("Start from version 2");
    expect(html).toContain("Network down");
    expect(control("text").value).toBe("Old draft");
    expect(storage.has(PRIVACY_DRAFT_KEY)).toBe(true);
    fails = false;
    html = await click("Start from version 2");
    expect(html).not.toContain("Network down");
    expect(control("text").value).toBe(NOTICE);
  });

  it("keeps Edit off after a publish until the new version is listed", async () => {
    await openEditor("privacy notice");
    await type("text", `${NOTICE}\nMore.`);
    await type("reason", "Added a line");
    let listed: (list: LegalVersionSummary[]) => void = () => undefined;
    const backend = ui.workspace.backend as Props;
    ui.workspace.backend = {
      ...backend,
      legalVersions: (kind: LegalKind) =>
        kind === "privacyNotice"
          ? new Promise((resolve) => (listed = resolve))
          : Promise.resolve(versions[kind]),
    };
    published.privacyNotice = {
      version: 3,
      text: `${NOTICE}\nMore.`,
      savedAt: 2,
    };
    let html = await click("Publish version 3");
    // The publish closed the editor; only the block's own state stays.
    for (const key of [...ui.states.keys()])
      if (key !== "root") ui.states.delete(key);
    expect(html).toContain("Privacy notice version 3 published.");
    expect(control("Edit privacy notice").disabled).toBe(true);
    listed([summary(3), ...versions.privacyNotice]);
    html = await click("Edit privacy notice");
    expect(html).not.toContain("This draft started from version");
    expect(control("Publish version 4").disabled).toBe(true);
    expect(control("text").value).toBe(`${NOTICE}\nMore.`);
  });

  it("keeps the draft on the device when starting again fails and the editor closes", async () => {
    const kept = { version: 1, text: "Old draft", reason: "Old" };
    storage.set(PRIVACY_DRAFT_KEY, JSON.stringify(kept));
    ui.workspace.backend = {
      ...(ui.workspace.backend as object),
      legalText: async () => {
        throw new Error("Network down");
      },
    };
    await openEditor("privacy notice");
    await click("Start from version 2");
    const html = await close();
    expect(JSON.parse(storage.get(PRIVACY_DRAFT_KEY)!)).toEqual(kept);
    expect(html).toContain(KEPT);
  });
});
