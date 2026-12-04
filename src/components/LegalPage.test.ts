/**
 * Responsibility: Pins the in-app legal page's failed load: it says the text
 *   could not be loaded, and Try again asks the backend again and shows the
 *   answer.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/LegalTextView.tsx (LegalPage),
 *   react-dom/server, src/domain/legalTexts.ts (type).
 *
 * Server rendering keeps no state and runs no effects, so a react mock keeps
 * useState values in call order and collects the effects whose dependencies
 * changed, and the JSX runtime mock captures the Try again button: a test
 * renders, runs the effects, clicks, and renders again.
 */
// @vitest-environment node
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import type { LegalKind, PublishedLegalText } from "../domain/legalTexts";
import { LegalPage } from "./LegalTextView";

type Props = Record<string, unknown>;

const ui = vi.hoisted(() => ({
  states: [] as unknown[],
  next: 0,
  effects: [] as (() => unknown)[],
  buttons: new Map<string, Props>(),
  workspace: {} as Props,
}));
vi.mock("react", async (importOriginal) => {
  const react = await importOriginal<typeof import("react")>();
  return {
    ...react,
    useState: (initial: unknown) => {
      const slot = ui.next++;
      if (!(slot in ui.states)) ui.states[slot] = initial;
      const set = (update: unknown) => {
        ui.states[slot] =
          typeof update === "function" ? update(ui.states[slot]) : update;
      };
      return [ui.states[slot], set];
    },
    // An effect runs again only when its dependencies change, as in React,
    // so Try again is pinned to the dependency it changes.
    useEffect: (effect: () => unknown, deps: unknown[]) => {
      const slot = ui.next++;
      const before = ui.states[slot] as unknown[] | undefined;
      ui.states[slot] = deps;
      if (!before || deps.some((dep, n) => !Object.is(dep, before[n])))
        ui.effects.push(effect);
    },
  };
});
vi.mock("react/jsx-dev-runtime", async (importOriginal) => {
  const runtime =
    await importOriginal<typeof import("react/jsx-dev-runtime")>();
  return {
    ...runtime,
    jsxDEV: (...args: Parameters<typeof runtime.jsxDEV>) => {
      const [type, props] = args;
      if (type === "button")
        ui.buttons.set(String((props as Props).children), props as Props);
      return runtime.jsxDEV(...args);
    },
  };
});
vi.mock("../data/store", () => ({
  useWorkspace: (select?: (state: Props) => unknown) =>
    select ? select(ui.workspace) : ui.workspace,
}));

const TERMS: PublishedLegalText = {
  version: 2,
  text: "Use the records with care.",
  savedAt: Date.UTC(2026, 1, 4, 12),
};
const NOT_LOADED = "The current version could not be loaded.";

let answers: (PublishedLegalText | Error)[];
let asked: LegalKind[];

beforeEach(() => {
  ui.states = [];
  asked = [];
  answers = [new Error("Connection lost"), TERMS];
  ui.workspace = {
    online: true,
    connected: true,
    demo: false,
    snapshot: null,
    backend: {
      legalText: async (kind: LegalKind) => {
        asked.push(kind);
        const answer = answers.shift()!;
        if (answer instanceof Error) throw answer;
        return answer;
      },
    },
  };
});

function render() {
  ui.next = 0;
  ui.effects = [];
  ui.buttons.clear();
  return renderToStaticMarkup(h(LegalPage, { kind: "termsOfUse" }));
}

// Runs the effects the last render collected, lets their loads answer, and
// renders again.
async function settle() {
  for (const effect of ui.effects) effect();
  await new Promise((resolve) => setTimeout(resolve, 0));
  return render();
}

it("offers Try again after a failed load, and Try again loads the text", async () => {
  render();
  const failed = await settle();
  expect(failed).toContain(NOT_LOADED);
  expect(failed).not.toContain("has not published");
  expect(asked).toEqual(["termsOfUse"]);
  (ui.buttons.get("Try again")!.onClick as () => void)();
  expect(render()).toContain("Loading the current version…");
  const loaded = await settle();
  expect(asked).toEqual(["termsOfUse", "termsOfUse"]);
  expect(loaded).toContain("Use the records with care.");
  expect(loaded).not.toContain(NOT_LOADED);
});
