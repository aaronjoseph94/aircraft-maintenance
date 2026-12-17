/**
 * Responsibility: Pins the AI tool connection blocks of Settings: the demo's
 *   explanation, the endpoint and the program note, the off state with no
 *   Create, the token list's facts and expiry, creating a token that is
 *   shown once and then gone from the page, the store and the device,
 *   confirmed revoking, the offline state, and a switch only a system
 *   administrator sees.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/McpConnections.tsx, react-dom/server,
 *   src/data/demo.ts (seed), src/domain/mcpTokens.
 *
 * Server rendering keeps no state, so a react mock keeps each component's
 * useState values by name and key and records effects, and the JSX runtime
 * mock collects buttons, switches and forms: a test renders, acts through
 * those props, and renders again. Test tokens are built from the prefix and
 * a repeated character, never written out.
 */
// @vitest-environment node
import { createElement as h, type FunctionComponent } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ConvexError } from "convex/values";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { demoSnapshot } from "../data/demo";
import {
  MCP_NEEDS_LIVE_ACCOUNT,
  MCP_OFF_MESSAGE,
  MCP_PROGRAM_SCOPE_NOTE,
  MCP_TOKEN_LIMIT_MESSAGE,
  MCP_TOKEN_PREFIX,
  type McpConnections,
} from "../domain/mcpTokens";
import { STALE_RECORD_MESSAGE } from "../domain/rejection";
import { McpConnectionsBlock, McpSwitchBlock } from "./McpConnections";
import { settingsDateTime } from "./SettingsBlock";

type Props = Record<string, unknown>;

const ui = vi.hoisted(() => ({
  states: new Map<string, unknown[]>(),
  deps: new Map<string, unknown[][]>(),
  frames: [] as { key: string; next: number; nextEffect: number }[],
  rendered: new Set<string>(),
  wrappers: new Map<unknown, Map<unknown, unknown>>(),
  effects: [] as (() => unknown)[],
  buttons: [] as { text: string; props: Props }[],
  switches: new Map<string, Props>(),
  forms: new Map<string, Props>(),
  // The read-only inputs' ref callbacks by value, and the name input's ref.
  fieldRefs: new Map<string, (element: unknown) => void>(),
  nameRef: undefined as { current: unknown } | undefined,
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
    // React's rule: an effect with dependencies runs again only when one
    // changed since the component's last render.
    useEffect: (effect: () => unknown, deps: unknown[]) => {
      const frame = ui.frames[ui.frames.length - 1];
      const slots = ui.deps.get(frame.key) ?? [];
      ui.deps.set(frame.key, slots);
      const before = slots[frame.nextEffect];
      slots[frame.nextEffect++] = deps;
      const same = before && deps.every((dep, i) => Object.is(dep, before[i]));
      if (!same) ui.effects.push(effect);
    },
  };
});
vi.mock("react/jsx-dev-runtime", async (importOriginal) => {
  const runtime =
    await importOriginal<typeof import("react/jsx-dev-runtime")>();
  // One frame per component and key; a component without a key is told apart
  // by its plain props, so two copy fields keep their own "Copied".
  const frameKey = (type: FunctionComponent, props: Props, key: unknown) => {
    const plain = Object.entries(props)
      .filter(([, v]) => typeof v === "string" || typeof v === "boolean")
      .map(([k, v]) => `${k}=${String(v)}`);
    return `${type.name}:${String(key ?? plain.join("|"))}`;
  };
  const tracked = (type: FunctionComponent, props: Props, key: unknown) => {
    const id = frameKey(type, props, key);
    const byId = ui.wrappers.get(type) ?? new Map<unknown, unknown>();
    ui.wrappers.set(type, byId);
    if (!byId.has(id))
      byId.set(id, (own: object) => {
        ui.rendered.add(id);
        ui.frames.push({ key: id, next: 0, nextEffect: 0 });
        try {
          return type(own);
        } finally {
          ui.frames.pop();
        }
      });
    return byId.get(id);
  };
  return {
    ...runtime,
    jsxDEV: (...args: Parameters<typeof runtime.jsxDEV>) => {
      const [type, props] = args;
      const control = props as Props;
      if (type === "button")
        ui.buttons.push({ text: textOf(props).trim(), props: control });
      if (control.role === "switch")
        ui.switches.set(String(control.name), control);
      if (type === "input") collectRef(control);
      if (typeof type === "function")
        args[0] = tracked(type as FunctionComponent, control, args[2]) as never;
      return runtime.jsxDEV(...args);
    },
  };
  function collectRef(input: Props) {
    if (typeof input.ref === "function")
      ui.fieldRefs.set(String(input.value), input.ref as never);
    else if (input.ref) ui.nameRef = input.ref as { current: unknown };
  }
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
vi.mock("./ui", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./ui")>();
  return {
    ...actual,
    AsyncForm: (props: Parameters<typeof actual.AsyncForm>[0]) => {
      ui.forms.set(props.submitLabel ?? "Save", props as never);
      return actual.AsyncForm(props);
    },
  };
});
vi.mock("../data/store", () => {
  const useWorkspace = (select?: (state: Props) => unknown) =>
    select ? select(ui.workspace) : ui.workspace;
  useWorkspace.getState = () => ui.workspace;
  useWorkspace.setState = (next: Props) => Object.assign(ui.workspace, next);
  return { useWorkspace };
});

const NOW = Date.parse("2026-12-06T12:00:00Z");
const DAY = 86_400_000;
const ENDPOINT = "https://records.example.test/mcp";
const TOKEN = MCP_TOKEN_PREFIX + "a".repeat(43);
const SAMPLE_NAME = "Desk assistant";
const COPY_NOTICE = "Copy this token now. It is not shown again.";
const LIVE_TOKEN = {
  id: "t1",
  name: SAMPLE_NAME,
  createdAt: NOW - DAY,
  expiresAt: NOW + 89 * DAY,
};
const OLD_TOKEN = {
  id: "t2",
  name: "Old laptop",
  createdAt: NOW - 100 * DAY,
  expiresAt: NOW - DAY,
  lastUsedAt: NOW - 20 * DAY,
};

let connections: McpConnections;
let switchState: { enabled: boolean; version: number };
let calls: [string, unknown][];
let created: { token: string; endpoint: string | null; expiresAt: number };
let failure: unknown;
const writes: string[] = [];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  ui.states.clear();
  ui.deps.clear();
  writes.length = 0;
  calls = [];
  failure = undefined;
  connections = { enabled: true, endpoint: ENDPOINT, tokens: [] };
  switchState = { enabled: false, version: 4 };
  created = { token: TOKEN, endpoint: ENDPOINT, expiresAt: NOW + 90 * DAY };
  ui.workspace = {
    snapshot: demoSnapshot(),
    online: true,
    connected: true,
    demo: false,
    backend: {
      mcpConnections: async () => connections,
      createMcpToken: async (name: string) => {
        calls.push(["createMcpToken", name]);
        if (failure) throw failure;
        return created;
      },
      revokeMcpToken: async (id: string) => {
        calls.push(["revokeMcpToken", id]);
        if (failure) throw failure;
        return null;
      },
      mcpSettings: async () => switchState,
      saveMcpSettings: async (input: unknown) => {
        calls.push(["saveMcpSettings", input]);
        if (failure) throw failure;
        return null;
      },
    },
  };
  const recorder = {
    setItem: (key: string, value: string) => void writes.push(key + value),
    getItem: () => null,
  };
  vi.stubGlobal("localStorage", recorder);
  vi.stubGlobal("sessionStorage", recorder);
  vi.stubGlobal("history", {
    pushState: (...args: unknown[]) => writes.push(JSON.stringify(args)),
    replaceState: (...args: unknown[]) => writes.push(JSON.stringify(args)),
  });
  vi.stubGlobal("navigator", {
    clipboard: {
      writeText: async (text: string) => void calls.push(["copied", text]),
    },
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function render(element = h(McpConnectionsBlock)) {
  ui.buttons = [];
  ui.effects = [];
  ui.forms.clear();
  ui.switches.clear();
  ui.fieldRefs.clear();
  ui.nameRef = undefined;
  ui.rendered.clear();
  ui.frames = [{ key: "root", next: 0, nextEffect: 0 }];
  const html = renderToStaticMarkup(element);
  for (const key of ui.states.keys())
    if (key !== "root" && !ui.rendered.has(key)) {
      ui.states.delete(key);
      ui.deps.delete(key);
    }
  return html;
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

// Mounts, runs the effects that came due, and renders what they loaded.
async function mount(element = h(McpConnectionsBlock)) {
  render(element);
  for (const effect of ui.effects) effect();
  await settle();
  return render(element);
}

// Runs the effects the last render found due (a reload) and renders again.
async function reloaded(element = h(McpConnectionsBlock)) {
  for (const effect of ui.effects) effect();
  await settle();
  return render(element);
}

function press(text: string) {
  const button = ui.buttons.find((b) => b.text === text);
  if (!button) throw Error(`No button "${text}" among ${buttonNames()}`);
  (button.props.onClick as () => unknown)();
}

const buttonNames = () => ui.buttons.map((b) => b.text).join(", ");

// A stand-in for an input element that notes what was done to it, in order.
function fakeInput() {
  const done: string[] = [];
  return {
    done,
    focus: () => void done.push("focus"),
    select: () => void done.push("select"),
  };
}

const VOID_TAGS = new Set(["input", "br", "img", "hr", "meta", "link"]);
const CONTROL_TAGS = new Set(["button", "input", "select", "textarea", "a"]);
const LIVE_ROLE = /\brole="(?:status|alert|log)"/;

// The controls rendered inside a live region, by tag name. A live region is
// read out whole when anything in it changes, so it may hold text only.
function controlsInLiveRegions(html: string): string[] {
  const tags = html.matchAll(/<(\/?)([a-z][a-z0-9]*)([^>]*)>/g);
  const open: boolean[] = [];
  const found: string[] = [];
  for (const [, closing, name, attrs] of tags) {
    if (closing) {
      open.pop();
      continue;
    }
    if (CONTROL_TAGS.has(name) && open.some(Boolean)) found.push(name);
    if (!VOID_TAGS.has(name) && !attrs.endsWith("/"))
      open.push(LIVE_ROLE.test(attrs));
  }
  return found;
}

async function submitName(name: string) {
  const data = new FormData();
  data.set("name", name);
  await (ui.forms.get("Create token")!.onSubmit as (d: FormData) => unknown)(
    data,
  );
}

describe("McpConnectionsBlock", () => {
  it("explains in the demo that connections need a real account, with no form and no call", async () => {
    ui.workspace.demo = true;
    const html = await mount();
    expect(html).toContain(MCP_NEEDS_LIVE_ACCOUNT);
    expect(html).not.toContain("<form");
    expect(ui.effects).toEqual([]);
    expect(calls).toEqual([]);
  });

  it("shows the endpoint, the program note and the token form when connections are on", async () => {
    const html = await mount();
    expect(html).toContain("AI tool connections (MCP)");
    expect(html).toContain(MCP_PROGRAM_SCOPE_NOTE);
    expect(html).toContain(`value="${ENDPOINT}"`);
    expect(html).toContain("Copy endpoint address");
    expect(html).toContain("Connection name");
    expect(html).toContain('maxLength="60"');
    expect(html).toContain("Works for 90 days");
    expect(html).toContain("Create token");
    expect(html).toContain("No tokens yet.");
  });

  it("says the endpoint is unavailable when the deployment cannot name it", async () => {
    connections = { ...connections, endpoint: null };
    const html = await mount();
    expect(html).toContain("cannot say its endpoint address");
    expect(html).not.toContain("Copy endpoint address");
  });

  it("shows the off message and no Create or endpoint when the switch is off, yet still lists tokens to revoke", async () => {
    connections = { enabled: false, endpoint: ENDPOINT, tokens: [LIVE_TOKEN] };
    const html = await mount();
    expect(html).toContain(
      `${MCP_OFF_MESSAGE} A system administrator can turn them on under Settings → AI.`,
    );
    expect(html).not.toContain("Create token");
    expect(html).not.toContain(ENDPOINT);
    expect(html).toContain(SAMPLE_NAME);
    expect(ui.buttons.map((b) => b.text)).toContain("Revoke…");
  });

  it("lists each token's state, created, last used and expiry, with an expired one marked", async () => {
    connections = { ...connections, tokens: [LIVE_TOKEN, OLD_TOKEN] };
    const html = await mount();
    expect(html).toMatch(/<strong>Desk assistant<\/strong>.*?Active/);
    expect(html).toMatch(/<strong>Old laptop<\/strong>.*?Expired/);
    expect(html).toContain("Last used never");
    expect(html).toContain(
      `<span>Expires ${settingsDateTime(LIVE_TOKEN.expiresAt)}</span>`,
    );
    expect(html).toContain(
      `<span>Expired ${settingsDateTime(OLD_TOKEN.expiresAt)}</span>`,
    );
    expect(html).toContain(
      `<span>Last used ${settingsDateTime(OLD_TOKEN.lastUsedAt)}</span>`,
    );
    expect(html.match(/Revoke…/g)).toHaveLength(2);
  });

  it("asks before revoking: Revoke… shows a named confirm and Cancel, and Cancel changes nothing", async () => {
    connections = { ...connections, tokens: [LIVE_TOKEN] };
    await mount();
    press("Revoke…");
    const html = render();
    expect(ui.buttons.map((b) => b.text)).toEqual(
      expect.arrayContaining([`Revoke ${SAMPLE_NAME}`, "Cancel"]),
    );
    expect(html).toContain(`Revoke ${SAMPLE_NAME}`);
    press("Cancel");
    render();
    expect(ui.buttons.map((b) => b.text)).not.toContain(
      `Revoke ${SAMPLE_NAME}`,
    );
    expect(calls).toEqual([]);
  });

  it("revokes the confirmed token by id and reads the list again", async () => {
    connections = { ...connections, tokens: [LIVE_TOKEN] };
    await mount();
    press("Revoke…");
    render();
    const revoke = ui.buttons.find((b) => b.text === `Revoke ${SAMPLE_NAME}`)!;
    connections = { ...connections, tokens: [] };
    await (revoke.props.onClick as () => Promise<void>)();
    expect(calls).toEqual([["revokeMcpToken", "t1"]]);
    render();
    expect(await reloaded()).toContain("No tokens yet.");
  });

  it("shows why a revoke failed and keeps the token listed", async () => {
    connections = { ...connections, tokens: [LIVE_TOKEN] };
    await mount();
    press("Revoke…");
    render();
    failure = new ConvexError("Token not found.");
    const revoke = ui.buttons.find((b) => b.text === `Revoke ${SAMPLE_NAME}`)!;
    await (revoke.props.onClick as () => Promise<void>)();
    const html = render();
    expect(html).toContain('role="alert"');
    expect(html).toContain("Token not found.");
    expect(html).toContain(SAMPLE_NAME);
  });

  it("turns Create and Revoke off while offline and says to reconnect", async () => {
    connections = { ...connections, tokens: [LIVE_TOKEN] };
    await mount();
    ui.workspace.online = false;
    press("Revoke…");
    const html = render();
    expect(ui.forms.get("Create token")!.disabled).toBe(true);
    const confirm = ui.buttons.find((b) => b.text === `Revoke ${SAMPLE_NAME}`);
    expect(confirm!.props.disabled).toBe(true);
    expect(html).toContain("Reconnect to create or revoke tokens.");
    expect(html).not.toContain(TOKEN);
  });

  it("says to reconnect instead of loading when the device is offline", async () => {
    ui.workspace.connected = false;
    expect(await mount()).toContain("Reconnect to see your tokens.");
  });
});

describe("a new token", () => {
  it("is created under the typed name and shown once, in a read-only field with Copy and the notice", async () => {
    await mount();
    await submitName(SAMPLE_NAME);
    expect(calls).toEqual([["createMcpToken", SAMPLE_NAME]]);
    const html = render();
    expect(html).toContain(COPY_NOTICE);
    expect(html).toMatch(
      new RegExp(`<input[^>]*readOnly[^>]*value="${TOKEN}"`),
    );
    expect(ui.buttons.map((b) => b.text)).toEqual(
      expect.arrayContaining(["Copy token", "Done"]),
    );
  });

  it("can tell a control inside a live region from one beside it", () => {
    const inside = '<div role="status"><p>Hi</p><button>Go</button></div>';
    const beside =
      '<p role="alert">Hi</p><button>Go</button><svg><path d="M0"/></svg>';
    const input = '<div role="status"><label>L</label><input value="x"/></div>';
    expect(controlsInLiveRegions(inside)).toEqual(["button"]);
    expect(controlsInLiveRegions(beside)).toEqual([]);
    expect(controlsInLiveRegions(input)).toEqual(["input"]);
  });

  it("keeps every control out of a live region", async () => {
    await mount();
    await submitName(SAMPLE_NAME);
    const html = render();
    expect(html).toContain(TOKEN);
    expect(controlsInLiveRegions(html)).toEqual([]);
  });

  it("puts focus on the token as it appears, selected, and not on the endpoint", async () => {
    await mount();
    await submitName(SAMPLE_NAME);
    render();
    const token = fakeInput();
    const endpoint = fakeInput();
    ui.fieldRefs.get(TOKEN)!(token);
    ui.fieldRefs.get(ENDPOINT)!(endpoint);
    render();
    for (const effect of ui.effects) effect();
    expect(token.done).toEqual(["focus", "select"]);
    expect(endpoint.done).toEqual([]);
  });

  it("leaves focus alone when Copy is pressed", async () => {
    await mount();
    await submitName(SAMPLE_NAME);
    render();
    const token = fakeInput();
    ui.fieldRefs.get(TOKEN)!(token);
    render();
    for (const effect of ui.effects) effect();
    await (
      ui.buttons.find((b) => b.text === "Copy token")!.props
        .onClick as () => Promise<void>
    )();
    render();
    for (const effect of ui.effects) effect();
    expect(token.done).toEqual(["focus", "select"]);
  });

  it("describes the token by the notice, so the notice is heard with the field", async () => {
    await mount();
    await submitName(SAMPLE_NAME);
    const html = render();
    const input = html.match(new RegExp(`<input[^>]*value="${TOKEN}"[^>]*>`));
    const described = input?.[0].match(/aria-describedby="([^"]+)"/)?.[1];
    expect(described).toBeTruthy();
    expect(html).toContain(`id="${described}"><strong>${COPY_NOTICE}</strong>`);
  });

  it("returns focus to the connection name when Done closes the panel", async () => {
    await mount();
    await submitName(SAMPLE_NAME);
    render();
    const name = fakeInput();
    ui.nameRef!.current = name;
    press("Done");
    expect(name.done).toEqual(["focus"]);
  });

  it("copies the token on Copy and says Copied", async () => {
    await mount();
    await submitName(SAMPLE_NAME);
    render();
    await (
      ui.buttons.find((b) => b.text === "Copy token")!.props
        .onClick as () => Promise<void>
    )();
    expect(calls).toContainEqual(["copied", TOKEN]);
    render();
    expect(ui.buttons.map((b) => b.text)).toContain("Copied");
    expect(ui.buttons.map((b) => b.text)).toContain("Copy endpoint address");
  });

  it("is gone from the page after Done, and was never in the store, the device or the address", async () => {
    await mount();
    await submitName(SAMPLE_NAME);
    expect(render()).toContain(TOKEN);
    press("Done");
    connections = { ...connections, tokens: [LIVE_TOKEN] };
    const after = await reloaded();
    expect(after).not.toContain(TOKEN);
    expect(after).not.toContain("Copy this token now");
    expect(after).toContain(SAMPLE_NAME);
    expect(JSON.stringify(ui.workspace)).not.toContain(MCP_TOKEN_PREFIX);
    expect(writes).toEqual([]);
  });

  it("is dropped with the block: a fresh mount shows no token", async () => {
    await mount();
    await submitName(SAMPLE_NAME);
    expect(render()).toContain(TOKEN);
    ui.states.clear();
    ui.deps.clear();
    expect(await mount()).not.toContain(TOKEN);
  });

  it("shows the server's refusal and no token when a person is at the limit", async () => {
    await mount();
    failure = new ConvexError(MCP_TOKEN_LIMIT_MESSAGE);
    await expect(submitName(SAMPLE_NAME)).rejects.toThrow(
      MCP_TOKEN_LIMIT_MESSAGE,
    );
    expect(render()).not.toContain("Copy this token now");
  });

  it("reads the list again after creating: the new token is listed by name, and its value appears once, in the panel", async () => {
    await mount();
    connections = { ...connections, tokens: [LIVE_TOKEN] };
    await submitName(SAMPLE_NAME);
    render();
    const html = await reloaded();
    expect(html).toContain(`<strong>${SAMPLE_NAME}</strong>`);
    expect(html.split(TOKEN)).toHaveLength(2);
  });
});

describe("McpSwitchBlock", () => {
  const admin = () => h(McpSwitchBlock);

  it("is absent for anyone but a system administrator", async () => {
    const snapshot = demoSnapshot();
    snapshot.user = { ...snapshot.user, isAdmin: false };
    ui.workspace.snapshot = snapshot;
    expect(await mount(admin())).toBe("");
    expect(ui.effects).toEqual([]);
  });

  it("shows the system text and a switch that is off, named for screen readers", async () => {
    const html = await mount(admin());
    expect(html).toContain("MCP connections");
    expect(html).toContain(
      "Lets people connect their own AI tools to read their records. Each tool gets a token that works like its owner.",
    );
    expect(html).toContain("Allow MCP connections");
    expect(html.match(/<input[^>]*name="mcp"[^>]*>/)![0]).not.toContain(
      'checked=""',
    );
  });

  it("is off and disabled until the setting has loaded", async () => {
    const html = render(admin());
    expect(html.match(/<input[^>]*name="mcp"[^>]*>/)![0]).toContain(
      'disabled=""',
    );
  });

  it("saves with the version it loaded, then with the next version", async () => {
    await mount(admin());
    await (ui.switches.get("mcp")!.onChange as (e: object) => Promise<void>)({
      target: { checked: true },
    });
    render(admin());
    await (ui.switches.get("mcp")!.onChange as (e: object) => Promise<void>)({
      target: { checked: false },
    });
    expect(calls).toEqual([
      ["saveMcpSettings", { enabled: true, version: 4 }],
      ["saveMcpSettings", { enabled: false, version: 5 }],
    ]);
  });

  it("reads on after a save and keeps its position when the save is refused", async () => {
    await mount(admin());
    const toggle = ui.switches.get("mcp")!.onChange as (e: object) => unknown;
    await toggle({ target: { checked: true } });
    expect(render(admin())).toMatch(/<input[^>]*name="mcp"[^>]*checked=""/);
    failure = new ConvexError(STALE_RECORD_MESSAGE);
    await toggle({ target: { checked: false } });
    const html = render(admin());
    expect(html).toContain(STALE_RECORD_MESSAGE);
    expect(html).toMatch(/<input[^>]*name="mcp"[^>]*checked=""/);
  });

  it("is disabled in the demo, which says why, and reads nothing", async () => {
    ui.workspace.demo = true;
    const html = await mount(admin());
    expect(html).toContain("Not available in the demo");
    expect(html.match(/<input[^>]*name="mcp"[^>]*>/)![0]).toContain(
      'disabled=""',
    );
    expect(ui.effects).toEqual([]);
  });

  it("says to reconnect and disables the switch offline", async () => {
    await mount(admin());
    ui.workspace.online = false;
    const html = render(admin());
    expect(html).toContain("Reconnect to change this.");
    expect(html.match(/<input[^>]*name="mcp"[^>]*>/)![0]).toContain(
      'disabled=""',
    );
  });
});
