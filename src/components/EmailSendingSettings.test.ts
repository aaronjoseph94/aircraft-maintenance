/**
 * Responsibility: Pins Settings → System → Email sending: what each source
 *   shows, the unreadable key, which buttons each state offers, the key
 *   field that is never filled in nor kept in state, a stale save that asks
 *   for the key again, turning email off, the test email, the demo and
 *   offline.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/EmailSendingSettings.tsx, react-dom/server,
 *   src/domain (emailSettings, rejection), ./demoNotice.
 *
 * Server rendering keeps no state and runs no effects, so a react mock keeps
 * useState values in call order and collects effects, the JSX runtime mock
 * collects each button's handler by its name, and the form is captured: a
 * test renders, runs the effects, acts, and renders again.
 */
// @vitest-environment node
import { createElement as h, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  EMAIL_KEY_UNREADABLE,
  EMAIL_REFUSALS,
  type EmailSettingsStatus,
} from "../domain/emailSettings";
import { StaleRecordRejection } from "../domain/rejection";
import { DEMO_KEYS_UNAVAILABLE } from "./demoNotice";
import { EmailSendingSettings, useEmailSettings } from "./EmailSendingSettings";

type FormProps = {
  onSubmit: (data: FormData) => Promise<void>;
  submitLabel?: string;
  children: ReactNode;
};
type ButtonProps = {
  onClick?: () => unknown;
  disabled?: boolean;
  children?: ReactNode;
  "aria-label"?: string;
  name?: string;
  ref?: { current: unknown };
};

const hooks = vi.hoisted(() => ({
  states: [] as unknown[],
  next: 0,
  effects: [] as (() => unknown)[],
  form: undefined as undefined | FormProps,
  buttons: new Map<string, ButtonProps>(),
  inputs: new Map<string, ButtonProps>(),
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
    useEffect: (effect: () => unknown) => {
      hooks.effects.push(effect);
    },
  };
});
// Tests compile JSX for development, so buttons and inputs are seen in
// jsxDEV, with their refs.
vi.mock("react/jsx-dev-runtime", async (original) => {
  const runtime = await original<typeof import("react/jsx-dev-runtime")>();
  const jsxDEV = (type: unknown, props: ButtonProps, ...rest: unknown[]) => {
    if (type === "button")
      hooks.buttons.set(props["aria-label"] ?? String(props.children), props);
    if (type === "input") hooks.inputs.set(String(props.name), props);
    return (runtime.jsxDEV as (...args: unknown[]) => unknown)(
      type,
      props,
      ...rest,
    );
  };
  return { ...runtime, jsxDEV };
});
vi.mock("./ui", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./ui")>()),
  Modal: (props: { title: string; children: ReactNode }) =>
    h("section", { "data-modal": props.title }, props.children),
  AsyncForm: (props: FormProps) => {
    hooks.form = props;
    return h("form", { "data-label": props.submitLabel }, props.children);
  },
}));
vi.mock("../data/store", () => ({
  useWorkspace: (select?: (state: unknown) => unknown) =>
    select ? select(hooks.workspace) : hooks.workspace,
}));

// Built at run time so no literal looks like a credential to a secret
// scanner; "sentinel" marks it wherever it might be kept.
const KEY = "re_test_fake_sentinel_" + "0".repeat(12);
const STALE =
  "Another administrator changed the email settings. Check them below and enter the key again.";
const IGNORED =
  "The deployment&#x27;s email settings are not used while email is turned off here.";
const APP: EmailSettingsStatus = {
  source: "app",
  fromAddress: "alerts@example.com",
  sender: '"Skyline" <alerts@example.com>',
  version: 3,
  lastTest: { at: Date.UTC(2026, 11, 1), accepted: true },
};
const NONE: EmailSettingsStatus = {
  source: "none",
  fromAddress: null,
  sender: null,
  version: 0,
  lastTest: null,
};

let backend: {
  emailSettings: ReturnType<typeof vi.fn>;
  saveEmailSettings: ReturnType<typeof vi.fn>;
  sendTestEmail: ReturnType<typeof vi.fn>;
  removeEmailSettings: ReturnType<typeof vi.fn>;
};

beforeEach(() => {
  hooks.states = [];
  hooks.form = undefined;
  backend = {
    emailSettings: vi.fn(async () => APP),
    saveEmailSettings: vi.fn(async () => null),
    sendTestEmail: vi.fn(async () => ({ at: 1, accepted: true })),
    removeEmailSettings: vi.fn(async () => null),
  };
  hooks.workspace = {
    snapshot: { user: { isAdmin: true } },
    backend,
    online: true,
    connected: true,
    demo: false,
  };
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function Panel() {
  return h(EmailSendingSettings, { email: useEmailSettings() });
}

function render() {
  hooks.next = 0;
  hooks.effects = [];
  hooks.buttons.clear();
  hooks.inputs.clear();
  return renderToStaticMarkup(h(Panel));
}

// Renders, runs the effects (the load), lets their promises settle, and
// renders again.
async function renderLoaded() {
  render();
  for (const effect of hooks.effects) effect();
  await flush();
  return render();
}

async function flush() {
  for (let n = 0; n < 5; n++) await Promise.resolve();
}

async function click(name: string) {
  const button = hooks.buttons.get(name);
  if (!button?.onClick) throw new Error(`No button named ${name}`);
  await button.onClick();
  await flush();
  return renderLoaded();
}

// Renders, points the Update button's ref at a fake, and runs the effects.
function focusTarget(focus: () => void) {
  render();
  hooks.buttons.get("Update email sending")!.ref!.current = { focus };
  for (const effect of hooks.effects) effect();
}

function keyForm() {
  const data = new FormData();
  data.set("apiKey", KEY);
  data.set("fromAddress", "alerts@example.com");
  return data;
}

describe("EmailSendingSettings", () => {
  it("names the sender and the last test for a key saved in the app", async () => {
    const html = await renderLoaded();
    expect(html).toContain('id="email-sending"');
    expect(html).toContain("<h3>Email sending</h3>");
    expect(html).toContain(
      "Sending as &quot;Skyline&quot; &lt;alerts@example.com&gt;",
    );
    expect(html).toContain("Last test: accepted");
    expect([...hooks.buttons.keys()]).toEqual([
      "Update email sending",
      "Send test email",
      "Turn off email",
    ]);
  });

  it("lays out like the other outside services, the pill beside the name and Update… at the right", async () => {
    const html = await renderLoaded();
    const title = /<div class="set-integration-title">(.*?)<\/div>/.exec(html);
    expect(title?.[1]).toMatch(
      /^<h3>Email sending<\/h3><span class="ds-pill ds-tone-good">.*On<\/span>$/,
    );
    expect(html).toContain(
      '<div id="email-sending" class="set-block set-embed"><section class="panel set-integration" aria-label="Email sending">',
    );
    // Update… sits in the row beside the summary; the notes and the other
    // two buttons follow below it.
    const order = [
      'class="set-integration-summary"',
      'aria-label="Update email sending"',
      "Sending as",
      'class="set-actions"',
    ].map((part) => html.indexOf(part));
    expect(order).not.toContain(-1);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it("leaves out the row of buttons below when only Update… is offered", async () => {
    backend.emailSettings.mockResolvedValue(NONE);
    const html = await renderLoaded();
    expect([...hooks.buttons.keys()]).toEqual(["Update email sending"]);
    expect(html).not.toContain('class="set-actions"');
  });

  it("warns that the deployment's settings stop working after the next release", async () => {
    backend.emailSettings.mockResolvedValue({
      ...APP,
      source: "environment",
      lastTest: null,
    });
    const html = await renderLoaded();
    expect(html).toContain(
      "Email is using the deployment&#x27;s settings, which stop working after the next release. Enter the key here to keep email working.",
    );
    expect(html).toContain("On (deployment settings; move them here)");
    expect([...hooks.buttons.keys()]).toEqual([
      "Update email sending",
      "Turn off email",
    ]);
  });

  it("offers only Update… while email is not set up", async () => {
    backend.emailSettings.mockResolvedValue(NONE);
    const html = await renderLoaded();
    expect(html).toContain("Not set up");
    expect(html).not.toContain(IGNORED);
    expect([...hooks.buttons.keys()]).toEqual(["Update email sending"]);
  });

  it("says the deployment's settings are ignored once email is turned off here", async () => {
    backend.emailSettings.mockResolvedValue({ ...NONE, version: 2 });
    expect(await renderLoaded()).toContain(IGNORED);
  });

  it.each([
    ["status flags it", { ...APP, keyUnreadable: true as const }, false],
    [
      "the last test could not open it",
      {
        ...APP,
        lastTest: { at: 1, accepted: false, problem: EMAIL_KEY_UNREADABLE },
      },
      true,
    ],
  ])(
    "tells administrators to enter an unreadable key again when %s",
    async (_, status, canTest) => {
      backend.emailSettings.mockResolvedValue(status);
      const html = await renderLoaded();
      expect(html).toContain(
        `<p role="alert">The saved email key cannot be read. Enter it again.</p>`,
      );
      expect(html).toContain("Key cannot be read");
      // Only the server's current status hides the test, so a fresh test can
      // clear a recorded result once the key is readable again.
      expect(hooks.buttons.has("Send test email")).toBe(canTest);
    },
  );

  it("asks for the key in a password field that is never filled in", async () => {
    await renderLoaded();
    const html = await click("Update email sending");
    const key = /<input[^>]*name="apiKey"[^>]*>/.exec(html)?.[0] ?? "";
    expect(key).toContain('type="password"');
    expect(key).toContain('autoComplete="new-password"');
    for (const ignore of ["data-1p-ignore", "data-lpignore", "data-bwignore"])
      expect(key).toContain(`${ignore}="true"`);
    expect(key).not.toContain("value=");
    expect(html).toMatch(/name="fromAddress"[^>]*value="alerts@example.com"/);
    expect(hooks.form?.submitLabel).toBe("Save and send a test to me");
  });

  it("saves against the loaded version, closes the dialog and keeps no key", async () => {
    await renderLoaded();
    await click("Update email sending");
    await hooks.form!.onSubmit(keyForm());
    await flush();
    const html = await renderLoaded();
    expect(backend.saveEmailSettings).toHaveBeenCalledWith({
      apiKey: KEY,
      fromAddress: "alerts@example.com",
      version: 3,
    });
    expect(html).not.toContain('name="apiKey"');
    expect(html).toContain("Test email accepted by Resend. The key is saved.");
    expect(JSON.stringify(hooks.states)).not.toContain("sentinel");
  });

  it("asks for the key again after a stale save, without keeping it", async () => {
    backend.saveEmailSettings.mockRejectedValue(
      new StaleRecordRejection("email settings", 4),
    );
    await renderLoaded();
    await click("Update email sending");
    await hooks.form!.onSubmit(keyForm());
    await flush();
    const html = await renderLoaded();
    expect(html).not.toContain('name="apiKey"');
    expect(html).toContain(
      `<p role="alert" class="error">${STALE.replace("'", "&#x27;")}</p>`,
    );
    expect(JSON.stringify(hooks.states)).not.toContain("sentinel");
  });

  it("keeps the dialog open with Resend's refusal for the form to show", async () => {
    const refusal = EMAIL_REFUSALS.invalidKey + " Nothing was saved.";
    backend.saveEmailSettings.mockRejectedValue(new Error(refusal));
    await renderLoaded();
    await click("Update email sending");
    const field = { value: KEY };
    hooks.inputs.get("apiKey")!.ref!.current = field;
    await expect(hooks.form!.onSubmit(keyForm())).rejects.toThrow(refusal);
    expect(field.value).toBe("");
    expect(hooks.inputs.get("fromAddress")?.ref).toBeUndefined();
    expect(render()).toContain('name="apiKey"');
  });

  it("turns email off for everyone only once confirmed, naming the loaded version", async () => {
    const confirm = vi.fn(() => false);
    vi.stubGlobal("window", { confirm });
    await renderLoaded();
    await click("Turn off email");
    expect(confirm).toHaveBeenCalledWith(
      "Turn off alert email? Nobody gets alert email, and the deployment's email settings are no longer used, until a key is entered again.",
    );
    expect(backend.removeEmailSettings).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    const html = await click("Turn off email");
    expect(backend.removeEmailSettings).toHaveBeenCalledWith(3);
    expect(html).toContain("Alert email is off.");
  });

  it("shows a test email's refusal as an alert and its acceptance as a status", async () => {
    await renderLoaded();
    let html = await click("Send test email");
    expect(html).toContain("Test email accepted by Resend.");
    backend.sendTestEmail.mockResolvedValue({
      at: 2,
      accepted: false,
      problem: EMAIL_REFUSALS.unverifiedDomain,
    });
    html = await click("Send test email");
    expect(html).toContain(
      `<p role="alert" class="error">${EMAIL_REFUSALS.unverifiedDomain}</p>`,
    );
  });

  it.each(["Send test email", "Turn off email"])(
    "hands focus to Update… once %s finishes",
    async (name) => {
      vi.stubGlobal("window", { confirm: () => true });
      await renderLoaded();
      const focus = vi.fn();
      focusTarget(focus);
      expect(focus).not.toHaveBeenCalled();
      await click(name);
      focusTarget(focus);
      expect(focus).toHaveBeenCalledTimes(1);
    },
  );

  it("closes the Update dialog when the connection drops", async () => {
    await renderLoaded();
    await click("Update email sending");
    hooks.workspace.online = false;
    render();
    expect(render()).not.toContain('name="apiKey"');
    hooks.workspace.online = true;
    expect(await renderLoaded()).not.toContain('name="apiKey"');
  });

  it("shows a failed reload as an alert beside the settings already shown", async () => {
    await renderLoaded();
    backend.emailSettings.mockRejectedValue(new Error("Server unavailable."));
    const html = await click("Send test email");
    expect(html).toContain(
      '<p role="alert" class="error">Server unavailable.</p>',
    );
    expect(html).toContain("Sending as");
  });

  it("shows a failed first load as an alert", async () => {
    backend.emailSettings.mockRejectedValue(new Error("Server unavailable."));
    expect(await renderLoaded()).toContain(
      '<p role="alert" class="error">Server unavailable.</p>',
    );
  });

  it("is disabled with the reason in the demo", async () => {
    hooks.workspace.demo = true;
    backend.emailSettings.mockResolvedValue(NONE);
    const html = await renderLoaded();
    expect(html).toContain(DEMO_KEYS_UNAVAILABLE);
    expect(hooks.buttons.get("Update email sending")?.disabled).toBe(true);
  });

  it("is disabled offline and loads nothing", async () => {
    hooks.workspace.online = false;
    const html = await renderLoaded();
    expect(html).toContain("Reconnect to change.");
    expect(html).toContain("Reconnect to see the email settings.");
    expect(hooks.buttons.get("Update email sending")?.disabled).toBe(true);
    expect(backend.emailSettings).not.toHaveBeenCalled();
  });

  it("loads nothing for anyone but a system administrator", async () => {
    hooks.workspace.snapshot = { user: { isAdmin: false } };
    await renderLoaded();
    expect(backend.emailSettings).not.toHaveBeenCalled();
  });
});
