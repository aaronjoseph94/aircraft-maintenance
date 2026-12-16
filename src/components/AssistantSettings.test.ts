/**
 * Responsibility: Pins Settings → AI → Ask AI: who sees it, the demo's
 *   notice in place of the form, the pill and the month's spend, the form's
 *   fields (a model list of only the chosen provider's models, prices that
 *   follow the model, the address and its notice for Other), the refusals
 *   of a cap or price out of range, what a save sends, and a key that is
 *   never shown, trimmed, sent once and gone from the page once it saves or
 *   the dialog closes, that its button waits while the form holds an
 *   unsaved change, so no key is sealed for a provider or address the form
 *   has not saved, and that only a system administrator's device reads the
 *   settings status.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/AssistantSettings.tsx, react-dom/server,
 *   src/data/demo.ts (seed), src/domain (assistantProviders,
 *   assistantSettings), convex/values.
 *
 * Server rendering keeps no state, so a react mock keeps useState values in
 * call order and the JSX runtime mock collects each control's props by its
 * name: a test renders, acts through those props, and renders again. It runs
 * no effects either; a test of what the block asks the server turns them on.
 */
// @vitest-environment node
import { readFileSync } from "node:fs";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ConvexError } from "convex/values";
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import type { Backend } from "../data/backend";
import { demoSnapshot } from "../data/demo";
import { ASSISTANT_PROVIDERS } from "../domain/assistantProviders";
import {
  DEFAULT_ASSISTANT_SETTINGS,
  type AssistantStatus,
} from "../domain/assistantSettings";
import { AssistantSettings } from "./AssistantSettings";
import { DEMO_KEYS_UNAVAILABLE } from "./demoNotice";

type Props = {
  name?: string;
  type?: string;
  onChange?: (event: { target: Record<string, unknown> }) => void;
  onSubmit?: (event: { preventDefault: () => void }) => void;
  onClick?: () => void;
  onClose?: () => void;
  "aria-label"?: string;
  title?: string;
  children?: unknown;
};

const hooks = vi.hoisted(() => ({
  states: [] as unknown[],
  next: 0,
  controls: new Map<string, unknown>(),
  workspace: {} as Record<string, unknown>,
  runEffects: false,
}));
vi.mock("react", async (importOriginal) => {
  const react = await importOriginal<typeof import("react")>();
  return {
    ...react,
    useEffect: (effect: () => void) => {
      if (hooks.runEffects) effect();
    },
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
// Tests compile JSX for development, so each control is seen in jsxDEV.
vi.mock("react/jsx-dev-runtime", async (original) => {
  const runtime = await original<typeof import("react/jsx-dev-runtime")>();
  const jsxDEV = (type: unknown, props: Props, key: unknown, ...rest: []) => {
    if (type === "form")
      hooks.controls.set(`form ${props["aria-label"]}`, props);
    if (type === "button" && props["aria-label"])
      hooks.controls.set(`button ${props["aria-label"]}`, props);
    if (type === "input" || type === "select")
      hooks.controls.set(String(props.name), props);
    return (runtime.jsxDEV as (...args: unknown[]) => unknown)(
      type,
      props,
      key,
      ...rest,
    );
  };
  return { ...runtime, jsxDEV };
});
// The real dialog's effects need a DOM; this one keeps its props to close it.
vi.mock("./ui", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./ui")>()),
  Modal: (props: Props) => {
    hooks.controls.set("modal", props);
    return h("dialog", { "aria-label": props.title }, props.children as never);
  },
}));
vi.mock("../data/store", () => ({
  useWorkspace: (select?: (state: unknown) => unknown) =>
    select ? select(hooks.workspace) : hooks.workspace,
}));

// Built at run time so no literal looks like a credential to a secret
// scanner.
const KEY = "placeholder-key-" + "0123456789";
const CAP_MESSAGE = "Enter a monthly cap from $0 to $200.";
const PRICE_MESSAGE =
  "Enter a price per million tokens above $0 and at most $1000.";
const STALE =
  "This record was changed by someone else. Review the differences.";
const SERVER_FAILURE = new Error(
  "[CONVEX A(assistantSettings:replaceKey)] Server Error",
);
const KEY_NOTICE = "Changing the provider means entering its key again.";
const SAVE_FIRST =
  "Save the settings first. A key is sealed for the provider and API address as saved.";
const ADDRESS_NOTICE =
  "Questions and record details are sent to this address. Use only a provider your organization has an agreement with.";
const PRICE_LABEL = "Input $ per million tokens";
const ALERT = /<p [^>]*role="alert"[^>]*>([^<]*)</g;

type Calls = Pick<
  Backend,
  "assistantStatus" | "saveAssistantSettings" | "updateAssistantKey"
>;
let backend: { [Call in keyof Calls]: Mock<Calls[Call]> };

function status(over: Partial<AssistantStatus> = {}): AssistantStatus {
  return {
    settings: DEFAULT_ASSISTANT_SETTINGS,
    configured: false,
    spentUsd: 0,
    nearCap: false,
    month: "2026-12",
    ...over,
  };
}

function render(
  loaded?: AssistantStatus,
  options: { admin?: boolean; demo?: boolean; online?: boolean } = {},
) {
  const { admin = true, demo = false, online = true } = options;
  const s = demoSnapshot();
  const user = admin ? s.user : s.members.find((m) => !m.isAdmin)!;
  hooks.workspace = {
    snapshot: { ...s, user },
    backend,
    online,
    connected: true,
    demo,
  };
  if (loaded && !hooks.states.length) hooks.states = [loaded];
  hooks.next = 0;
  return renderToStaticMarkup(h(AssistantSettings));
}

const control = (name: string) => hooks.controls.get(name) as Props;
// Acting renders again, so the handlers a test calls next see what it did.
const choose = (name: string, value: string) => {
  control(name).onChange!({ target: { value } });
  render();
};
const alerts = (html: string) => [...html.matchAll(ALERT)].map((m) => m[1]);
const optionsOf = (html: string, name: string) => {
  const select = html.match(
    new RegExp(`<select[^>]*name="${name}".*?</select>`),
  );
  return [...(select?.[0].matchAll(/<option[^>]*value="([^"]*)"/g) ?? [])].map(
    (m) => m[1],
  );
};
const valueOf = (html: string, name: string) =>
  html.match(new RegExp(`<input[^>]*name="${name}"[^>]*value="([^"]*)"`))?.[1];
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

async function submit(form: string) {
  control(`form ${form}`).onSubmit!({ preventDefault: () => undefined });
  await flush();
}

beforeEach(() => {
  hooks.states = [];
  hooks.controls = new Map();
  hooks.workspace = {};
  hooks.runEffects = false;
  backend = {
    assistantStatus: vi.fn<Calls["assistantStatus"]>(async () => status()),
    saveAssistantSettings: vi.fn<Calls["saveAssistantSettings"]>(
      async () => null,
    ),
    updateAssistantKey: vi.fn<Calls["updateAssistantKey"]>(async () => null),
  };
});

describe("the panel", () => {
  it("renders nothing for anyone but a system administrator", () => {
    expect(render(status(), { admin: false })).toBe("");
    hooks.states = [];
    expect(render(status(), { admin: false, demo: true })).toBe("");
  });

  it("says Loading until the status arrives, then its pill and the month", () => {
    expect(render()).toContain("Loading Ask AI settings…");
    hooks.states = [];
    expect(render(status())).toContain(">Off<");
    hooks.states = [];
    const html = render(
      status({
        settings: { ...DEFAULT_ASSISTANT_SETTINGS, enabled: true },
        configured: true,
        spentUsd: 1.5,
      }),
    );
    expect(html).toContain(">On<");
    expect(html).toContain("This month: $1.50 of $25.00");
  });

  it("says Needs a key while on without one, and warns near the cap", () => {
    const enabled = { ...DEFAULT_ASSISTANT_SETTINGS, enabled: true };
    const html = render(status({ settings: enabled, nearCap: true }));
    expect(html).toContain(">Needs a key<");
    expect(html).toMatch(
      /ds-tone-warn"><div class="ds-notice-body">80% of this month&#x27;s Ask AI budget is used\.</,
    );
  });

  it("does not announce the near-cap warning as an alert: it stands until the month turns", () => {
    const enabled = { ...DEFAULT_ASSISTANT_SETTINGS, enabled: true };
    const html = render(status({ settings: enabled, nearCap: true }));
    expect(html).toContain("80% of this month");
    expect(html).not.toContain('role="alert"');
    expect(html).not.toContain('role="status"');
  });

  it("shows the demo's notice in place of the form, and no key field", () => {
    const html = render(status(), { demo: true });
    expect(html).toContain(DEMO_KEYS_UNAVAILABLE);
    expect(html).not.toContain("<form");
    expect(html).not.toContain("Update Ask AI key");
    expect(render(status())).not.toContain(DEMO_KEYS_UNAVAILABLE);
  });
});

describe("what the block asks the server", () => {
  it("reads the settings status once for a system administrator", () => {
    hooks.runEffects = true;
    render();
    expect(backend.assistantStatus).toHaveBeenCalledTimes(1);
  });

  it("reads nothing for anyone else, or in the demo", () => {
    hooks.runEffects = true;
    render(undefined, { admin: false });
    render(undefined, { admin: false, demo: true });
    render(undefined, { demo: true });
    expect(backend.assistantStatus).not.toHaveBeenCalled();
  });
});

describe("the form's model and prices", () => {
  it("lists only the chosen provider's models, and saves the listed prices of the one chosen without showing them", async () => {
    const [first, second] = ASSISTANT_PROVIDERS.anthropic.models;
    const html = render(status());
    expect(optionsOf(html, "model")).toEqual(
      ASSISTANT_PROVIDERS.anthropic.models.map((m) => m.id),
    );
    choose("model", second.id);
    expect(render()).not.toContain(PRICE_LABEL);
    await submit("Ask AI settings");
    expect(backend.saveAssistantSettings).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        model: second.id,
        ...second.prices,
      }),
    );
    expect(first.prices).not.toEqual(second.prices);
  });

  it("swaps the list and saves the new provider's list prices when the provider changes", async () => {
    render(status());
    choose("provider", "openai");
    const html = render();
    const openai = ASSISTANT_PROVIDERS.openai.models;
    expect(optionsOf(html, "model")).toEqual(openai.map((m) => m.id));
    expect(html).not.toContain(PRICE_LABEL);
    await submit("Ask AI settings");
    expect(backend.saveAssistantSettings).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        provider: "openai",
        model: openai[0].id,
        ...openai[0].prices,
      }),
    );
  });

  it("asks for the model and an address under Other, with the notice", () => {
    render(status());
    expect(render()).not.toContain(ADDRESS_NOTICE);
    choose("provider", "other");
    const html = render();
    expect(html).toContain(ADDRESS_NOTICE);
    expect(html).not.toContain('<select name="model"');
    expect(valueOf(html, "baseUrl")).toBe("");
    choose("provider", "anthropic");
    expect(render()).not.toContain(ADDRESS_NOTICE);
  });

  it("says a key is needed again only once the provider or address changes", () => {
    expect(render(status())).not.toContain(KEY_NOTICE);
    choose("provider", "openai");
    expect(render()).toContain(KEY_NOTICE);
    choose("provider", "anthropic");
    expect(render()).not.toContain(KEY_NOTICE);
  });
});

describe("the price fields", () => {
  const [listed, other] = ASSISTANT_PROVIDERS.anthropic.models;
  const custom = { inputUsdPerMillion: 7, outputUsdPerMillion: 9 };

  it("are hidden for a listed model at its list price", () => {
    const html = render(status());
    expect(html).not.toContain(PRICE_LABEL);
    expect(html).not.toContain("Output $ per million tokens");
    expect(html).toContain("Monthly cap (US dollars)");
  });

  it("are shown for a model the provider does not list, holding the prices as typed", () => {
    render(status());
    choose("model", "a-model-the-list-lacks");
    const html = render();
    expect(html).toContain(PRICE_LABEL);
    expect(valueOf(html, "inputUsdPerMillion")).toBe(
      String(listed.prices.inputUsdPerMillion),
    );
  });

  it("are shown with the saved values when the saved prices differ from the list", () => {
    const saved = { ...DEFAULT_ASSISTANT_SETTINGS, ...custom, version: 2 };
    const html = render(status({ settings: saved }));
    expect(html).toContain(PRICE_LABEL);
    expect(valueOf(html, "inputUsdPerMillion")).toBe("7");
    expect(valueOf(html, "outputUsdPerMillion")).toBe("9");
  });

  // Characterizes current behaviour: choosing a listed model replaces the
  // typed prices with that model's list prices, and the fields stay until the
  // change is saved, so what is sent is what they show.
  it("stay after another listed model is chosen, showing its list price, and go once saved", async () => {
    const saved = { ...DEFAULT_ASSISTANT_SETTINGS, ...custom, version: 2 };
    render(status({ settings: saved }));
    choose("model", other.id);
    const html = render();
    expect(valueOf(html, "inputUsdPerMillion")).toBe(
      String(other.prices.inputUsdPerMillion),
    );
    await submit("Ask AI settings");
    expect(backend.saveAssistantSettings).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ model: other.id, ...other.prices }),
    );
    hooks.states = [];
    expect(
      render(
        status({
          settings: { ...saved, model: other.id, ...other.prices, version: 3 },
        }),
      ),
    ).not.toContain(PRICE_LABEL);
  });

  it("stay once they have appeared, until the change is saved, showing what will be sent", async () => {
    render(status());
    choose("model", "a-model-the-list-lacks");
    choose("inputUsdPerMillion", "7");
    choose("model", listed.id);
    const html = render();
    expect(html).toContain(PRICE_LABEL);
    expect(valueOf(html, "inputUsdPerMillion")).toBe(
      String(listed.prices.inputUsdPerMillion),
    );
    await submit("Ask AI settings");
    expect(backend.saveAssistantSettings).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ model: listed.id, ...listed.prices }),
    );
  });

  it("send exactly what was stored when a custom saved price is saved untouched", async () => {
    const saved = { ...DEFAULT_ASSISTANT_SETTINGS, ...custom, version: 2 };
    render(status({ settings: saved }));
    await submit("Ask AI settings");
    expect(backend.saveAssistantSettings).toHaveBeenCalledExactlyOnceWith(
      saved,
    );
  });

  it("show a price typed by hand and send exactly it", async () => {
    render(status());
    choose("model", "a-model-the-list-lacks");
    choose("inputUsdPerMillion", "7");
    await submit("Ask AI settings");
    expect(backend.saveAssistantSettings).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        model: "a-model-the-list-lacks",
        inputUsdPerMillion: 7,
      }),
    );
  });
});

describe("saving the settings", () => {
  it("refuses a cap over $200 with the domain's words, and sends nothing", async () => {
    render(status());
    choose("monthlyCapUsd", "201");
    await submit("Ask AI settings");
    expect(alerts(render())).toEqual([CAP_MESSAGE]);
    expect(backend.saveAssistantSettings).not.toHaveBeenCalled();
  });

  it("keeps an emptied cap empty while typing, refuses it on Save, and never sends NaN or 0", async () => {
    render(status());
    choose("monthlyCapUsd", "");
    expect(valueOf(render(), "monthlyCapUsd")).toBe("");
    await submit("Ask AI settings");
    expect(alerts(render())).toEqual([CAP_MESSAGE]);
    expect(valueOf(render(), "monthlyCapUsd")).toBe("");
    expect(backend.saveAssistantSettings).not.toHaveBeenCalled();
    choose("monthlyCapUsd", "30");
    await submit("Ask AI settings");
    expect(backend.saveAssistantSettings).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ monthlyCapUsd: 30 }),
    );
  });

  it("refuses a price of $0 the same way", async () => {
    render(status());
    choose("model", "a-model-the-list-lacks");
    choose("outputUsdPerMillion", "0");
    await submit("Ask AI settings");
    expect(alerts(render())).toEqual([PRICE_MESSAGE]);
    expect(backend.saveAssistantSettings).not.toHaveBeenCalled();
  });

  it("sends the entries once, carrying the version, and says it saved", async () => {
    const saved = { ...DEFAULT_ASSISTANT_SETTINGS, version: 3 };
    render(status({ settings: saved }));
    control("enabled").onChange!({ target: { checked: true } });
    render();
    choose("monthlyCapUsd", "40");
    await submit("Ask AI settings");
    expect(backend.saveAssistantSettings).toHaveBeenCalledExactlyOnceWith({
      ...saved,
      enabled: true,
      monthlyCapUsd: 40,
    });
    expect(render()).toContain("Ask AI settings saved.");
  });

  it("shows the server's refusal as written, or the fallback for a wrapper", async () => {
    render(status());
    backend.saveAssistantSettings.mockRejectedValueOnce(
      new ConvexError("System administrator required."),
    );
    await submit("Ask AI settings");
    expect(alerts(render())).toEqual(["System administrator required."]);
    backend.saveAssistantSettings.mockRejectedValueOnce(SERVER_FAILURE);
    await submit("Ask AI settings");
    expect(alerts(render())).toEqual([
      "Unable to save Ask AI settings. Check connection and access.",
    ]);
  });

  it("reloads on a stale save and says why, as a status", async () => {
    render(status());
    backend.saveAssistantSettings.mockRejectedValueOnce(new ConvexError(STALE));
    await submit("Ask AI settings");
    const html = render();
    expect(html).toContain(`<p role="status">${STALE}</p>`);
    expect(alerts(html)).toEqual([]);
  });

  it("sends nothing for a second submit while the first is on its way", async () => {
    let finish!: () => void;
    backend.saveAssistantSettings.mockReturnValueOnce(
      new Promise((resolve) => (finish = () => resolve(null))),
    );
    render(status());
    const first = submit("Ask AI settings");
    render();
    await submit("Ask AI settings");
    finish();
    await first;
    expect(backend.saveAssistantSettings).toHaveBeenCalledTimes(1);
  });

  it("cannot be saved offline", () => {
    expect(render(status(), { online: false })).toMatch(
      /<button[^>]*disabled=""[^>]*>Save Ask AI settings/,
    );
  });
});

describe("the key", () => {
  const open = () => control("button Update Ask AI key").onClick!();
  const typeKey = (text: string) => choose("key", text);

  it("shows whether one is saved and where to get one, never a value", () => {
    const none = render(status());
    expect(none).toContain("Anthropic key");
    expect(none).toContain(">No key<");
    expect(none).toContain('href="https://console.anthropic.com/"');
    expect(none).toContain('rel="noreferrer"');
    expect(none).not.toContain('name="key"');
    hooks.states = [];
    expect(render(status({ configured: true }))).toContain(">Key saved<");
  });

  it("opens a password field that starts empty and is not auto-filled", () => {
    render(status());
    open();
    const html = render();
    const field = html.match(/<input[^>]*name="key"[^>]*>/)?.[0] ?? "";
    expect(field).toContain('type="password"');
    expect(field).toContain('autoComplete="new-password"');
    expect(field).toContain('value=""');
    expect(html).toContain("Sealed on the server and never shown again.");
  });

  it("sends a trimmed key once, closes, and leaves none on the page", async () => {
    render(status({ settings: { ...DEFAULT_ASSISTANT_SETTINGS, version: 2 } }));
    open();
    render();
    typeKey(`  ${KEY}\n`);
    expect(render()).toContain(`value="  ${KEY}\n"`);
    await submit("New Ask AI key");
    expect(backend.updateAssistantKey).toHaveBeenCalledExactlyOnceWith({
      key: KEY,
      version: 2,
    });
    const closed = render();
    expect(closed).not.toContain(KEY);
    expect(closed).not.toContain('name="key"');
    expect(closed).toContain("Ask AI key saved.");
    open();
    expect(render()).toContain('name="key" value=""');
  });

  it("clears a typed key when the dialog is closed", () => {
    render(status());
    open();
    render();
    typeKey(KEY);
    render();
    control("modal").onClose!();
    expect(render()).not.toContain('name="key"');
    open();
    expect(render()).not.toContain(KEY);
  });

  it("refuses a key the domain refuses, unsent, with its message", async () => {
    render(status());
    open();
    render();
    typeKey("short");
    await submit("New Ask AI key");
    expect(alerts(render())).toEqual([
      "Enter the provider&#x27;s API key: 16 to 512 letters, digits or symbols, without spaces.",
    ]);
    expect(backend.updateAssistantKey).not.toHaveBeenCalled();
  });

  it("never puts the key in a refusal it shows", async () => {
    render(status());
    open();
    render();
    typeKey(KEY);
    backend.updateAssistantKey.mockRejectedValueOnce(
      new Error(`Rejected ${KEY}`),
    );
    await submit("New Ask AI key");
    const html = render();
    expect(alerts(html)).toEqual([
      "Unable to save the key. Check it, the connection and access.",
    ]);
    expect(alerts(html).join()).not.toContain(KEY);
  });

  it("sends nothing for a second submit while the first is on its way", async () => {
    let finish!: () => void;
    backend.updateAssistantKey.mockReturnValueOnce(
      new Promise((resolve) => (finish = () => resolve(null))),
    );
    render(status());
    open();
    render();
    typeKey(KEY);
    const first = submit("New Ask AI key");
    const busy = render();
    expect(busy).toMatch(/<button[^>]*disabled=""[^>]*>Saving…/);
    await submit("New Ask AI key");
    finish();
    await first;
    expect(backend.updateAssistantKey).toHaveBeenCalledTimes(1);
  });

  it("binds the field to what was typed this time, never to the status", () => {
    const source = readFileSync("src/components/AssistantSettings.tsx", "utf8");
    expect(source.match(/<KeyField[^>]*value=\{([^}]*)\}/)?.[1]).toBe(
      "entry.key",
    );
    expect(source.match(/name="key"[\s\S]*?value=\{([^}]*)\}/)?.[1]).toBe(
      "value",
    );
    expect(source).not.toMatch(/defaultValue|localStorage|sessionStorage/);
  });

  it("is disabled offline", () => {
    expect(render(status(), { online: false })).toMatch(
      /<button[^>]*aria-label="Update Ask AI key"[^>]*disabled=""/,
    );
  });
});

describe("the key beside an unsaved change", () => {
  const SECOND_MODEL = ASSISTANT_PROVIDERS.anthropic.models[1].id;
  const keyButton = (html: string) =>
    html.match(/<button[^>]*aria-label="Update Ask AI key"[^>]*>/)?.[0] ?? "";
  const waits = (html: string) =>
    keyButton(html).includes('disabled=""') && html.includes(SAVE_FIRST);
  const enabled = (html: string) =>
    !keyButton(html).includes("disabled") && !html.includes(SAVE_FIRST);

  it("is enabled while the form holds nothing unsaved", () => {
    expect(enabled(render(status()))).toBe(true);
  });

  it.each([
    ["the provider", () => choose("provider", "openai")],
    ["the model", () => choose("model", SECOND_MODEL)],
    ["the cap", () => choose("monthlyCapUsd", "40")],
    [
      "on or off",
      () => {
        control("enabled").onChange!({ target: { checked: true } });
        render();
      },
    ],
  ])("waits once %s is changed, and cannot be opened", (_part, change) => {
    render(status());
    change();
    const html = render();
    expect(waits(html)).toBe(true);
    control("button Update Ask AI key").onClick!();
    expect(render()).not.toContain('name="key"');
  });

  it("waits once the address under Other is changed", () => {
    const other = {
      ...DEFAULT_ASSISTANT_SETTINGS,
      provider: "other" as const,
      model: "any-model",
      baseUrl: "https://api.example.org",
    };
    expect(enabled(render(status({ settings: other })))).toBe(true);
    choose("baseUrl", "https://elsewhere.example.org");
    expect(waits(render())).toBe(true);
  });

  it("is enabled again once the change is discarded", () => {
    render(status());
    choose("provider", "openai");
    expect(waits(render())).toBe(true);
    choose("provider", "anthropic");
    expect(enabled(render())).toBe(true);
  });

  it("is enabled again once the settings are saved and reloaded", async () => {
    render(status());
    choose("provider", "openai");
    await submit("Ask AI settings");
    expect(backend.saveAssistantSettings).toHaveBeenCalledTimes(1);
    hooks.states = [];
    const reloaded = status({
      settings: {
        ...DEFAULT_ASSISTANT_SETTINGS,
        ...ASSISTANT_PROVIDERS.openai.models[0].prices,
        provider: "openai",
        model: ASSISTANT_PROVIDERS.openai.models[0].id,
        version: 1,
      },
    });
    expect(enabled(render(reloaded))).toBe(true);
  });
});
