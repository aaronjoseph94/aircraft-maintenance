/**
 * Responsibility: Pins Getting started on the overview and in Settings: no
 *   card before the facts load or offline, each item's state in words, the
 *   count, asking before hiding open items, and hiding or showing it from
 *   Settings against the loaded version.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/GettingStarted.tsx, react-dom/server,
 *   src/data/demo.ts (seed), src/domain (emailSettings, gettingStarted,
 *   rejection).
 *
 * Server rendering keeps no state and runs no effects, so a react mock keeps
 * useState values in call order and collects an effect only when its
 * dependencies changed, as React runs it, and the JSX runtime mock collects
 * each button by its text: a test renders, runs the effects, acts, and
 * renders again. Counting loads therefore counts real reloads.
 */
// @vitest-environment node
import { createElement as h, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { demoSnapshot } from "../data/demo";
import { EMAIL_KEY_UNREADABLE } from "../domain/emailSettings";
import type { ServerGettingStartedFacts } from "../domain/gettingStarted";
import { StaleRecordRejection } from "../domain/rejection";
import { GettingStartedCard, GettingStartedSettings } from "./GettingStarted";

type ButtonProps = {
  onClick?: () => unknown;
  disabled?: boolean;
  children?: ReactNode;
};

const hooks = vi.hoisted(() => ({
  states: [] as unknown[],
  next: 0,
  effects: [] as (() => unknown)[],
  deps: [] as (unknown[] | undefined)[],
  nextEffect: 0,
  buttons: new Map<string, ButtonProps>(),
  workspace: {} as Record<string, unknown>,
  aircraft: undefined as unknown,
}));
vi.mock("react", async (importOriginal) => {
  const react = await importOriginal<typeof import("react")>();
  return {
    ...react,
    useState: (initial: unknown) => {
      const slot = hooks.next++;
      if (!(slot in hooks.states))
        hooks.states[slot] =
          typeof initial === "function" ? initial() : initial;
      const set = (update: unknown) => {
        hooks.states[slot] =
          typeof update === "function" ? update(hooks.states[slot]) : update;
      };
      return [hooks.states[slot], set];
    },
    useEffect: (effect: () => unknown, deps?: unknown[]) => {
      const slot = hooks.nextEffect++;
      const before = hooks.deps[slot];
      const same =
        before && deps && deps.every((d, n) => Object.is(d, before[n]));
      if (same) return;
      hooks.deps[slot] = deps;
      hooks.effects.push(effect);
    },
  };
});
vi.mock("react/jsx-dev-runtime", async (original) => {
  const runtime = await original<typeof import("react/jsx-dev-runtime")>();
  const jsxDEV = (type: unknown, props: ButtonProps, ...rest: unknown[]) => {
    if (type === "button") hooks.buttons.set(textOf(props.children), props);
    return (runtime.jsxDEV as (...args: unknown[]) => unknown)(
      type,
      props,
      ...rest,
    );
  };
  return { ...runtime, jsxDEV };
  function textOf(node: unknown): string {
    if (typeof node === "string" || typeof node === "number")
      return String(node);
    if (Array.isArray(node)) return node.map(textOf).join("");
    return "";
  }
});
// The dialog is a plain element: the real one's effects need a DOM.
vi.mock("./design", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./design")>()),
  Dialog: (props: { title: string; children: ReactNode; footer: ReactNode }) =>
    h("section", { "data-dialog": props.title }, props.children, props.footer),
}));
// A set-up aircraft without building one: the demo's aircraft lack setup
// steps.
vi.mock("../domain/gettingStarted", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../domain/gettingStarted")>();
  return {
    ...actual,
    firstAircraftFact: (s: Parameters<typeof actual.firstAircraftFact>[0]) =>
      hooks.aircraft ?? actual.firstAircraftFact(s),
  };
});
vi.mock("@tanstack/react-router", () => ({
  Link: (props: { to: string; hash?: string; children: ReactNode }) =>
    h("a", { "data-to": props.to, "data-hash": props.hash }, props.children),
}));
vi.mock("../data/store", () => ({
  useWorkspace: (select?: (state: unknown) => unknown) =>
    select ? select(hooks.workspace) : hooks.workspace,
}));

// Five done, two open (the terms of use, the demo's aircraft) and backups
// waiting.
const FACTS: ServerGettingStartedFacts = {
  organization: { done: true, name: "Skyline Aviation" },
  recordsDefaults: { timeZone: "America/Chicago", timeZoneConfirmed: true },
  email: { source: "app", lastTestAccepted: true },
  legal: { privacyNotice: true, termsOfUse: false },
  programCount: 1,
  peopleAssigned: true,
  latestOffsiteCopy: null,
  hidden: false,
  version: 4,
};

let backend: {
  gettingStartedFacts: ReturnType<typeof vi.fn>;
  setGettingStartedHidden: ReturnType<typeof vi.fn>;
};

beforeEach(() => {
  remount();
  hooks.aircraft = undefined;
  backend = {
    gettingStartedFacts: vi.fn(async () => FACTS),
    setGettingStartedHidden: vi.fn(async () => null),
  };
  hooks.workspace = {
    snapshot: demoSnapshot(),
    backend,
    online: true,
    connected: true,
  };
});

// A fresh mount: no state, and every effect runs again.
function remount() {
  hooks.states = [];
  hooks.deps = [];
  hooks.effects = [];
}

function render(component: () => ReactNode) {
  hooks.next = 0;
  hooks.nextEffect = 0;
  hooks.buttons.clear();
  return renderToStaticMarkup(h(component));
}

// Renders, runs the effects (the load), lets their promises settle, and
// renders again.
async function renderLoaded(component: () => ReactNode) {
  render(component);
  // Effects wait from the render that queued them until they run, as in
  // React.
  for (const effect of hooks.effects.splice(0)) effect();
  await flush();
  return render(component);
}

async function flush() {
  for (let n = 0; n < 5; n++) await Promise.resolve();
}

async function click(name: string, component: () => ReactNode) {
  const button = hooks.buttons.get(name);
  if (!button?.onClick) throw new Error(`No button named ${name}`);
  await button.onClick();
  await flush();
  return renderLoaded(component);
}

function text(html: string) {
  return html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
}

describe("GettingStartedCard", () => {
  it("shows no card and no done mark before the facts load or offline", async () => {
    expect(render(GettingStartedCard)).toBe("");
    expect(await renderLoaded(GettingStartedCard)).toContain("Getting started");
    hooks.workspace.connected = false;
    expect(render(GettingStartedCard)).toBe("");
    remount();
    expect(await renderLoaded(GettingStartedCard)).toBe("");
    expect(backend.gettingStartedFacts).toHaveBeenCalledTimes(1);
  });

  it("marks done, open, waiting and unavailable items with distinct text for screen readers", async () => {
    backend.gettingStartedFacts.mockResolvedValue({
      ...FACTS,
      email: "unavailable",
    });
    const shown = text(await renderLoaded(GettingStartedCard));
    expect(shown).toContain("Organization details Skyline Aviation Done");
    expect(shown).toContain(
      "Privacy notice and terms of use Publish the terms of use To do",
    );
    expect(shown).toContain(
      "Off-site backups Waiting for the first copy (your vendor runs it) Waiting",
    );
    expect(shown).toContain("Email sending Not part of the demo Not available");
  });

  it("counts done items over those that apply", async () => {
    expect(text(await renderLoaded(GettingStartedCard))).toContain(
      "5 of 8 done",
    );
    remount();
    backend.gettingStartedFacts.mockResolvedValue({
      ...FACTS,
      email: "unavailable",
    });
    expect(text(await renderLoaded(GettingStartedCard))).toContain(
      "4 of 7 done",
    );
  });

  it("says a saved email key that cannot be read must be entered again", async () => {
    backend.gettingStartedFacts.mockResolvedValue({
      ...FACTS,
      email: { source: "app", lastTestAccepted: false, keyUnreadable: true },
    });
    const html = await renderLoaded(GettingStartedCard);
    expect(text(html)).toContain(
      "Email sending The saved email key cannot be read. Enter it again. To do",
    );
    expect(text(html)).toContain(EMAIL_KEY_UNREADABLE);
  });

  it("asks for a Flight Program first when there is none", async () => {
    backend.gettingStartedFacts.mockResolvedValue({
      ...FACTS,
      programCount: 0,
    });
    hooks.workspace.snapshot = { ...demoSnapshot(), programs: [] };
    expect(text(await renderLoaded(GettingStartedCard))).toContain(
      "First aircraft Create a Flight Program first To do",
    );
  });

  it("asks before hiding while items are open, naming how many", async () => {
    await renderLoaded(GettingStartedCard);
    const asked = await click("Hide", GettingStartedCard);
    expect(text(asked)).not.toContain("Everything is set up.");
    expect(text(asked)).toContain(
      "3 items are not done. You can show this list again in Settings → Organization.",
    );
    expect(backend.setGettingStartedHidden).not.toHaveBeenCalled();
    await click("Hide the list", GettingStartedCard);
    expect(backend.setGettingStartedHidden).toHaveBeenCalledWith({
      hidden: true,
      version: 4,
    });
  });

  it("says everything is set up and hides without asking once it is", async () => {
    hooks.aircraft = {
      programName: "Flight School",
      registration: "N123AB",
      complete: true,
    };
    backend.gettingStartedFacts.mockResolvedValue({
      ...FACTS,
      legal: { privacyNotice: true, termsOfUse: true },
      latestOffsiteCopy: { completedAt: Date.now() },
    });
    const html = text(await renderLoaded(GettingStartedCard));
    expect(html).toContain("Everything is set up.");
    expect(html).toContain("8 of 8 done");
    await click("Hide", GettingStartedCard);
    expect(backend.setGettingStartedHidden).toHaveBeenCalledWith({
      hidden: true,
      version: 4,
    });
  });

  it("names a single open item in the singular when asking", async () => {
    hooks.aircraft = {
      programName: "Flight School",
      registration: "N123AB",
      complete: true,
    };
    backend.gettingStartedFacts.mockResolvedValue({
      ...FACTS,
      legal: { privacyNotice: true, termsOfUse: true },
    });
    await renderLoaded(GettingStartedCard);
    expect(text(await click("Hide", GettingStartedCard))).toContain(
      "1 item is not done.",
    );
  });

  it("says why a hide refused as stale did nothing, and reloads the list for the next try", async () => {
    await renderLoaded(GettingStartedCard);
    backend.setGettingStartedHidden.mockRejectedValue(
      new StaleRecordRejection("gettingStarted", 5),
    );
    backend.gettingStartedFacts.mockResolvedValue({ ...FACTS, version: 5 });
    await click("Hide", GettingStartedCard);
    const html = text(await click("Hide the list", GettingStartedCard));
    expect(html).toContain(
      "Someone else changed this list just now. Check it and try again.",
    );
    expect(backend.gettingStartedFacts).toHaveBeenCalledTimes(2);
    await click("Hide", GettingStartedCard);
    await click("Hide the list", GettingStartedCard);
    expect(backend.setGettingStartedHidden).toHaveBeenLastCalledWith({
      hidden: true,
      version: 5,
    });
  });

  it("stays hidden when the facts cannot be loaded", async () => {
    backend.gettingStartedFacts.mockRejectedValue(new Error("Server down."));
    expect(await renderLoaded(GettingStartedCard)).toBe("");
  });
});

describe("GettingStartedSettings", () => {
  it("says Connect to check setup progress in Settings offline", async () => {
    hooks.workspace.online = false;
    const html = await renderLoaded(GettingStartedSettings);
    expect(html).toContain('id="getting-started"');
    expect(text(html)).toContain("Connect to check setup progress.");
    expect(text(html)).not.toContain("Done");
    expect(backend.gettingStartedFacts).not.toHaveBeenCalled();
  });

  it("always lists the items, and hides or shows them on the overview against the loaded version", async () => {
    const html = text(await renderLoaded(GettingStartedSettings));
    expect(html).toContain("Organization details Skyline Aviation Done");
    await click("Hide from the overview", GettingStartedSettings);
    expect(backend.setGettingStartedHidden).toHaveBeenCalledWith({
      hidden: true,
      version: 4,
    });
    backend.gettingStartedFacts.mockResolvedValue({
      ...FACTS,
      hidden: true,
      version: 5,
    });
    remount();
    const hidden = text(await renderLoaded(GettingStartedSettings));
    expect(hidden).toContain("Organization details Skyline Aviation Done");
    await click("Show on the overview", GettingStartedSettings);
    expect(backend.setGettingStartedHidden).toHaveBeenLastCalledWith({
      hidden: false,
      version: 5,
    });
  });

  it("drops a failed load's error once offline, where it says to connect instead", async () => {
    backend.gettingStartedFacts.mockRejectedValueOnce(
      new Error("Server down."),
    );
    expect(text(await renderLoaded(GettingStartedSettings))).toContain(
      "Server down.",
    );
    hooks.workspace.online = false;
    const offline = text(render(GettingStartedSettings));
    expect(offline).toContain("Connect to check setup progress.");
    expect(offline).not.toContain("Server down.");
  });

  it("offers Try again after a failed load", async () => {
    backend.gettingStartedFacts.mockRejectedValueOnce(new Error("Offline."));
    const html = text(await renderLoaded(GettingStartedSettings));
    expect(html).toContain("Offline.");
    await click("Try again", GettingStartedSettings);
    expect(backend.gettingStartedFacts).toHaveBeenCalledTimes(2);
  });
});
