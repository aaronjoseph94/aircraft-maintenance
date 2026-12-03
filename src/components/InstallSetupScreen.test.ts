/**
 * Responsibility: Pins the setup screen where a customer creates its first
 *   administrator, and the notice that offers it on sign-in: what each setup
 *   status shows, the form's autocomplete, and how each claim answer reads.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/InstallSetupScreen.tsx, src/components/ui.tsx,
 *   src/domain/setupCode.ts, react-dom/server.
 */
// @vitest-environment node
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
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
vi.mock("../data/store", () => {
  const useWorkspace = () => ({ snapshot: null });
  useWorkspace.getState = () => ({ snapshot: null });
  return { useWorkspace };
});

const CODE = "0123456789ABCDEFGHJKMNPQR";
const PASSWORD = "Tarmac-sunrise gauge 4417";

function render(
  props: { status: SetupStatus | undefined; online: boolean },
  onClaim: (input: ClaimInput) => Promise<ClaimOutcome> = async () => ({
    ok: true,
  }),
) {
  return renderToStaticMarkup(
    createElement(InstallSetupScreen, { ...props, onClaim, onSignIn: vi.fn() }),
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
