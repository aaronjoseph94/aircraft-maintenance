/**
 * Responsibility: Pins the setup screen where a customer creates its first
 *   administrator, and the notice that offers it on sign-in: what each setup
 *   status shows, the form's autocomplete, how each claim answer reads, the
 *   turn to sign-in on a closed answer, and the form held while a claim
 *   signs in.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/InstallSetupScreen.tsx, src/components/ui.tsx,
 *   src/domain/setupCode.ts, react-dom/server.
 */
// @vitest-environment node
import { createElement } from "react";
import type * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  claimMessage,
  InstallSetupScreen,
  NoAdministratorNotice,
  SETUP_SCREEN_TEXT,
  type ClaimInput,
} from "./InstallSetupScreen";
import {
  SETUP_CLOSED,
  SETUP_INVALID,
  SETUP_OFFLINE,
  SETUP_WAITING,
  type ClaimOutcome,
  type SetupStatus,
} from "../domain/setupCode";

// Server rendering cannot submit, so the form's handler is taken from the
// props AsyncForm receives.
const form = vi.hoisted(() => ({
  submit: undefined as ((data: FormData) => Promise<void>) | undefined,
}));
vi.mock("./ui", async (importOriginal) => {
  const ui = await importOriginal<typeof import("./ui")>();
  return {
    ...ui,
    AsyncForm: (props: Parameters<typeof ui.AsyncForm>[0]) => {
      form.submit = props.onSubmit;
      return ui.AsyncForm(props);
    },
  };
});
// Server rendering cannot click or re-render, so `seed` gives the screen's own
// state, its first useState(null) (a closed answer's email) and its first
// useState(false) (a claim in flight), a value and a spy setter; and the
// Sign in button's handler is taken from its props.
const seed = vi.hoisted(() => ({
  closedFor: undefined as string | null | undefined,
  claiming: undefined as boolean | undefined,
  setClosedFor: vi.fn(),
  setClaiming: vi.fn(),
  used: { closedFor: false, claiming: false },
  signIn: undefined as (() => void) | undefined,
}));
vi.mock("react", async (importOriginal) => {
  const react = await importOriginal<typeof React>();
  return {
    ...react,
    useState: (initial: unknown) => {
      const real = react.useState(initial);
      if (initial === null && !seed.used.closedFor) {
        seed.used.closedFor = true;
        if (seed.closedFor !== undefined)
          return [seed.closedFor, seed.setClosedFor];
      }
      if (initial === false && !seed.used.claiming) {
        seed.used.claiming = true;
        if (seed.claiming !== undefined)
          return [seed.claiming, seed.setClaiming];
      }
      return real;
    },
  };
});
vi.mock("react/jsx-dev-runtime", async (importOriginal) => {
  const runtime =
    await importOriginal<typeof import("react/jsx-dev-runtime")>();
  const jsxDEV: typeof runtime.jsxDEV = (type, props, ...rest) => {
    const button = props as { children?: unknown; onClick?: () => void };
    if (button.children === "Sign in" && button.onClick)
      seed.signIn = button.onClick;
    return runtime.jsxDEV(type, props, ...rest);
  };
  return { ...runtime, jsxDEV };
});
vi.mock("../data/store", () => {
  const useWorkspace = () => ({ snapshot: null });
  useWorkspace.getState = () => ({ snapshot: null });
  return { useWorkspace };
});

const CODE = "0123456789ABCDEFGHJKMNPQR";
const PASSWORD = "Tarmac-sunrise gauge 4417";

beforeEach(() => {
  seed.closedFor = undefined;
  seed.claiming = undefined;
  seed.signIn = undefined;
});

function render(
  props: { status: SetupStatus | undefined; online: boolean },
  onClaim: (input: ClaimInput) => Promise<ClaimOutcome> = async () => ({
    ok: true,
  }),
  onSignIn: (email: string) => void = vi.fn(),
) {
  seed.used = { closedFor: false, claiming: false };
  return renderToStaticMarkup(
    createElement(InstallSetupScreen, { ...props, onClaim, onSignIn }),
  );
}

function filled(confirm = PASSWORD) {
  const data = new FormData();
  data.set("code", ` ${CODE} `);
  data.set("name", " First Administrator ");
  data.set("email", " first@example.test ");
  data.set("password", PASSWORD);
  data.set("confirm", confirm);
  return data;
}

describe("InstallSetupScreen", () => {
  it("asks for the code with one-time-code autocomplete, and the account with username and new-password", () => {
    const html = render({ status: "open", online: true });
    expect(html).toContain('autoComplete="one-time-code"');
    expect(html).toContain('autoComplete="username"');
    expect(html.match(/autoComplete="new-password"/g)).toHaveLength(2);
    expect(html).toContain(SETUP_SCREEN_TEXT.intro);
  });

  it("offers the form while the status is unknown, as the claim's answer decides", () => {
    expect(render({ status: undefined, online: true })).toContain("<form");
  });

  it("sends a visitor to an install that is not open to whoever deployed it, with no form", () => {
    const html = render({ status: "waiting", online: true });
    expect(html).toContain(SETUP_WAITING);
    expect(html).not.toContain("<form");
  });

  it("sends a visitor to an install that is already set up to sign in, with no form", () => {
    const html = render({ status: "ready", online: true });
    expect(html).toContain(SETUP_CLOSED);
    expect(html).toMatch(/<button[^>]*>Sign in<\/button>/);
    expect(html).not.toContain("<form");
  });

  it("asks for a connection offline and disables Create administrator", () => {
    const html = render({ status: "open", online: false });
    expect(html).toContain(SETUP_OFFLINE);
    expect(html).toMatch(
      /<button[^>]*disabled=""[^>]*>\s*Create administrator/,
    );
  });

  it("claims with the typed account, trimming the name and email but not the password", async () => {
    const onClaim = vi.fn(async (): Promise<ClaimOutcome> => ({ ok: true }));
    render({ status: "open", online: true }, onClaim);
    await form.submit!(filled());
    expect(onClaim).toHaveBeenCalledWith<[ClaimInput]>({
      code: ` ${CODE} `,
      name: "First Administrator",
      email: "first@example.test",
      password: PASSWORD,
    });
  });

  it("refuses two different passwords in the browser without claiming", async () => {
    const onClaim = vi.fn(async (): Promise<ClaimOutcome> => ({ ok: true }));
    render({ status: "open", online: true }, onClaim);
    await expect(form.submit!(filled(`${PASSWORD}!`))).rejects.toThrow(
      SETUP_SCREEN_TEXT.passwordsDiffer,
    );
    expect(onClaim).not.toHaveBeenCalled();
  });

  it("shows a refused code, or a closed setup window, in the form", async () => {
    for (const reason of ["invalid", "waiting"] as const) {
      render({ status: "open", online: true }, async () => ({
        ok: false,
        reason,
      }));
      await expect(form.submit!(filled())).rejects.toThrow(
        claimMessage({ ok: false, reason })!,
      );
    }
  });

  it("turns to sign-in with the email typed when a claim answers closed", async () => {
    seed.closedFor = null;
    render({ status: "open", online: true }, async () => ({
      ok: false,
      reason: "closed",
    }));
    await form.submit!(filled());
    expect(seed.setClosedFor).toHaveBeenCalledWith("first@example.test");
  });

  it("after a closed answer shows sign-in, not the form, and signs in with the email typed", () => {
    seed.closedFor = "first@example.test";
    const onSignIn = vi.fn();
    const html = render({ status: "open", online: true }, undefined, onSignIn);
    expect(html).toContain(SETUP_CLOSED);
    expect(html).toMatch(/<button[^>]*>Sign in<\/button>/);
    expect(html).not.toContain("<form");
    seed.signIn!();
    expect(onSignIn).toHaveBeenCalledWith("first@example.test");
  });

  // The claim writes before it answers, so the status reads ready while the
  // claimant's own sign-in is still running.
  it("keeps the form, not the already-set-up text, while its claim signs in", () => {
    seed.claiming = true;
    const html = render({ status: "ready", online: true });
    expect(html).toContain("<form");
    expect(html).not.toContain(SETUP_CLOSED);
  });

  it("holds the form from the claim on, and lets go once the claim is refused or fails", async () => {
    seed.claiming = false;
    render({ status: "open", online: true });
    await form.submit!(filled());
    expect(seed.setClaiming.mock.calls).toEqual([[true]]);

    seed.setClaiming.mockClear();
    render({ status: "open", online: true }, async () => ({
      ok: false,
      reason: "invalid",
    }));
    await expect(form.submit!(filled())).rejects.toThrow(SETUP_INVALID);
    expect(seed.setClaiming.mock.calls).toEqual([[true], [false]]);

    seed.setClaiming.mockClear();
    render({ status: "open", online: true }, async () => {
      throw new Error("Too many attempts.");
    });
    await expect(form.submit!(filled())).rejects.toThrow("Too many attempts.");
    expect(seed.setClaiming.mock.calls).toEqual([[true], [false]]);
  });

  it("words each claim answer with the server's messages", () => {
    expect(claimMessage({ ok: false, reason: "invalid" })).toBe(SETUP_INVALID);
    expect(claimMessage({ ok: false, reason: "waiting" })).toBe(SETUP_WAITING);
    expect(claimMessage({ ok: false, reason: "closed" })).toBe(SETUP_CLOSED);
    expect(claimMessage({ ok: true })).toBeNull();
  });
});

describe("NoAdministratorNotice", () => {
  const notice = (status: SetupStatus | undefined) =>
    renderToStaticMarkup(
      createElement(NoAdministratorNotice, { status, onSetUp: vi.fn() }),
    );

  it("offers Set up this install only while setup is open", () => {
    const html = notice("open");
    expect(html).toContain(SETUP_SCREEN_TEXT.noAdministrator);
    expect(html).toMatch(/<button[^>]*>Set up this install<\/button>/);
  });

  it("sends a visitor to whoever deployed it while setup is waiting", () => {
    const html = notice("waiting");
    expect(html).toContain(SETUP_SCREEN_TEXT.noAdministrator);
    expect(html).toContain(SETUP_WAITING);
    expect(html).not.toContain("<button");
  });

  it("shows nothing once the install is set up, or while the status is unknown", () => {
    expect(notice("ready")).toBe("");
    expect(notice(undefined)).toBe("");
  });
});
