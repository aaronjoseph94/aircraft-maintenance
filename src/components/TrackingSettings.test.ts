/**
 * Responsibility: Pins Settings → System → Flight tracking: who sees it, its
 *   pill and "This month" line, the four fields and nothing else, the saved
 *   key's hint, the budget's range and comma refusals, what a save sends (the
 *   one dollar figure as cap and as budget in the provider's unit, the saved
 *   prices unchanged), the key-first order, and a key that went through when
 *   the settings did not.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/TrackingSettings.tsx, react-dom/server,
 *   src/data/demo.ts (seed), src/domain (tracking, trackingTypes, rejection,
 *   readings, monthlyCap).
 *
 * Server rendering keeps no state, so a react mock keeps useState values in
 * call order and the JSX runtime mock collects each control's props by its
 * name: a test renders, acts through those props, and renders again.
 */
// @vitest-environment node
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ConvexError } from "convex/values";
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import type { Backend } from "../data/backend";
import { demoSnapshot } from "../data/demo";
import { MAX_MONTHLY_CAP_USD } from "../domain/monthlyCap";
import { DECIMAL_COMMA_MESSAGE } from "../domain/readings";
import { STALE_RECORD_MESSAGE } from "../domain/rejection";
import {
  DEFAULT_TRACKING_SETTINGS,
  TRACKING_PROVIDERS,
} from "../domain/tracking";
import type { TrackingPrices, TrackingStatus } from "../domain/trackingTypes";
import {
  TrackingSettings,
  budgetProblem,
  saveTrackingForm,
  type TrackingForm,
} from "./TrackingSettings";

type Props = {
  name?: string;
  onChange?: (event: { target: Record<string, unknown> }) => void;
  onSubmit?: (event: { preventDefault: () => void }) => void;
  placeholder?: string;
  disabled?: boolean;
  children?: unknown;
};

const hooks = vi.hoisted(() => ({
  states: [] as unknown[],
  next: 0,
  controls: new Map<string, unknown>(),
  formKey: undefined as unknown,
  workspace: {} as Record<string, unknown>,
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
  };
});
// Tests compile JSX for development, so the form's controls are seen in
// jsxDEV, with the key React was given for the form component.
vi.mock("react/jsx-dev-runtime", async (original) => {
  const runtime = await original<typeof import("react/jsx-dev-runtime")>();
  const jsxDEV = (type: unknown, props: Props, key: unknown, ...rest: []) => {
    if (type === "form") hooks.controls.set("form", props);
    if (type === "button") hooks.controls.set("button", props);
    if (type === "input" || type === "select")
      hooks.controls.set(String(props.name), props);
    if (typeof type === "function" && type.name === "SettingsForm")
      hooks.formKey = key;
    return (runtime.jsxDEV as (...args: unknown[]) => unknown)(
      type,
      props,
      key,
      ...rest,
    );
  };
  return { ...runtime, jsxDEV };
});
vi.mock("../data/store", () => ({
  useWorkspace: (select?: (state: unknown) => unknown) =>
    select ? select(hooks.workspace) : hooks.workspace,
}));

// Built at run time so no literal looks like a credential to a secret
// scanner.
const KEY = "placeholder-key-" + "0123456789";
const NAMES = ["enabled", "provider", "key", "monthlyBudgetUsd"];
// What the client throws for a server error it has no words for.
const SERVER_FAILURE = new Error(
  "[CONVEX M(trackingSettings:saveSettings)] Server Error",
);
const ALERT = /<p [^>]*role="alert"[^>]*>([^<]*)</g;
const SAVED = "Flight tracking settings saved.";
const HINT = "Plan fees aren't counted; pick a plan that fits the budget.";
const KEY_SAVED = "The key was saved, but the settings were not.";
const KEY_SAVED_ADVICE = `${KEY_SAVED} Check the connection and access, then save again.`;

type Calls = Pick<Backend, "updateTrackingKey" | "saveTrackingSettings">;
let backend: { [Call in keyof Calls]: Mock<Calls[Call]> };

function status(over: Partial<TrackingStatus> = {}): TrackingStatus {
  return {
    ...DEFAULT_TRACKING_SETTINGS,
    configured: false,
    spent: 0,
    spentUsd: 0,
    nearCap: false,
    month: "2026-12",
    unit: "usd",
    ...over,
  };
}

/** The airnav plan: credits, so the budget is not the dollar figure. */
function credits(over: Partial<TrackingStatus> = {}): TrackingStatus {
  return status({
    provider: "airnav",
    unit: "credits",
    monthlyBudget: 4166,
    ...over,
  });
}

/** Saved prices that are dearer than the list for every provider. */
function dearerThanList(): TrackingStatus["prices"] {
  const dearer = (listed: TrackingPrices): TrackingPrices => ({
    ...listed,
    position: listed.position + 1,
    ...(listed.usdPerCredit && { usdPerCredit: listed.usdPerCredit * 2 }),
  });
  const { prices } = DEFAULT_TRACKING_SETTINGS;
  return {
    flightaware: dearer(prices.flightaware),
    airnav: dearer(prices.airnav),
    flightradar24: dearer(prices.flightradar24),
  };
}

function render(
  tracking?: { status?: TrackingStatus },
  options: { admin?: boolean; demo?: boolean; online?: boolean } = {},
) {
  const { admin = true, demo = false, online = true } = options;
  const s = demoSnapshot();
  const user = admin ? s.user : s.members.find((m) => !m.isAdmin)!;
  const snapshot = {
    ...s,
    user,
    tracking: tracking && { ...tracking, positions: [] },
  };
  hooks.workspace = { snapshot, backend, online, connected: true, demo };
  hooks.next = 0;
  return renderToStaticMarkup(h(TrackingSettings));
}

// Renders as a first visit: no state is kept from an earlier render.
function fresh(...args: Parameters<typeof render>) {
  hooks.states = [];
  return render(...args);
}

/**
 * What assistive technology is given for the budget field, read from the
 * markup: its label, the text of each element its aria-describedby names,
 * and its aria-invalid and aria-required.
 */
function budgetWiring(html: string) {
  const input = html.match(/<input[^>]*name="monthlyBudgetUsd"[^>]*>/)![0];
  const attr = (tag: string, name: string) =>
    tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1];
  const quote = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const unescape = (text?: string) => text?.replaceAll("&#x27;", "'");
  const textOf = (pattern: string) =>
    unescape(html.match(new RegExp(pattern))?.[1]);
  const id = quote(attr(input, "id")!);
  const refs = (attr(input, "aria-describedby") ?? "")
    .split(" ")
    .filter(Boolean);
  return {
    name: textOf(`<label for="${id}">([^<]*)</label>`),
    description: refs.map((ref) => textOf(`id="${quote(ref)}"[^>]*>([^<]*)<`)),
    invalid: attr(input, "aria-invalid"),
    required: attr(input, "aria-required"),
  };
}

const alerts = (html: string) => [...html.matchAll(ALERT)].map((m) => m[1]);
const control = (name: string) => hooks.controls.get(name) as Props;
const type = (name: string, value: string) =>
  control(name).onChange!({ target: { value } });
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

async function submit() {
  control("form").onSubmit!({ preventDefault: () => undefined });
  await flush();
}

beforeEach(() => {
  hooks.states = [];
  hooks.controls = new Map();
  hooks.formKey = undefined;
  backend = {
    updateTrackingKey: vi.fn<Calls["updateTrackingKey"]>(async () => null),
    saveTrackingSettings: vi.fn<Calls["saveTrackingSettings"]>(
      async () => null,
    ),
  };
  hooks.workspace = {};
});

describe("the panel", () => {
  it("shows only a system administrator whose snapshot carries the status", () => {
    expect(render(undefined)).toBe("");
    expect(render({ status: status() }, { admin: false })).toBe("");
    expect(render({})).toBe("");
  });

  it("says off, needs a key, or on, and the month's spend against the budget", () => {
    expect(render({ status: status() })).toContain(">Off<");
    expect(render({ status: status({ enabled: true }) })).toContain(
      ">Needs a key<",
    );
    const on = render({
      status: status({ enabled: true, configured: true, spentUsd: 12.5 }),
    });
    expect(on).toContain(">On<");
    expect(on).toContain("This month: $12.50 of $50.00");
  });

  it("measures the month against the cap the administrator set", () => {
    const html = render({
      status: status({ monthlyCapUsd: 120, monthlyBudget: 120 }),
    });
    expect(html).toContain("This month: $0.00 of $120.00");
    const credit = render({ status: credits({ monthlyCapUsd: 50 }) });
    expect(credit).toContain("This month: $0.00 of $50.00");
  });

  it("measures a budget saved under the cap by the budget, so saving it unchanged raises nothing", () => {
    const old = status({ monthlyBudget: 30 });
    expect(fresh({ status: old })).toContain("This month: $0.00 of $30.00");
    expect(control("monthlyBudgetUsd")).toMatchObject({ value: "30" });
    const oldCredits = credits({ monthlyBudget: 2000 });
    expect(fresh({ status: oldCredits })).toContain("of $24.00");
    expect(control("monthlyBudgetUsd")).toMatchObject({ value: "24" });
  });

  it("warns at 80% of the budget", () => {
    expect(render({ status: status({ nearCap: true }) })).toContain(
      "80% of this month&#x27;s tracking budget is used.",
    );
  });

  it("says the demo drops a key it checks", () => {
    expect(render({ status: status() }, { demo: true })).toContain(
      "The demo checks a key and then drops it",
    );
    expect(render({ status: status() })).not.toContain("The demo checks");
  });
});

describe("the form", () => {
  it("has the four fields and no price table or provider rows", () => {
    const html = render({ status: status({ configured: true }) });
    expect(NAMES.every((name) => hooks.controls.has(name))).toBe(true);
    for (const label of [
      "Tracking on",
      "Provider",
      "API key",
      "Monthly budget (US dollars)",
      "Save tracking settings",
    ])
      expect(html).toContain(label);
    expect(html).not.toMatch(/Update .* key/);
    expect(html).not.toContain("Prices");
    expect(html).not.toContain("plans and sign-up");
    const inputs = [...html.matchAll(/<input [^>]*name="([^"]+)"/g)];
    expect(inputs.map((m) => m[1])).toEqual([
      "enabled",
      "key",
      "monthlyBudgetUsd",
    ]);
  });

  it("starts the budget at the cap, whatever the provider's unit", () => {
    fresh({ status: status({ monthlyCapUsd: 75.5, monthlyBudget: 75.5 }) });
    expect(control("monthlyBudgetUsd")).toMatchObject({ value: "75.5" });
    fresh({ status: credits() });
    expect(control("monthlyBudgetUsd")).toMatchObject({ value: "50" });
  });

  it("shows a stored amount as plain digits, never as an exponent", () => {
    fresh({ status: status({ monthlyCapUsd: 1e-7, monthlyBudget: 1e-7 }) });
    const { value } = control("monthlyBudgetUsd") as { value: string };
    expect(value).not.toMatch(/e/i);
    expect(value).toBe("0");
  });

  it("hints that a key is saved for the saved provider only, never showing it", () => {
    const hint = "Saved. Leave blank to keep it.";
    expect(render({ status: status({ configured: true }) })).toContain(hint);
    expect(render({ status: status({ configured: false }) })).not.toContain(
      hint,
    );
    control("provider").onChange!({ target: { value: "airnav" } });
    expect(render({ status: status({ configured: true }) })).not.toContain(
      hint,
    );
    expect(control("key")).toMatchObject({ value: "" });
    expect(render({ status: status({ configured: true }) })).not.toMatch(
      /enc:v\d/,
    );
  });

  it("cannot be sent while offline", () => {
    render({ status: status() }, { online: false });
    expect(control("button").disabled).toBe(true);
    render({ status: status() });
    expect(control("button").disabled).toBe(false);
  });
});

describe("the budget field's range", () => {
  it.each(["0.01", "1", ".5", "75.5", "200", " 50 ", "5.", "12.30", "1.14"])(
    "accepts %j",
    (entered) => expect(budgetProblem(entered)).toBe(""),
  );

  it.each(["0.001", "0.005", "12.345", "1.005", "0.0000001"])(
    "refuses %j, a fraction of a cent, in whole-cent words",
    (entered) =>
      expect(budgetProblem(entered)).toBe(
        "Enter the monthly budget in whole cents, as in 12.34.",
      ),
  );

  it.each(["", "  ", "0", "0.00", "-1", "200.01", "201", "abc", "$50", "NaN"])(
    "refuses %j with the range message",
    (entered) =>
      expect(budgetProblem(entered)).toBe(
        "Enter a monthly budget over $0 and up to $200.",
      ),
  );

  it("names the largest cap from the domain's constant", () => {
    expect(MAX_MONTHLY_CAP_USD).toBe(200);
  });

  it("refuses a comma in the fork's words, never reading 2,5 as 25", () => {
    for (const entered of ["2,5", "1,000", "45,50"])
      expect(budgetProblem(entered)).toBe(DECIMAL_COMMA_MESSAGE);
    expect(budgetProblem("1e2")).toBe(
      "Type the number in plain digits, as in 2342.5.",
    );
  });
});

describe("the budget field's refusal", () => {
  const budget = () =>
    control("monthlyBudgetUsd") as Props & Record<string, unknown>;

  it("says nothing while the figure is typed, whatever it is", () => {
    render({ status: status() });
    for (const typed of ["2", "25", "250", "", "7,5"]) {
      type("monthlyBudgetUsd", typed);
      const html = render({ status: status() });
      expect(alerts(html)).toEqual([]);
      expect(budget()["aria-invalid"]).toBeUndefined();
    }
  });

  it("refuses on submit, sends nothing, and shows the refusal as an error alert", async () => {
    render({ status: status() });
    type("key", KEY);
    type("monthlyBudgetUsd", "250");
    render({ status: status() });
    await submit();
    const html = render({ status: status() });
    expect(alerts(html)).toEqual([
      "Enter a monthly budget over $0 and up to $200.",
    ]);
    expect(html).toMatch(/<p [^>]*role="alert" class="error"/);
    expect(backend.saveTrackingSettings).not.toHaveBeenCalled();
    expect(backend.updateTrackingKey).not.toHaveBeenCalled();
  });

  it("words a comma on submit in the fork's number-entry words", async () => {
    render({ status: status() });
    type("monthlyBudgetUsd", "7,5");
    render({ status: status() });
    await submit();
    expect(alerts(render({ status: status() }))).toEqual([
      DECIMAL_COMMA_MESSAGE,
    ]);
  });

  it("gives the field its name and the hint as description, and adds the refusal to both once refused", async () => {
    const before = budgetWiring(render({ status: status() }));
    expect(before).toEqual({
      name: "Monthly budget (US dollars)",
      description: [HINT],
      invalid: undefined,
      required: "true",
    });
    type("monthlyBudgetUsd", "250");
    render({ status: status() });
    await submit();
    expect(budgetWiring(render({ status: status() }))).toEqual({
      name: "Monthly budget (US dollars)",
      description: [HINT, "Enter a monthly budget over $0 and up to $200."],
      invalid: "true",
      required: "true",
    });
  });

  it("withdraws the refusal as soon as the figure is edited", async () => {
    render({ status: status() });
    type("monthlyBudgetUsd", "250");
    render({ status: status() });
    await submit();
    expect(alerts(render({ status: status() }))).toHaveLength(1);
    type("monthlyBudgetUsd", "25");
    const html = render({ status: status() });
    expect(alerts(html)).toEqual([]);
    expect(budgetWiring(html)).toMatchObject({ description: [HINT] });
    expect(budget()["aria-invalid"]).toBeUndefined();
  });
});

describe("saving from the form", () => {
  it("sends one dollar figure as cap and budget, the saved prices unchanged, and says saved", async () => {
    const saved = status({ version: 4, configured: true });
    render({ status: saved });
    type("monthlyBudgetUsd", "75.5");
    render({ status: saved });
    await submit();
    expect(backend.updateTrackingKey).not.toHaveBeenCalled();
    expect(backend.saveTrackingSettings).toHaveBeenCalledWith({
      enabled: false,
      provider: "flightaware",
      monthlyCapUsd: 75.5,
      monthlyBudget: 75.5,
      prices: saved.prices,
      version: 4,
    });
    expect(render({ status: saved })).toContain(
      "Flight tracking settings saved.",
    );
  });

  it("sends the saved prices back exactly as stored, when they are not the list prices", async () => {
    const stored = dearerThanList();
    expect(stored).not.toEqual(DEFAULT_TRACKING_SETTINGS.prices);
    const saved = status({ version: 4, prices: stored });
    render({ status: saved });
    type("monthlyBudgetUsd", "75.5");
    render({ status: saved });
    await submit();
    const [sent] = backend.saveTrackingSettings.mock.calls[0];
    expect(sent.prices).toEqual(stored);
  });

  it("takes the saved notice away when the next save is refused beside the field", async () => {
    const saved = status();
    render({ status: saved });
    await submit();
    expect(render({ status: saved })).toContain(SAVED);
    type("monthlyBudgetUsd", "250");
    render({ status: saved });
    await submit();
    const html = render({ status: saved });
    expect(html).not.toContain(SAVED);
    expect(alerts(html)).toEqual([
      "Enter a monthly budget over $0 and up to $200.",
    ]);
  });

  it("takes the saved notice away when the next save fails", async () => {
    const saved = status();
    render({ status: saved });
    await submit();
    expect(render({ status: saved })).toContain(SAVED);
    backend.saveTrackingSettings.mockRejectedValueOnce(
      new ConvexError("Administrator permission required."),
    );
    await submit();
    const html = render({ status: saved });
    expect(html).not.toContain(SAVED);
    expect(alerts(html)).toEqual(["Administrator permission required."]);
  });

  it("sends every provider's saved prices on a provider change, and counts credits at the saved rate", async () => {
    const stored = dearerThanList();
    const saved = status({ version: 2, prices: stored });
    render({ status: saved });
    control("provider").onChange!({ target: { value: "airnav" } });
    render({ status: saved });
    await submit();
    const [sent] = backend.saveTrackingSettings.mock.calls[0];
    for (const provider of TRACKING_PROVIDERS)
      expect(sent.prices[provider]).toEqual(stored[provider]);
    // $50 at the saved $0.024 a credit, not the list $0.012 (4166).
    expect(sent).toMatchObject({ provider: "airnav", monthlyBudget: 2083 });
  });

  it("keeps the dollar figure when the provider changes, as that provider's whole credits", async () => {
    render({ status: status({ version: 2 }) });
    control("provider").onChange!({ target: { value: "airnav" } });
    render({ status: status({ version: 2 }) });
    await submit();
    expect(backend.saveTrackingSettings).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: "airnav",
        monthlyCapUsd: 50,
        monthlyBudget: 4166,
      }),
    );
  });

  it("saves the key first, trimmed, then the settings one version later", async () => {
    const saved = status({ version: 7 });
    render({ status: saved });
    type("key", `  ${KEY}\n`);
    render({ status: saved });
    await submit();
    expect(backend.updateTrackingKey).toHaveBeenCalledWith({
      provider: "flightaware",
      key: KEY,
      version: 7,
    });
    expect(backend.saveTrackingSettings).toHaveBeenCalledWith(
      expect.objectContaining({ version: 8 }),
    );
    const order = [
      backend.updateTrackingKey.mock.invocationCallOrder[0],
      backend.saveTrackingSettings.mock.invocationCallOrder[0],
    ];
    expect(order[0]).toBeLessThan(order[1]);
  });

  it("keeps the settings unsaved when the key is refused", async () => {
    backend.updateTrackingKey.mockRejectedValue(
      new ConvexError("Enter the provider's API key: 16 to 256 letters."),
    );
    render({ status: status() });
    type("key", KEY);
    render({ status: status() });
    await submit();
    expect(backend.saveTrackingSettings).not.toHaveBeenCalled();
    const html = render({ status: status() });
    expect(alerts(html)).toEqual([
      "Enter the provider&#x27;s API key: 16 to 256 letters.",
    ]);
    expect(control("key")).toMatchObject({ value: KEY });
  });

  it("shows the settings error, the key as saved and the draft when only the settings fail, and does not send the key again", async () => {
    const saved = status({ version: 3 });
    backend.saveTrackingSettings.mockRejectedValueOnce(SERVER_FAILURE);
    render({ status: saved });
    type("key", KEY);
    type("monthlyBudgetUsd", "90");
    render({ status: saved });
    await submit();
    const failed = render({ status: saved });
    expect(alerts(failed)).toEqual([KEY_SAVED_ADVICE]);
    expect(failed).toContain("Saved. Leave blank to keep it.");
    expect(control("key")).toMatchObject({ value: "" });
    expect(control("monthlyBudgetUsd")).toMatchObject({ value: "90" });

    await submit();
    expect(backend.updateTrackingKey).toHaveBeenCalledTimes(1);
    expect(backend.saveTrackingSettings).toHaveBeenCalledTimes(2);
    expect(backend.saveTrackingSettings).toHaveBeenLastCalledWith(
      expect.objectContaining({ version: 4, monthlyCapUsd: 90 }),
    );
    expect(render({ status: saved })).toContain(
      "Flight tracking settings saved.",
    );
  });

  it("says the key was saved before the server's words, and leaves the key field empty and hinted", async () => {
    const saved = status({ version: 3 });
    backend.saveTrackingSettings.mockRejectedValueOnce(
      new ConvexError("The monthly tracking budget can't be more than $50."),
    );
    render({ status: saved });
    type("key", KEY);
    render({ status: saved });
    await submit();
    const html = render({ status: saved });
    expect(alerts(html)).toEqual([
      `${KEY_SAVED} The monthly tracking budget can&#x27;t be more than $50.`,
    ]);
    expect(html).toContain("Saved. Leave blank to keep it.");
    expect(control("key")).toMatchObject({ value: "" });
  });

  it("shows the server's refusal as it is worded", async () => {
    backend.saveTrackingSettings.mockRejectedValueOnce(
      new ConvexError("Administrator permission required."),
    );
    render({ status: status() });
    await submit();
    expect(alerts(render({ status: status() }))).toEqual([
      "Administrator permission required.",
    ]);
  });

  it("reloads the form after a stale save and says the record changed", async () => {
    backend.saveTrackingSettings.mockRejectedValueOnce(
      new ConvexError(STALE_RECORD_MESSAGE),
    );
    render({ status: status() });
    const first = hooks.formKey;
    await submit();
    const html = render({ status: status() });
    expect(hooks.formKey).not.toBe(first);
    expect(html).toContain(STALE_RECORD_MESSAGE);
    expect(alerts(html)).toEqual([]);
  });

  it("reloads after a stale save that followed a key save, and still says the key was saved", async () => {
    backend.saveTrackingSettings.mockRejectedValueOnce(
      new ConvexError(STALE_RECORD_MESSAGE),
    );
    render({ status: status() });
    const first = hooks.formKey;
    type("key", KEY);
    render({ status: status() });
    await submit();
    const html = render({ status: status() });
    expect(hooks.formKey).not.toBe(first);
    expect(html).toContain(`${KEY_SAVED} ${STALE_RECORD_MESSAGE}`);
  });
});

describe("saveTrackingForm", () => {
  const form: TrackingForm = {
    enabled: true,
    provider: "flightaware",
    key: "",
    budget: "50",
  };
  const save = (over: Partial<TrackingForm>, from = status(), version = 1) =>
    saveTrackingForm(backend, from, { ...form, ...over }, version);

  it("derives the budget from the cap in each provider's unit", async () => {
    const budgets: [TrackingForm["provider"], string, number][] = [
      ["flightaware", "75.5", 75.5],
      ["airnav", "50", 4166],
      ["flightradar24", "50", 166_666],
      // 1.14 / 0.012 is 94.99999999999999: 95 credits cost exactly $1.14.
      ["airnav", "1.14", 95],
      ["airnav", "200", 16_666],
    ];
    for (const [provider, budget, expected] of budgets) {
      backend.saveTrackingSettings.mockClear();
      await save({ provider, budget });
      expect(backend.saveTrackingSettings).toHaveBeenCalledWith(
        expect.objectContaining({
          monthlyCapUsd: Number(budget),
          monthlyBudget: expected,
        }),
      );
    }
  });

  it("sends nothing, not even the key, for a budget out of range", async () => {
    const outcome = await save({ key: KEY, budget: "201" });
    expect(outcome).toEqual({
      version: 1,
      error: "Enter a monthly budget over $0 and up to $200.",
    });
    expect(backend.updateTrackingKey).not.toHaveBeenCalled();
    expect(backend.saveTrackingSettings).not.toHaveBeenCalled();
  });

  it("sends nothing, not even the key, for a budget with a fraction of a cent", async () => {
    const outcome = await save({ key: KEY, budget: "0.001" });
    expect(outcome.error).toBe(
      "Enter the monthly budget in whole cents, as in 12.34.",
    );
    expect(backend.updateTrackingKey).not.toHaveBeenCalled();
    expect(backend.saveTrackingSettings).not.toHaveBeenCalled();
  });

  it("sends nothing when a credit's price is missing, the key included", async () => {
    const { airnav } = status().prices;
    const unpriced = status({
      prices: {
        ...status().prices,
        airnav: { ...airnav, usdPerCredit: undefined },
      },
    });
    const outcome = await save({ provider: "airnav", key: KEY }, unpriced);
    expect(outcome.error).toBe("Enter the dollars one tracking credit costs.");
    expect(backend.updateTrackingKey).not.toHaveBeenCalled();
    expect(backend.saveTrackingSettings).not.toHaveBeenCalled();
  });

  it("moves the version on by one for the key and one for the settings", async () => {
    expect(await save({ key: KEY })).toEqual({
      version: 3,
      keyProvider: "flightaware",
      error: "",
    });
    expect(await save({})).toEqual({ version: 2, error: "" });
  });

  it("reports the key as saved when the settings then fail, with advice when the server gave no words", async () => {
    backend.saveTrackingSettings.mockRejectedValueOnce(SERVER_FAILURE);
    const outcome = await save({ key: KEY });
    expect(outcome).toMatchObject({ version: 2, keyProvider: "flightaware" });
    expect(outcome.error).toBe(KEY_SAVED_ADVICE);
  });

  it("reports the key as saved before the server's words, whatever they are", async () => {
    const refusals = [
      "The monthly tracking budget can't be more than $50.",
      "Administrator permission required.",
      "Change the billing unit at the start of a month; this provider already has spend this month.",
    ];
    for (const words of refusals) {
      backend.saveTrackingSettings.mockRejectedValueOnce(
        new ConvexError(words),
      );
      const outcome = await save({ key: KEY });
      expect(outcome.error).toBe(`${KEY_SAVED} ${words}`);
      expect(outcome.stale).toBe(false);
    }
  });

  it("gives the server's words as they are when no key had been saved", async () => {
    backend.saveTrackingSettings.mockRejectedValueOnce(
      new ConvexError("Administrator permission required."),
    );
    expect(await save({})).toMatchObject({
      error: "Administrator permission required.",
      stale: false,
    });
  });

  it("marks a stale save, with or without a key saved first", async () => {
    backend.saveTrackingSettings.mockRejectedValueOnce(
      new ConvexError(STALE_RECORD_MESSAGE),
    );
    expect(await save({})).toMatchObject({
      error: STALE_RECORD_MESSAGE,
      stale: true,
    });
    backend.saveTrackingSettings.mockRejectedValueOnce(
      new ConvexError(STALE_RECORD_MESSAGE),
    );
    expect(await save({ key: KEY })).toMatchObject({
      error: `${KEY_SAVED} ${STALE_RECORD_MESSAGE}`,
      stale: true,
    });
  });

  it("never puts the key in what it returns", async () => {
    backend.updateTrackingKey.mockRejectedValue(SERVER_FAILURE);
    const outcome = await save({ key: KEY });
    expect(JSON.stringify(outcome)).not.toContain(KEY);
    expect(outcome.error).toBe(
      "Unable to save tracking settings. Check the key, connection and access.",
    );
  });
});
