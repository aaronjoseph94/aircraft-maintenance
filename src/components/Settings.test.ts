/**
 * Responsibility: Pins the Settings page: which sections each role sees, the
 *   section links and block anchors, account facts, the password change and
 *   the alerts switch it makes re-read, alert email, pending entries, program
 *   details, labor rate, CSV exports, off-site backup status and where the
 *   AI tool connection blocks sit.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components (Settings, ChangePassword), react-dom/server,
 *   src/data/demo.ts (seed), src/domain (mcpTokens, model types,
 *   settingsAnchors).
 *
 * Server rendering keeps no state and calls no handlers, so mocks keep each
 * component's useState values by name and key, record effects, and capture
 * buttons, fields, forms and stubs: a test renders, acts, and renders again.
 */
// @vitest-environment node
import { createElement as h, type FunctionComponent } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { withRecords } from "../../tests/fixtures/recordsSettings";
import { demoSnapshot } from "../data/demo";
import { MCP_OFF_MESSAGE, type McpConnections } from "../domain/mcpTokens";
import type { Snapshot } from "../domain/model";
import { zoneLabel } from "../domain/recordsTimeZone";
import { AI_ANCHORS, ORGANIZATION_ANCHORS } from "../domain/settingsAnchors";
import { Settings } from "./Settings";
import {
  CURRENT_PASSWORD_WRONG,
  PASSWORD_UNCHANGED,
  SIGN_IN_PAUSED,
} from "../domain/accountRules";
import {
  PASSWORD_COMMON_MESSAGE,
  PASSWORD_LENGTH_MESSAGE,
} from "../domain/passwordRules";
import { PASSWORDS_DIFFER } from "./ChangePassword";

type Props = Record<string, unknown>;
type Control = { onChange: (event: { target: Props }) => void } & Props;

const ui = vi.hoisted(() => ({
  states: new Map<string, unknown[]>(),
  frames: [] as { key: string; next: number; nextEffect: number }[],
  rendered: new Set<string>(),
  wrappers: new Map<unknown, Map<unknown, unknown>>(),
  effects: [] as (() => unknown)[],
  effectDeps: new Map<string, unknown[][]>(),
  honourEffectDeps: false,
  buttons: [] as { text: string; props: Props }[],
  fields: new Map<string, Control>(),
  forms: new Map<string, Props>(),
  stubs: new Map<string, Props>(),
  stubList: [] as { name: string; props: Props }[],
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
    // By default every recorded effect runs each time a test asks. A test that
    // sets honourEffectDeps gets React's rule instead: an effect with
    // dependencies runs again only when one changed since the component's last
    // render, so a block that must re-read its state has to be remounted.
    useEffect: (effect: () => unknown, deps?: unknown[]) => {
      const frame = ui.frames[ui.frames.length - 1];
      const slots = ui.effectDeps.get(frame.key) ?? [];
      ui.effectDeps.set(frame.key, slots);
      const before = slots[frame.nextEffect];
      slots[frame.nextEffect++] = deps as unknown[];
      const same =
        ui.honourEffectDeps &&
        deps &&
        before &&
        deps.every((dep, i) => Object.is(dep, before[i]));
      if (!same) ui.effects.push(effect);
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
        ui.frames.push({ key: id, next: 0, nextEffect: 0 });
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
      const control = props as Control;
      if (type === "button")
        ui.buttons.push({ text: textOf(props).trim(), props: control });
      if (
        typeof type === "string" &&
        control["aria-label"] &&
        typeof control.onChange === "function"
      )
        ui.fields.set(control["aria-label"] as string, control);
      // Switches register under their name; section links have no label of
      // their own.
      if (control.role === "switch")
        ui.fields.set(String(control.name ?? "switch"), control);
      if (type === "a" && typeof control.onClick === "function")
        ui.fields.set(String(control.href), control);
      if (typeof type === "function")
        args[0] = tracked(type as FunctionComponent, args[2]) as never;
      return runtime.jsxDEV(...args);
    },
  };
  function textOf(node: unknown): string {
    if (typeof node === "string" || typeof node === "number")
      return String(node);
    if (Array.isArray(node)) return node.map(textOf).join("");
    if (node && typeof node === "object" && "children" in node)
      return textOf(node.children);
    if (node && typeof node === "object" && "props" in node)
      return textOf(node.props);
    return "";
  }
});
// Modal is a plain element: the real dialog's effects need a DOM.
vi.mock("./ui", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./ui")>();
  const { createElement } = await import("react");
  return {
    ...actual,
    Modal: (props: Parameters<typeof actual.Modal>[0]) => {
      ui.stubs.set(`Modal ${props.title}`, props as never);
      return createElement(
        "dialog",
        { "aria-label": props.title },
        props.children,
      );
    },
    Field: (props: Parameters<typeof actual.Field>[0]) => {
      const [control] = [props.children].flat() as { props: Control }[];
      ui.fields.set(props.label, control.props);
      return actual.Field(props);
    },
    AsyncForm: (props: Parameters<typeof actual.AsyncForm>[0]) => {
      ui.forms.set(props.submitLabel ?? "Save", props as never);
      return actual.AsyncForm(props);
    },
  };
});
vi.mock("@tanstack/react-router", async () => {
  const { createElement } = await import("react");
  return {
    Link: (props: Props) =>
      createElement(
        "a",
        { "data-to": props.to, className: props.className },
        props.children as never,
      ),
    useNavigate: () => (options: unknown) => calls.push(["navigate", options]),
    useRouterState: ({ select }: { select: (r: object) => unknown }) =>
      select({ location: { hash: ui.workspace.hash } }),
  };
});
vi.mock("../data/store", () => ({
  useWorkspace: Object.assign(
    (select?: (state: Props) => unknown) =>
      select ? select(ui.workspace) : ui.workspace,
    { getState: () => ui.workspace },
  ),
}));
// A device whose alerts the server may hold; off unless a test turns it on.
const push = vi.hoisted(() => ({ supported: false, held: false }));
vi.mock("../data/pushDevice", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../data/pushDevice")>()),
  pushSupported: () => push.supported,
  deviceAlertsOn: async () => push.held,
}));
vi.mock("./UserProfile", () => ({
  MyCertifications: stub("MyCertifications"),
}));
vi.mock("./Fleet", () => ({ ProgramDialog: stub("ProgramDialog") }));
vi.mock("./AircraftSpruce", () => ({
  AircraftSpruceAccount: stub("AircraftSpruceAccount"),
}));
vi.mock("./ProgramUsers", () => ({ CsvExportCard: stub("CsvExportCard") }));
vi.mock("./FaaKeySettings", () => ({ FaaKeySettings: stub("FaaKeySettings") }));
vi.mock("./AddressVerificationSettings", () => ({
  AddressVerificationSettings: stub("AddressVerificationSettings"),
}));
vi.mock("./DemoBackup", () => ({ DemoBackup: stub("DemoBackup") }));
vi.mock("./AssistantSettings", () => ({
  AssistantSettings: stub("AssistantSettings"),
}));
vi.mock("./TrackingSettings", () => ({
  TrackingSettings: stub("TrackingSettings"),
}));

// A stub records its props, so a test can read them and call callbacks.
function stub(name: string) {
  return (props: Props) => {
    ui.stubs.set(name, props);
    ui.stubList.push({ name, props });
    return `[${name}]`;
  };
}

const NOW = Date.parse("2026-11-04T12:00:00Z");
const PASSWORD_COPY =
  "You stay signed in on this device; other devices sign out, and alerts turn off on every device. A forgotten password is reset by a system administrator.";
let s: Snapshot;
let calls: unknown[][];
let element: Parameters<typeof renderToStaticMarkup>[0];
let alertEmails: () => Promise<unknown>;
let latestCopy: () => Promise<unknown>;
let features: { email: () => Promise<boolean> };
let mcp: McpConnections;

beforeEach(() => {
  push.supported = false;
  push.held = false;
  ui.honourEffectDeps = false;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  ui.states.clear();
  ui.effectDeps.clear();
  ui.stubs.clear();
  calls = [];
  s = demoSnapshot();
  alertEmails = async () => undefined;
  latestCopy = async () => ({ completedAt: NOW - 3_600_000, bytes: 3 << 20 });
  mcp = { enabled: true, endpoint: "https://x.example.test/mcp", tokens: [] };
  features = { email: async () => true };
  ui.workspace = {
    snapshot: s,
    hash: "",
    queue: [],
    online: true,
    connected: true,
    demo: false,
    backend: {
      setAlertEmails: (next: boolean) => {
        calls.push(["setAlertEmails", next]);
        return alertEmails();
      },
      setUrgentAlertEmails: (next: boolean) => {
        calls.push(["setUrgentAlertEmails", next]);
        return alertEmails();
      },
      costs: async (command: unknown) => void calls.push(["costs", command]),
      latestOffsiteCopy: () => latestCopy(),
      mcpConnections: async () => mcp,
      mcpSettings: async () => ({ enabled: mcp.enabled, version: 1 }),
      alertEmailEnabled: () => features.email(),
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
      // Deployment status reads the alert email row from the email settings.
      emailSettings: async () => ({
        source: (await features.email()) ? "app" : "none",
        fromAddress: null,
        sender: null,
        version: 0,
        lastTest: null,
      }),
      pushPublicKey: async () => "",
    },
  };
  vi.stubGlobal("document", {
    getElementById: (id: string) => ({
      id,
      scrollIntoView: () => calls.push(["scroll", id]),
    }),
    createElement: () => ({
      click(this: { download: string; href: string }) {
        calls.push(["download", this.download, blobs.get(this.href)?.type]);
      },
    }),
  });
  vi.stubGlobal("URL", {
    createObjectURL: (blob: Blob) => {
      blobs.set("blob:1", blob);
      return "blob:1";
    },
    revokeObjectURL: () => undefined,
  });
});

const blobs = new Map<string, Blob>();

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function render(next = element) {
  element = next;
  ui.buttons = [];
  ui.stubList = [];
  ui.effects = [];
  ui.fields.clear();
  ui.forms.clear();
  ui.rendered.clear();
  ui.frames = [{ key: "root", next: 0, nextEffect: 0 }];
  const html = renderToStaticMarkup(element);
  for (const key of ui.states.keys())
    if (key !== "root" && !ui.rendered.has(key)) {
      ui.states.delete(key);
      ui.effectDeps.delete(key);
    }
  return html;
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

async function runEffects() {
  for (const effect of ui.effects) effect();
  await settle();
  return render();
}

function sections(html: string) {
  return [...html.matchAll(/<h2 id="[a-z]+-title">([^<]*)/g)].map((m) => m[1]);
}

function asMember(changes: Partial<Snapshot["user"]>) {
  s.user = { ...s.user, isAdmin: false, ...changes };
}

function asProgramAdmin() {
  asMember({ groupIds: ["demo-pilots"] });
  s.groups = s.groups.map((g) => ({ ...g, programAdmin: true }));
}

// What a screen reader gets for a field: whether it is marked invalid, and
// its description, the text of the elements aria-describedby names, in order.
function fieldFacts(html: string, label: string) {
  const id = html.match(
    new RegExp(`<label for="([^"]+)">${label}</label>`),
  )?.[1];
  const tag = html.match(new RegExp(`<input[^>]* id="${id}"[^>]*>`))?.[0] ?? "";
  const named = tag.match(/aria-describedby="([^"]*)"/)?.[1].split(" ") ?? [];
  const textOf = (named: string) =>
    html.match(new RegExp(`id="${named}"[^>]*>([^<]*)<`))?.[1];
  return {
    invalid: tag.includes('aria-invalid="true"'),
    description: named.map(textOf).join(" "),
  };
}

// The alerts the open dialog shows, whichever the field or the form raised.
function dialogAlerts(html: string) {
  const dialog = html.match(
    /<dialog aria-label="Change password">.*<\/dialog>/s,
  );
  return [...(dialog?.[0] ?? "").matchAll(/role="alert"[^>]*>([^<]*)</g)].map(
    (m) => m[1],
  );
}

// What the "Alert this device" switch reads, or undefined while it is hidden.
function alertsSwitch(html: string) {
  return html.match(
    /aria-checked="(true|false)"[^>]*><span class="ds-switch-track" aria-hidden="true"><\/span><span>Alert this device<\/span>/,
  )?.[1];
}

function blockIds(html: string) {
  return [...html.matchAll(/<div id="([a-z-]+)" class="set-block/g)].map(
    (m) => m[1],
  );
}

// A program's expiring date, dated by the caller so its status is fixed.
function expiringItem(label: string, expiresOn: string) {
  return {
    uuid: crypto.randomUUID(),
    programUuid: "demo-program",
    kind: "insurance" as const,
    label,
    expiresOn,
    warnDays: 60,
    version: 1,
  };
}

// Each expiring date's name and status as the title shows them, in order.
function expiringTitles(html: string) {
  return [
    ...html.matchAll(
      /<span class="set-date-title"><span>([^<]*)<\/span>(.*?)<\/strong>/g,
    ),
  ].map((m) => `${m[1]}·${m[2].replace(/<[^>]+>/g, "")}`);
}

function blockTitles(html: string) {
  return [...html.matchAll(/<h3[^>]*>([^<]*)/g)].map((m) => m[1]);
}

// What every viewer of Settings is offered, in page order.
const MEMBER_TITLES = [
  "Password",
  "Certifications",
  "Help",
  "Alert email",
  "Alerts on this device",
  "Theme",
  "Larger text",
  "Offline data",
  "AI tool connections (MCP)",
];
const PROGRAM_TITLES = [
  "Program details",
  "Default labor rate",
  "Program expiring dates",
];

describe("settings", () => {
  it("shows each section only to those who may use it", () => {
    expect(sections(render(h(Settings)))).toEqual([
      "My account",
      "Alerts",
      "This device",
      "AI",
      "Flight Program",
      "Organization",
      "System",
    ]);
    asMember({ groupIds: ["demo-pilots"] });
    expect(sections(render())).toEqual([
      "My account",
      "Alerts",
      "This device",
      "AI",
    ]);
    s.groups = s.groups.map((g) => ({ ...g, programAdmin: true }));
    expect(sections(render())).toEqual([
      "My account",
      "Alerts",
      "This device",
      "AI",
      "Flight Program",
    ]);
  });

  it("shows Organization to system administrators only, between Flight Program and System", () => {
    let html = render(h(Settings));
    expect(html).toMatch(
      /href="#program".*href="#organization".*href="#system"/,
    );
    expect(html).toContain('id="organization-flight-types"');
    expect(html).toContain('id="records-time-zone"');
    asMember({ groupIds: ["demo-pilots"] });
    s.groups = s.groups.map((g) => ({ ...g, programAdmin: true }));
    html = render();
    expect(html).toContain('href="#program"');
    expect(html).not.toContain("#organization");
    expect(html).not.toContain('id="organization');
    expect(html).not.toContain('id="records-time-zone"');
  });

  it("marks Organization current for a link to one of its blocks", async () => {
    ui.workspace.hash = "organization-flight-types";
    render(h(Settings));
    expect(render()).toContain('href="#organization" aria-current="location"');
    await runEffects();
    expect(calls).toEqual([["scroll", "organization-flight-types"]]);
    ui.workspace.hash = "offsite-backups";
    const html = render();
    expect(html).toContain('href="#system" aria-current="location"');
    expect(html).toContain('<div id="offsite-backups" class="set-block">');
    // A block the user cannot see leaves the first section current.
    asMember({ groupIds: ["demo-pilots"] });
    ui.workspace.hash = "organization-flight-types";
    expect(render()).toContain('href="#account" aria-current="location"');
  });

  it("shows a system administrator every block, the fork's own included", () => {
    const html = render(h(Settings));
    // Organization's blocks in anchor order, then System's.
    expect(blockIds(html)).toEqual([
      ...AI_ANCHORS,
      ...ORGANIZATION_ANCHORS,
      "offsite-backups",
      "email-sending",
    ]);
    const titles = blockTitles(html);
    for (const title of [
      ...MEMBER_TITLES,
      ...PROGRAM_TITLES,
      "Records time zone",
      "Privacy and terms",
      "Email sending",
      "Deployment status",
      "Off-site backups",
      "MCP connections",
      "Deployment expiring dates",
    ])
      expect(titles).toContain(title);
    expect(ui.buttons.map((b) => b.text)).toContain(
      "Edit Flight Program details",
    );
  });

  it("puts Ask AI first in the AI section, then the MCP switch, then the person's own connections, for system administrators", async () => {
    render(h(Settings));
    const html = await runEffects();
    const ai = html.split('<section id="ai"')[1].split("<section id=")[0];
    expect(ai.match(/\[AssistantSettings\]/g)).toHaveLength(1);
    expect(blockTitles(ai)).toEqual([
      "MCP connections",
      "AI tool connections (MCP)",
    ]);
    expect(ai.indexOf("[AssistantSettings]")).toBeLessThan(
      ai.indexOf("MCP connections"),
    );
    expect(ai.indexOf("MCP connections")).toBeLessThan(
      ai.indexOf("AI tool connections (MCP)"),
    );
    // Nothing of it is left in System.
    const system = html.slice(html.indexOf('<section id="system"'));
    expect(system).not.toContain("[AssistantSettings]");
    expect(system).not.toContain("MCP connections");
  });

  it("shows a person who is not a system administrator no Ask AI form and no MCP switch, whatever the address says", async () => {
    asProgramAdmin();
    ui.workspace.hash = "ask-ai";
    render(h(Settings));
    const html = await runEffects();
    expect(sections(html)).toContain("AI");
    expect(html).not.toContain("[AssistantSettings]");
    expect(html).not.toContain("Allow MCP connections");
    expect(html).not.toContain('id="ask-ai"');
    expect(html).not.toContain('id="mcp-connections"');
    expect(html).toContain('id="ai-tool-connections"');
  });

  // The AI section is offered to everyone who has connections to manage, and
  // to a system administrator for the Ask AI settings; an owner view has
  // neither, so it would be an empty section.
  describe("who is offered the AI section", () => {
    const aiLinks = (html: string) => html.match(/href="#ai"/g)?.length ?? 0;

    it("offers it to a system administrator, a member, a person in no group and the demo", () => {
      expect(aiLinks(render(h(Settings)))).toBe(1);
      asMember({ groupIds: ["demo-pilots"] });
      expect(aiLinks(render())).toBe(1);
      asMember({ groupIds: [] });
      expect(aiLinks(render())).toBe(1);
      ui.workspace.demo = true;
      expect(aiLinks(render())).toBe(1);
    });

    it("hides it, and its nav entry, from an owner view that is not an administrator", () => {
      asMember({ groupIds: ["owners"] });
      s.groups = [
        ...s.groups,
        {
          id: "owners",
          name: "Aircraft owners",
          programUuid: s.activeProgramUuid,
          owner: true,
          aircraftIds: [],
          permissions: ["read"],
        },
      ];
      const html = render(h(Settings));
      expect(sections(html)).toEqual(["My account", "Alerts", "This device"]);
      expect(aiLinks(html)).toBe(0);
      expect(html).not.toContain('id="ai"');
    });

    it("opens the first section for /settings#ai when the section is hidden", () => {
      asMember({ groupIds: ["owners"] });
      s.groups = [
        ...s.groups,
        {
          id: "owners",
          name: "Aircraft owners",
          programUuid: s.activeProgramUuid,
          owner: true,
          aircraftIds: [],
          permissions: ["read"],
        },
      ];
      ui.workspace.hash = "ai";
      expect(render(h(Settings))).toContain(
        'href="#account" aria-current="location"',
      );
    });
  });

  it.each(AI_ANCHORS)(
    "opens the AI section for the address /settings#%s",
    (anchor) => {
      ui.workspace.hash = anchor;
      const html = render(h(Settings));
      expect(html).toContain('href="#ai" aria-current="location"');
      expect(html).toContain(`id="${anchor}"`);
    },
  );

  // A person who is not a system administrator has no Ask AI form or MCP
  // switch to scroll to, yet the address still opens their AI section.
  it.each(AI_ANCHORS)(
    "opens the AI section for /settings#%s for a member, scrolling to the section when the block is not theirs",
    async (anchor) => {
      asMember({ groupIds: ["demo-pilots"] });
      const present = new Set(["ai", "ai-tool-connections"]);
      vi.stubGlobal("document", {
        getElementById: (id: string) =>
          present.has(id)
            ? { id, scrollIntoView: () => calls.push(["scroll", id]) }
            : null,
      });
      ui.workspace.hash = anchor;
      render(h(Settings));
      expect(render()).toContain('href="#ai" aria-current="location"');
      await runEffects();
      expect(calls).toEqual([
        ["scroll", anchor === "ai-tool-connections" ? anchor : "ai"],
      ]);
    },
  );

  it("keeps Organization and System blocks from a Flight Program administrator", () => {
    asProgramAdmin();
    const html = render(h(Settings));
    expect(blockIds(html)).toEqual(["ai-tool-connections"]);
    expect(blockTitles(html)).toEqual([...MEMBER_TITLES, ...PROGRAM_TITLES]);
    // The same rule as the Flight Programs screen's button.
    expect(ui.buttons.map((b) => b.text)).toContain(
      "Edit Flight Program details",
    );
  });

  // The section follows the program the user chose; the button also needs
  // the snapshot's own program to be that one, as on the Flight Programs screen.
  it("offers a program administrator no edit when the snapshot is scoped to another program", () => {
    asProgramAdmin();
    s.activeProgramUuid = "another-program";
    const html = render(h(Settings));
    expect(blockTitles(html)).toContain("Program details");
    expect(ui.buttons.map((b) => b.text)).not.toContain(
      "Edit Flight Program details",
    );
  });

  it("offers a system administrator the edit whichever program the snapshot is scoped to", () => {
    s.activeProgramUuid = "another-program";
    render(h(Settings));
    expect(ui.buttons.map((b) => b.text)).toContain(
      "Edit Flight Program details",
    );
  });

  it("tells every role who can change their name, email and access", () => {
    const roles = [
      () => undefined,
      asProgramAdmin,
      () => asMember({ groupIds: ["demo-pilots"] }),
    ];
    for (const become of roles) {
      become();
      expect(render(h(Settings))).toMatch(
        /<\/dl><p class="set-hint">Your name and email are set by a system administrator; your access by your Flight Program administrator\.<\/p>/,
      );
    }
  });

  it("offers a member without program administration only the account, alert and device blocks", () => {
    asMember({ groupIds: ["demo-pilots"] });
    const html = render(h(Settings));
    expect(blockIds(html)).toEqual(["ai-tool-connections"]);
    expect(blockTitles(html)).toEqual(MEMBER_TITLES);
    expect(ui.buttons.map((b) => b.text)).not.toContain(
      "Edit Flight Program details",
    );
    // Every signed-in view reaches the page that says how records are kept.
    expect(html).toContain('data-to="/about"');
  });

  it("asks a system administrator with no Flight Program chosen to choose one", () => {
    s.user = { ...s.user, activeProgramUuid: "" };
    const html = render(h(Settings));
    expect(html).toContain("Choose a Flight Program in the program selector.");
    expect(blockTitles(html)).not.toContain("Program details");
    expect(blockTitles(html)).not.toContain("Default labor rate");
    s.user = { ...s.user, activeProgramUuid: "demo-program" };
    expect(render()).not.toContain("Choose a Flight Program");
  });

  it("groups each section's rows into cards, with no entrance motion", () => {
    const html = render(h(Settings));
    // Panels embedded in a card are <section>s too, so split on the
    // sections' own ids.
    const cards = html
      .split('<section id="')
      .slice(1)
      .map((part) => [
        part.slice(0, part.indexOf('"')),
        part.match(/class="set-card"/g)?.length ?? 0,
      ]);
    // Characterizes current behaviour: the cards each section groups its rows
    // in, so a regrouping is a visible, deliberate change.
    expect(cards).toEqual([
      ["account", 2],
      ["alerts", 1],
      ["device", 2],
      ["ai", 2],
      ["program", 3],
      ["organization", 4],
      ["system", 4],
    ]);
    // The cards stand still: no staggered "rise" class or --i index remains.
    expect(html).not.toMatch(/class="[^"]*\brise\b|--i:|set-section-head/);
  });

  it("moves AI tool connections and the MCP switch out of My account and System into the AI section", async () => {
    render(h(Settings));
    const html = await runEffects();
    const titlesIn = (key: string) =>
      blockTitles(
        html.split(`<section id="${key}"`)[1].split("<section id=")[0],
      );
    expect(titlesIn("account")).toEqual(["Password", "Certifications", "Help"]);
    expect(titlesIn("ai")).toEqual([
      "MCP connections",
      "AI tool connections (MCP)",
    ]);
    expect(titlesIn("system")).toEqual([
      "Deployment status",
      "Off-site backups",
      "Email sending",
      "Deployment expiring dates",
    ]);
    expect(html).toContain("Create token");
    expect(html).toContain("Allow MCP connections");
  });

  it("offers a member their own tokens when connections are on, and neither Create nor the switch when they are off", async () => {
    asMember({ groupIds: ["demo-pilots"] });
    render(h(Settings));
    const on = await runEffects();
    expect(on).toContain("Create token");
    expect(on).not.toContain("Allow MCP connections");
    mcp = { ...mcp, enabled: false };
    ui.states.clear();
    render();
    const off = await runEffects();
    expect(off).toContain(MCP_OFF_MESSAGE);
    expect(off).not.toContain("Create token");
    expect(off).not.toContain("Allow MCP connections");
  });

  it("shows no line under a section heading and no block that only links", () => {
    const html = render(h(Settings));
    // Each section's heading is followed at once by its card.
    expect(html.match(/<\/h2><div class="set-card">/g)).toHaveLength(7);
    for (const gone of [
      "Related pages",
      "Under the bell",
      "Open Alerts",
      "Open Manuals",
      ">Manuals<",
    ])
      expect(html).not.toContain(gone);
    // Characterizes current behaviour: About these records and the Sync
    // center are the only links to other pages left in Settings.
    expect([...html.matchAll(/data-to="([^"]+)"/g)].map((m) => m[1])).toEqual([
      "/about",
      "/sync",
    ]);
  });

  it("renders the Organization blocks in the order of ORGANIZATION_ANCHORS", () => {
    const html = render(h(Settings));
    const section = html.slice(
      html.indexOf('<section id="organization"'),
      html.indexOf('<section id="system"'),
    );
    const ids = [
      ...section.matchAll(/<div id="([a-z-]+)" class="set-block/g),
    ].map((m) => m[1]);
    const anchors: readonly string[] = ORGANIZATION_ANCHORS;
    expect(ids).toEqual(anchors.filter((anchor) => ids.includes(anchor)));
    expect(ids).toContain("organization-flight-types");
  });

  it("jumps to a section unless a modifier asks for a new tab", async () => {
    ui.workspace.hash = "program";
    const html = render(h(Settings));
    expect(html).toContain('href="#program" aria-current="location"');
    await runEffects();
    expect(calls).toEqual([["scroll", "program"]]);
    const follow = (event: object) =>
      (ui.fields.get("#device")!.onClick as (e: object) => void)({
        button: 0,
        preventDefault: () => calls.push(["prevented"]),
        ...event,
      });
    follow({ metaKey: true });
    follow({ button: 1 });
    follow({});
    expect(calls.slice(1)).toEqual([
      ["prevented"],
      [
        "navigate",
        { to: "/settings", hash: "device", hashScrollIntoView: false },
      ],
      ["scroll", "device"],
    ]);
  });

  it("selects the topmost section in the reading band until the hash changes", () => {
    let report: (entries: object[]) => void = () => undefined;
    const observed: string[] = [];
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(callback: (entries: object[]) => void) {
          report = callback;
        }
        observe = (el: { id: string }) => observed.push(el.id);
        disconnect = () => undefined;
      },
    );
    const crossing = (id: string, isIntersecting: boolean) => ({
      target: { id },
      isIntersecting,
    });
    expect(render(h(Settings))).toContain('href="#account" aria-current');
    for (const effect of ui.effects) effect();
    expect(observed).toEqual([
      "account",
      "alerts",
      "device",
      "ai",
      "program",
      "organization",
      "system",
    ]);
    report([crossing("system", true), crossing("program", true)]);
    expect(render()).toContain('href="#program" aria-current');
    report([crossing("program", false)]);
    expect(render()).toContain('href="#system" aria-current');
    // Leaving the band with nothing in it keeps the last section.
    report([crossing("system", false)]);
    expect(render()).toContain('href="#system" aria-current');
    ui.workspace.hash = "device";
    render();
    expect(render()).toContain('href="#device" aria-current');
  });

  describe("a linked section at the end of the page", () => {
    // A short last section cannot scroll up into the reading band, so the
    // band keeps naming the section above it; the link's section wins only
    // while the page is scrolled to its end with that section on screen.
    function scrolledTo(
      scrollY: number,
      sectionTop: number,
      sectionBottom = 900,
    ) {
      let report: (entries: object[]) => void = () => undefined;
      vi.stubGlobal(
        "IntersectionObserver",
        class {
          constructor(callback: (entries: object[]) => void) {
            report = callback;
          }
          observe = () => undefined;
          disconnect = () => undefined;
        },
      );
      vi.stubGlobal("window", { innerHeight: 800, scrollY });
      vi.stubGlobal("document", {
        documentElement: { scrollHeight: 1300 },
        getElementById: (id: string) => ({
          id,
          scrollIntoView: () => undefined,
          getBoundingClientRect: () => ({
            top: sectionTop,
            bottom: sectionBottom,
          }),
        }),
      });
      asMember({ groupIds: ["demo-pilots"] });
      ui.workspace.hash = "ai";
      render(h(Settings));
      for (const effect of ui.effects) effect();
      report([{ target: { id: "alerts" }, isIntersecting: true }]);
    }

    it("stays current while the page is scrolled to its end and the section is on screen", () => {
      scrolledTo(500, 400);
      expect(render()).toContain('href="#ai" aria-current="location"');
    });

    it("gives way to the section being read when the page is not at its end", () => {
      scrolledTo(100, 400);
      expect(render()).toContain('href="#alerts" aria-current="location"');
    });

    // The top bar is 64 px and the reading band starts at 88 px: a section
    // that ends above the band is not on screen for the reader.
    it("gives way when the section is hidden behind the top bar", () => {
      scrolledTo(500, -300, 80);
      expect(render()).toContain('href="#alerts" aria-current="location"');
    });

    it("stays current when the section reaches just below the top bar", () => {
      scrolledTo(500, -300, 120);
      expect(render()).toContain('href="#ai" aria-current="location"');
    });

    it("gives way when the section is scrolled off screen", () => {
      scrolledTo(500, 900);
      expect(render()).toContain('href="#alerts" aria-current="location"');
    });
  });

  it("lists no retired board group among the groups a member's access comes from", () => {
    asMember({ groupIds: ["retired-board", "demo-pilots"] });
    s.groups.push({
      id: "retired-board",
      name: "Board (read-only)",
      programUuid: s.activeProgramUuid,
      aircraftIds: [],
      permissions: ["read"],
      board: true,
    });
    const html = render(h(Settings));
    expect(html).toContain("<dd>Pilot<small>Pilots");
    expect(html).not.toContain("Board (read-only)");
  });

  it("describes the user's role, groups and certifications", () => {
    asMember({
      groupIds: ["demo-pilots"],
      certifications: [
        {
          kind: "mechanic",
          number: "123",
          airframe: true,
          powerplant: true,
          ia: true,
          renewalDate: "2027-03-31",
        },
        { kind: "medical", number: "", expiresOn: "2027-01-01" },
      ],
    } as Partial<Snapshot["user"]>);
    const html = render(h(Settings));
    expect(html).toContain("<dd>Pilot<small>");
    expect(html).toContain(
      "No. 123 · Airframe, Powerplant, IA · IA renewal 2027-03-31",
    );
    expect(html).toContain("Number not recorded · Expires 2027-01-01");
    s.user = {
      ...s.user,
      certifications: [
        {
          kind: "mechanic",
          number: "9",
          airframe: true,
          ia: false,
          renewalDate: "2027-03-31",
        },
      ],
    } as Snapshot["user"];
    expect(render()).toContain("<small>No. 9 · Airframe</small>");
    s.user = {
      ...s.user,
      certifications: [],
      licenseNumber: "456",
      certificateType: "Commercial",
    };
    expect(render()).toContain("Existing profile license: Commercial 456");
  });

  it("keeps the alert email choice until it is saved, and undoes a failure", async () => {
    render(h(Settings));
    const toggle = () => ui.fields.get("emailAlerts")!;
    expect(toggle().checked).toBe(false);
    alertEmails = async () => {
      throw Error("Refused");
    };
    await (toggle().onChange as (e: object) => Promise<void>)({
      target: { checked: true },
    });
    expect(render()).toContain('<p role="alert" class="error">Refused</p>');
    expect(toggle().checked).toBe(false);
    let finish = () => {};
    alertEmails = () => new Promise<void>((resolve) => (finish = resolve));
    void (toggle().onChange as (e: object) => void)({
      target: { checked: true },
    });
    render();
    expect(toggle()).toMatchObject({ checked: true, disabled: true });
    finish();
    await settle();
    expect(render()).not.toContain('role="alert"');
    expect(toggle()).toMatchObject({ checked: true, disabled: false });
    alertEmails = async () => {
      throw Error("Offline");
    };
    await (toggle().onChange as (e: object) => Promise<void>)({
      target: { checked: false },
    });
    expect(render()).toContain('<p role="alert" class="error">Offline</p>');
    expect(toggle().checked).toBe(false);
    ui.workspace.online = false;
    expect(render()).toContain("Reconnect to change alert");
  });

  it("saves the urgent alert email choice on its own switch", async () => {
    render(h(Settings));
    const urgent = () => ui.fields.get("urgentAlertEmails")!;
    // A system administrator in no group gets neither email by default.
    expect(urgent().checked).toBe(false);
    await (urgent().onChange as (e: object) => Promise<void>)({
      target: { checked: true },
    });
    expect(calls).toEqual([["setUrgentAlertEmails", true]]);
    expect(render()).not.toContain('role="alert"');
    expect(urgent().checked).toBe(true);
    expect(ui.fields.get("emailAlerts")!.checked).toBe(false);
  });

  it("says what the deployment has not turned on instead of offering it", async () => {
    features = { email: async () => false };
    render(h(Settings));
    let html = await runEffects();
    expect(html).toContain(
      "Email alerts are not turned on for this deployment. Alerts still appear under the bell; a system administrator can set up email under Settings → System → Email sending.",
    );
    expect(ui.fields.has("emailAlerts")).toBe(false);
    expect(html).toMatch(
      /Alert email \(Resend\)<\/span><span[^>]*>.*Not set up/,
    );
    expect(html).not.toContain("once a day at");
    ui.states.clear();
    features = { email: async () => true };
    render();
    html = await runEffects();
    expect(ui.fields.has("emailAlerts")).toBe(true);
    // The demo seed carries no install profile.
    expect(html).toContain(
      "New alerts for your Flight Program once a day at about 08:00 in the records time zone.",
    );
    expect(html).toContain(
      "Urgent emails stop at 60 a day for the whole deployment, shared equally between its Flight Programs;",
    );
    expect(html).toMatch(
      /Alert email \(Resend\)<\/span><span[^>]*>.*On<\/span>/,
    );
    expect(html).toContain(PASSWORD_COPY);
    expect(html).not.toMatch(/Google|Microsoft/);
  });

  it("changes the password in a dialog, checking the confirmation before asking the server", async () => {
    const html = render(h(Settings));
    expect(html).toContain(PASSWORD_COPY);
    expect(html).not.toContain("Ask a system administrator to reset it");
    const changes: string[][] = [];
    ui.workspace.backend = {
      ...(ui.workspace.backend as Props),
      changeMyPassword: async (current: string, next: string) =>
        void changes.push([current, next]),
    };
    (
      ui.buttons.find((b) => b.text === "Change password")!.props
        .onClick as () => void
    )();
    expect(render()).toContain('<dialog aria-label="Change password">');
    const input = (label: string) => {
      const { type, autoComplete, minLength, maxLength, required } =
        ui.fields.get(label)!;
      return { type, autoComplete, minLength, maxLength, required };
    };
    expect(input("Current password")).toEqual({
      type: "password",
      autoComplete: "current-password",
      minLength: undefined,
      maxLength: undefined,
      required: true,
    });
    for (const label of ["New password", "Confirm new password"])
      expect(input(label)).toEqual({
        type: "password",
        autoComplete: "new-password",
        minLength: 15,
        maxLength: 128,
        required: true,
      });
    const submit = (next: string, confirm: string) => {
      const data = new FormData();
      data.set("currentPassword", "the old one");
      data.set("newPassword", next);
      data.set("confirmPassword", confirm);
      return (
        ui.forms.get("Change password")!.onSubmit as (
          d: FormData,
        ) => Promise<void>
      )(data);
    };
    await submit("a long unusual phrase", "a long unusual phrasE");
    expect(changes).toEqual([]);
    await submit("a long unusual phrase", "a long unusual phrase");
    expect(changes).toEqual([["the old one", "a long unusual phrase"]]);
    const after = render();
    expect(after).not.toContain("<dialog");
    expect(after).toContain(
      '<p role="status" class="set-hint">Password changed. Alerts are off on every device, this one included; turn them on again under Alerts on this device.</p>',
    );
  });

  it("re-reads whether this device is alerted after a password change, so the switch cannot read on once the change turned alerts off", async () => {
    push.supported = true;
    push.held = true;
    ui.honourEffectDeps = true;
    ui.workspace.backend = {
      ...(ui.workspace.backend as Props),
      pushPublicKey: async () => "public-key",
      // The server forgets the user's alerted devices as it changes the password.
      changeMyPassword: async () => void (push.held = false),
    };
    render(h(Settings));
    expect(alertsSwitch(await runEffects())).toBe("true");

    (
      ui.buttons.find((b) => b.text === "Change password")!.props
        .onClick as () => void
    )();
    render();
    const data = new FormData();
    data.set("currentPassword", "the old one");
    data.set("newPassword", "a long unusual phrase");
    data.set("confirmPassword", "a long unusual phrase");
    await (
      ui.forms.get("Change password")!.onSubmit as (
        d: FormData,
      ) => Promise<void>
    )(data);

    render();
    expect(alertsSwitch(await runEffects())).toBe("false");
  });

  describe("a refusal that names a field", () => {
    const HINT = "At least 15 characters; common passwords are refused.";
    const FIELDS = {
      "Current password": "",
      "New password": HINT,
      "Confirm new password": "",
    };

    function openDialog(refuse?: string) {
      ui.workspace.backend = {
        ...(ui.workspace.backend as Props),
        changeMyPassword: async () => {
          if (refuse) throw new Error(refuse);
        },
      };
      render(h(Settings));
      (
        ui.buttons.find((b) => b.text === "Change password")!.props
          .onClick as () => void
      )();
      return render();
    }

    function submit(current: string, next: string, confirm = next) {
      const data = new FormData();
      data.set("currentPassword", current);
      data.set("newPassword", next);
      data.set("confirmPassword", confirm);
      return (
        ui.forms.get("Change password")!.onSubmit as (
          d: FormData,
        ) => Promise<void>
      )(data);
    }

    // The field marked invalid, and the one alert, which names it.
    function expectOnly(label: keyof typeof FIELDS, message: string) {
      const html = render();
      for (const [other, hint] of Object.entries(FIELDS))
        expect(fieldFacts(html, other)).toEqual(
          other === label
            ? { invalid: true, description: `${hint} ${message}`.trim() }
            : { invalid: false, description: hint },
        );
      expect(dialogAlerts(html)).toEqual([message]);
    }

    it.each([
      [CURRENT_PASSWORD_WRONG, "Current password"],
      [PASSWORD_UNCHANGED, "New password"],
      [PASSWORD_LENGTH_MESSAGE, "New password"],
      [PASSWORD_COMMON_MESSAGE, "New password"],
    ] as const)(
      "marks one field and says the refusal once: %s",
      async (message, label) => {
        openDialog(message);

        await submit("the old one", "a long unusual phrase");

        expectOnly(label, message);
      },
    );

    it("marks the confirmation when it differs, before asking the server", async () => {
      openDialog();

      await submit(
        "the old one",
        "a long unusual phrase",
        "a long unusual phrasE",
      );

      expectOnly("Confirm new password", PASSWORDS_DIFFER);
    });

    it("keeps one mark: it moves to the next refusal's field, and goes when the next refusal names no field", async () => {
      const refuseNextWith = (message: string) => {
        ui.workspace.backend = {
          ...(ui.workspace.backend as Props),
          changeMyPassword: async () => {
            throw new Error(message);
          },
        };
        render();
      };
      openDialog();

      refuseNextWith(CURRENT_PASSWORD_WRONG);
      await submit("the old one", "a long unusual phrase");
      expectOnly("Current password", CURRENT_PASSWORD_WRONG);

      refuseNextWith(PASSWORD_UNCHANGED);
      await submit("the old one", "the old one");
      expectOnly("New password", PASSWORD_UNCHANGED);

      refuseNextWith(SIGN_IN_PAUSED);
      await expect(submit("the old one", "a long phrase")).rejects.toThrow(
        SIGN_IN_PAUSED,
      );
      const html = render();
      for (const label of Object.keys(FIELDS))
        expect(fieldFacts(html, label).invalid).toBe(false);
      expect(dialogAlerts(html)).toEqual([]);
    });

    it("leaves a refusal that names no field to the form's own alert", async () => {
      const html = openDialog(SIGN_IN_PAUSED);

      await expect(
        submit("the old one", "a long unusual phrase"),
      ).rejects.toThrow(SIGN_IN_PAUSED);

      for (const label of Object.keys(FIELDS))
        expect(fieldFacts(render(), label).invalid).toBe(false);
      expect(dialogAlerts(render())).toEqual([]);
      expect(html).toContain("Change password");
    });
  });

  it("offers no password change offline", () => {
    ui.workspace.connected = false;
    const html = render(h(Settings));
    expect(html).toContain("Reconnect to change your password.");
    expect(
      ui.buttons.find((b) => b.text === "Change password")!.props.disabled,
    ).toBe(true);
  });

  it("says the digest's hour in the records time zone, and a device on another offset", () => {
    // Nobody's device keeps the Line Islands' UTC+14.
    const zone = "Pacific/Kiritimati";
    ui.workspace.snapshot = withRecords(s, { timeZone: zoneView(zone) });
    const html = render(h(Settings));
    expect(html).toContain(
      `once a day at about 08:00 ${zoneLabel(zone)}, the records time zone.`,
    );
    expect(html).toContain(`Emails judge dates in ${zoneLabel(zone)};`);
    expect(html).not.toContain("Alert emails run only on a live install.");
  });

  it("says alert emails run only on a live install in the demo", () => {
    ui.workspace.snapshot = withRecords(s, {
      timeZone: zoneView("Pacific/Kiritimati"),
    });
    ui.workspace.demo = true;
    const html = render(h(Settings));
    expect(html).toContain("Alert emails run only on a live install.");
    expect(html).not.toContain("Emails judge dates in");
  });

  it("shows when offline access on this device ends", () => {
    s.authenticatedAt = Date.parse("2026-11-03T08:00:00Z");
    const html = render(h(Settings));
    const until = new Date(Date.parse("2026-11-10T08:00:00Z"));
    expect(html).toContain(
      until.toLocaleDateString(undefined, {
        day: "numeric",
        month: "short",
        year: "numeric",
      }),
    );
    expect(html).toContain("(7 days after you signed in)");
  });

  it("counts only this user's entries waiting to sync", () => {
    const entry = (authorId: string) => ({ operation: { authorId } });
    ui.workspace.queue = [entry(s.user.id), entry("someone-else")];
    expect(render(h(Settings))).toContain("1 pending entry");
    ui.workspace.queue = [entry(s.user.id), entry(s.user.id)];
    expect(render()).toContain("2 pending entries");
  });

  it("lists program details from the structured address first", () => {
    s.programs = [
      {
        ...s.programs![0],
        website: "javascript:alert(1)",
        addressDetails: {
          organization: "Demo Air",
          street: "1 Ramp Rd",
          street2: "",
          city: "Town",
          region: "CA",
          postalCode: "94000",
          country: "US",
          contactName: "",
          email: "",
          phone: "+1 415 555 0100",
          confirmed: true,
        },
      },
    ];
    const html = render(h(Settings));
    expect(html).toContain(
      '<span class="set-line">Demo Air</span><span class="set-line">1 Ramp Rd</span><span class="set-line">Town, CA, 94000</span><span class="set-line">US</span>',
    );
    expect(html).toContain(
      '<span class="set-line">Demo coordinator</span><span class="set-line">operations@example.test</span><span class="set-line">+1 415 555 0100</span>',
    );
    expect(html).toContain("No website recorded");
    s.programs = [{ ...s.programs[0], addressDetails: undefined }];
    expect(render()).toContain('<span class="set-line">Demo airfield</span>');
  });

  it("exports program records and backups as dated CSV files", () => {
    render(h(Settings));
    const exports = ui.stubList.filter((x) => x.name === "CsvExportCard");
    for (const card of exports)
      for (const table of ["aircraft", "audit"])
        (card.props.onDownload as (table: string) => void)(table);
    expect(calls.map((c) => c[1])).toEqual([
      "demo-program-aircraft.csv",
      "demo-program-change-log-recent.csv",
      "aircraft-2026-11-04.csv",
      "change-log-recent-2026-11-04.csv",
    ]);
    expect(calls[0][2]).toBe("text/csv;charset=utf-8");
    // Each extract says it is partial, with the change log's real size.
    for (const card of exports) {
      expect(card.props.title).toBe("CSV extract (partial)");
      expect(
        renderToStaticMarkup(h("p", null, card.props.children as never)),
      ).toContain(
        `It is not a backup: work orders, job cards, AD compliance, costs, purchasing and files are not included, and the change log holds only the ${s.audit.length} newest entries this device has.`,
      );
    }
  });

  it("writes the change log's times as ISO 8601 dates a spreadsheet reads", async () => {
    const at = Date.parse("2026-11-04T08:20:35.174Z");
    s.audit = [
      {
        uuid: "row",
        actorId: "demo-admin",
        at,
        action: "user.created",
        entityUuid: "demo-pilot",
      },
    ];
    render(h(Settings));
    const [card] = ui.stubList.filter((x) => x.name === "CsvExportCard");
    (card.props.onDownload as (table: string) => void)("audit");
    const csv = await blobs.get("blob:1")!.text();
    expect(csv).toContain('"2026-11-04T08:20:35.174Z"');
    expect(csv).not.toContain(String(at));
  });

  // ADR-0026: the extract is a file people filter, so a retired board group
  // must not turn up as an administrator or with the permissions it stores.
  it("writes a retired board group in the permission-groups extract as granting nothing", async () => {
    s.groups = [
      {
        id: "rb2",
        name: "Board administrators",
        programUuid: "demo-program",
        aircraftIds: [],
        permissions: ["read", "flight", "resolve"],
        board: true,
        programAdmin: true,
      },
    ];
    render(h(Settings));
    const cards = ui.stubList.filter((x) => x.name === "CsvExportCard");
    const system = cards[cards.length - 1];
    (system.props.onDownload as (table: string) => void)("groups");
    const csv = await blobs.get("blob:1")!.text();
    expect(csv).toContain("Retired board group: no access");
    expect(csv).toContain('"[]"');
    expect(csv).not.toContain("resolve");
    expect(csv).not.toContain("programAdmin");
  });

  describe("the default labor rate", () => {
    const click = (text: string) =>
      (ui.buttons.find((b) => b.text === text)!.props.onClick as () => void)();
    const buttonProps = (text: string) =>
      ui.buttons.find((b) => b.text === text)?.props;
    const saveRate = (typed: string) => {
      const data = new FormData();
      data.set("rate", typed);
      return (ui.forms.get("Save")!.onSubmit as (d: FormData) => Promise<void>)(
        data,
      );
    };

    it("shows the rate as text with a Change rate button and no field", () => {
      const html = render(h(Settings));
      expect(html).toContain('<p class="set-empty">No default rate set.</p>');
      // The records caveat stays: a changed rate must not rewrite old entries.
      expect(html).toContain(
        "Existing entries keep the rate they were recorded with.",
      );
      expect(buttonProps("Change rate")).toBeDefined();
      expect(ui.fields.has("Rate per hour (USD)")).toBe(false);
      s.costs = [
        { kind: "settings", programUuid: "demo-program", laborRateCents: 8550 },
      ] as Snapshot["costs"];
      expect(render()).toContain(
        '<p class="set-rate"><strong>$85.50</strong> per hour</p>',
      );
    });

    it("opens the field in place and saves the typed rate once", async () => {
      s.costs = [
        { kind: "settings", programUuid: "demo-program", laborRateCents: 8550 },
      ] as Snapshot["costs"];
      render(h(Settings));
      click("Change rate");
      render();
      const field = ui.fields.get("Rate per hour (USD)")!;
      expect(field.defaultValue).toBe("85.50");
      expect(buttonProps("Change rate")).toBeUndefined();
      await saveRate("90.25");
      expect(calls).toEqual([
        ["costs", { action: "settings.laborRate", laborRateCents: 9025 }],
      ]);
      // Saved: the form is gone. The browser spec pins where focus goes.
      render();
      expect(ui.fields.has("Rate per hour (USD)")).toBe(false);
    });

    it("discards what was typed on Close: nothing is sent and the next opening starts from the saved rate", () => {
      s.costs = [
        { kind: "settings", programUuid: "demo-program", laborRateCents: 8550 },
      ] as Snapshot["costs"];
      render(h(Settings));
      click("Change rate");
      render();
      click("Close");
      render();
      expect(calls).toEqual([]);
      expect(ui.fields.has("Rate per hour (USD)")).toBe(false);
      click("Change rate");
      render();
      expect(ui.fields.get("Rate per hour (USD)")!.defaultValue).toBe("85.50");
    });

    it("offers no change offline", () => {
      render(h(Settings));
      ui.workspace.online = false;
      render();
      expect(buttonProps("Change rate")?.disabled).toBe(true);
    });
  });

  it("puts each expiring date's status beside its name, with no badge column", () => {
    s.expiringItems = [
      expiringItem("Hull insurance", "2026-10-01"),
      expiringItem("Registration", "2027-06-01"),
    ];
    const html = render(h(Settings));
    expect(expiringTitles(html)).toEqual([
      "Hull insurance·Expired",
      "Registration·Current",
    ]);
    expect(html).not.toContain("ds-list-badge");
  });

  it("explains the deployment's expiring dates but not a program's", () => {
    const html = render(h(Settings));
    expect(html.match(/Only system administrators see them/g)).toHaveLength(1);
    expect(html).not.toContain("Insurance, registration and other renewals");
  });

  it("reports the newest off-site backup or why it cannot", async () => {
    expect(render(h(Settings))).toContain("Checking off-site backups…");
    const html = await runEffects();
    // Backups run only when started by hand (.github/workflows/backup.yml).
    expect(html).toContain(
      "Each backup run uploads a copy of all records and files",
    );
    expect(html).not.toMatch(/nightly|every night/i);
    expect(html).toContain("Last off-site backup 1 hour ago.");
    expect(html).toContain("<dd>3.0 MB</dd>");
    expect(html).toContain("<dd>None yet</dd>");
    expect(html).toContain("Your alert email is off");
    latestCopy = async () => {
      throw Error("Down");
    };
    ui.states.clear();
    render();
    expect(await runEffects()).toContain(
      "Could not load the off-site backup status.",
    );
    ui.workspace.connected = false;
    ui.states.clear();
    expect(render()).toContain("Reconnect to see the off-site backup status.");
    ui.workspace.demo = true;
    expect(render()).toContain(
      "Off-site backups run only on the production deployment.",
    );
  });
});

function zoneView(zone: string) {
  return {
    zone,
    source: "stored" as const,
    confirmed: true,
    damaged: false,
    changes: [],
    moreChanges: false,
  };
}
