/**
 * Responsibility: Pins how an overlay stays on screen while it closes: it is
 *   mounted, inert and hidden from assistive technology until its root's own
 *   animation ends, after 400ms if none does, and not at all under reduced
 *   motion; reopening during the exit starts a fresh overlay.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/presence.ts, src/styles/tokens.css (the exit
 *   lengths the fallback must outlast), node:fs, node:path.
 *
 * Server rendering keeps no state, so a react mock keeps the hook's state
 * and effects: a test mounts the hook, acts, and reads what the next render
 * returned, as the browser would.
 */
// @vitest-environment node
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { AnimationEvent } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { usePresence, type Presence } from "./presence";

type Effect = { deps?: readonly unknown[]; cleanup?: () => void };
type Pending = {
  index: number;
  deps?: readonly unknown[];
  run: () => void | (() => void);
};

const host = vi.hoisted(() => ({
  slots: [] as unknown[],
  effects: [] as Effect[],
  pending: [] as Pending[],
  cursor: 0,
  effectCursor: 0,
  rendering: false,
  dirty: false,
  setCalls: 0,
  rerun: () => {},
}));
vi.mock("react", async (importOriginal) => {
  const react = await importOriginal<typeof import("react")>();
  return {
    ...react,
    useState: (initial: unknown) => {
      const index = host.cursor++;
      if (!(index in host.slots)) host.slots[index] = initial;
      const set = (next: unknown) => {
        host.setCalls++;
        if (Object.is(host.slots[index], next)) return;
        host.slots[index] = next;
        if (host.rendering) host.dirty = true;
        else host.rerun();
      };
      return [host.slots[index], set];
    },
    // React's rule: an effect with dependencies runs again only when one
    // changed since the component's last render.
    useEffect: (run: Pending["run"], deps?: readonly unknown[]) => {
      const index = host.effectCursor++;
      const before = host.effects[index]?.deps;
      const same = before && deps?.every((dep, i) => Object.is(dep, before[i]));
      if (!same) host.pending.push({ index, deps, run });
    },
  };
});

const EXIT_FALLBACK_MS = 400;
const MAX_RENDER_PASSES = 10;
const reduced = (matches: boolean) =>
  vi.stubGlobal("window", {
    matchMedia: (query: string) => ({
      matches: matches && query.includes("prefers-reduced-motion"),
    }),
  });

// A component, so the hook is called as React calls it; the harness renders
// it as a function and reads what it returns.
function Probe(props: { open: boolean }): Presence {
  return usePresence(props.open);
}

// Renders again while the render itself changed state, as React does.
function renderPasses(open: boolean): Presence {
  let result: Presence | undefined;
  for (let pass = 0; pass < MAX_RENDER_PASSES; pass++) {
    Object.assign(host, {
      cursor: 0,
      effectCursor: 0,
      pending: [],
      dirty: false,
      rendering: true,
    });
    result = Probe({ open });
    host.rendering = false;
    if (!host.dirty) break;
  }
  if (!result) throw new Error("The probe did not render.");
  return result;
}

// Runs the effects the final render asked for, after the cleanup of the ones
// they replace.
function flushEffects() {
  const todo = host.pending;
  host.pending = [];
  for (const { index, deps, run } of todo) {
    host.effects[index]?.cleanup?.();
    const cleanup = run();
    host.effects[index] = {
      deps,
      cleanup: typeof cleanup === "function" ? cleanup : undefined,
    };
  }
}

function mount(initiallyOpen: boolean) {
  let open = initiallyOpen;
  let latest: Presence;
  const render = () => {
    latest = renderPasses(open);
    flushEffects();
  };
  host.rerun = render;
  render();
  return {
    get presence() {
      return latest;
    },
    reopen: (next: boolean) => {
      open = next;
      render();
    },
  };
}

const root = {};
const child = {};
// What React hands onAnimationEnd: the animated element, and the root that
// carries the handler.
const ended = (target: object, animationName = "fade-out") =>
  ({
    target,
    currentTarget: root,
    animationName,
  }) as unknown as AnimationEvent<HTMLElement>;

beforeEach(() => {
  Object.assign(host, { slots: [], effects: [], pending: [], setCalls: 0 });
  vi.useFakeTimers();
  reduced(false);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("usePresence", () => {
  it("is mounted, and not closing, while it is open", () => {
    const { presence } = mount(true);
    expect(presence).toMatchObject({ mounted: true, closing: false });
    expect(presence.exitProps.inert).toBe(false);
    expect(presence.exitProps["aria-hidden"]).toBeUndefined();
  });

  it("renders nothing for an overlay that has never been open", () => {
    expect(mount(false).presence).toMatchObject({
      mounted: false,
      closing: false,
    });
  });

  it("closes inert and hidden, and unmounts on the root's own animationend", () => {
    const overlay = mount(true);
    overlay.reopen(false);
    expect(overlay.presence).toMatchObject({ mounted: true, closing: true });
    expect(overlay.presence.exitProps.inert).toBe(true);
    expect(overlay.presence.exitProps["aria-hidden"]).toBe(true);
    overlay.presence.exitProps.onAnimationEnd(ended(root));
    expect(overlay.presence).toMatchObject({ mounted: false, closing: false });
  });

  it("stays mounted when only a child's animation ends", () => {
    const overlay = mount(true);
    overlay.reopen(false);
    overlay.presence.exitProps.onAnimationEnd(ended(child));
    expect(overlay.presence).toMatchObject({ mounted: true, closing: true });
  });

  // Under load the enter animation's end can be delivered after the exit has
  // begun; it must not end the exit.
  it("stays mounted when the enter animation ends during the exit", () => {
    const overlay = mount(true);
    overlay.reopen(false);
    overlay.presence.exitProps.onAnimationEnd(ended(root, "fade"));
    expect(overlay.presence).toMatchObject({ mounted: true, closing: true });
  });

  // React keeps even a no-op state update queued, and replayed after the
  // update that starts the exit it can end that exit in the same frame.
  it("sets no state when an animation ends while it is open", () => {
    const overlay = mount(true);
    host.setCalls = 0;
    overlay.presence.exitProps.onAnimationEnd(ended(root));
    expect(host.setCalls).toBe(0);
  });

  it("unmounts after 400ms when no animation ends", () => {
    const overlay = mount(true);
    overlay.reopen(false);
    vi.advanceTimersByTime(EXIT_FALLBACK_MS - 1);
    expect(overlay.presence.mounted).toBe(true);
    vi.advanceTimersByTime(1);
    expect(overlay.presence).toMatchObject({ mounted: false, closing: false });
  });

  it("unmounts in the same render under reduced motion, with no timer", () => {
    reduced(true);
    const overlay = mount(true);
    overlay.reopen(false);
    expect(overlay.presence).toMatchObject({ mounted: false, closing: false });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("opens afresh when reopened during the exit, and drops the old timer", () => {
    const overlay = mount(true);
    expect(overlay.presence.generation).toBe(0);
    overlay.reopen(false);
    expect(overlay.presence.generation).toBe(0);
    overlay.reopen(true);
    expect(overlay.presence).toMatchObject({
      mounted: true,
      closing: false,
      generation: 1,
    });
    expect(vi.getTimerCount()).toBe(0);
  });
});

it("waits longer than the longest exit before it gives up on animationend", () => {
  const longest = Math.max(...["dur-exit", "dur-exit-fast"].map(exitSeconds));
  expect(EXIT_FALLBACK_MS).toBeGreaterThan(longest * 1000);
});

function exitSeconds(name: string): number {
  const css = readFileSync(
    join(import.meta.dirname, "../styles/tokens.css"),
    "utf8",
  );
  const value = css.match(new RegExp(`--${name}:\\s*([\\d.]+)s`))?.[1];
  if (!value) throw new Error(`tokens.css does not define --${name}.`);
  return Number.parseFloat(value);
}
