/**
 * Responsibility: The /setup screen where a customer claims its install with
 *   its setup code and creates the first system administrator, and the notice
 *   that offers it on sign-in while the install has no administrator.
 * Layer: UI. Screens before sign-in; the caller claims and signs in.
 * Dependencies: src/components/ui.tsx, src/domain/setupCode.ts,
 *   src/domain/accountRules.ts.
 *
 * The code is read only on submit and goes only to the claim: the form keeps
 * no draft, so it never reaches storage (setup-code ADR).
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { AsyncForm, Field, value } from "./ui";
import {
  SETUP_CLOSED,
  SETUP_CODE_INPUT_MAX,
  SETUP_INVALID,
  SETUP_OFFLINE,
  SETUP_WAITING,
  type ClaimOutcome,
  type SetupStatus,
} from "../domain/setupCode";
import {
  ACCOUNT_NAME_MAX_LENGTH,
  EMAIL_MAX_LENGTH,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
} from "../domain/accountRules";

/** The setup code and the first administrator's account, as typed. */
export interface ClaimInput {
  code: string;
  name: string;
  email: string;
  password: string;
}

/** The setup screen's wording; the claim answers are the server's own. */
export const SETUP_SCREEN_TEXT = {
  heading: "Set up this install",
  intro:
    "Enter the setup code you made while setting up your accounts, then create the first system administrator. The code works once.",
  submit: "Create administrator",
  passwordsDiffer: "The two passwords differ.",
  invalid: SETUP_INVALID,
  waiting: SETUP_WAITING,
  closed: SETUP_CLOSED,
  offline: SETUP_OFFLINE,
  noAdministrator: "This install has no administrator yet.",
  setUp: "Set up this install",
} as const;

/**
 * Words a claim's answer for the screen.
 * @param result - The answer of `setupCode.claim`.
 * @returns The server's message for a refusal; null for a claim that worked.
 */
export function claimMessage(result: ClaimOutcome): string | null {
  return result.ok ? null : SETUP_SCREEN_TEXT[result.reason];
}

/**
 * The /setup screen: the claim form while setup may be open, the deployer's
 * text while it is waiting, and sign-in once the install is set up, including
 * when a claim answers that it already is.
 * @param props.status - `setupCode.status`; undefined while unknown, which
 *   offers the form, as the claim's answer decides.
 * @param props.online - Claiming needs the server; offline the form is off.
 * @param props.onClaim - Claims, and on success signs the administrator in.
 * @param props.onSignIn - Leaves for sign-in with the email typed, if any.
 * @param props.footnote - Shown under the screen.
 */
export function InstallSetupScreen(props: {
  status: SetupStatus | undefined;
  online: boolean;
  onClaim(input: ClaimInput): Promise<ClaimOutcome>;
  onSignIn(email: string): void;
  footnote?: ReactNode;
}) {
  const [closedFor, setClosedFor] = useState<string | null>(null);
  // The claim writes before it answers, so the status reads ready while the
  // claimant's own sign-in runs; the form holds until that ends.
  const [claiming, setClaiming] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  // The screen replaces sign-in in place; focus would drop to the page.
  useEffect(() => heading.current?.focus(), []);
  const setUp = closedFor !== null || (props.status === "ready" && !claiming);
  return (
    <>
      <h1 ref={heading} tabIndex={-1}>
        {SETUP_SCREEN_TEXT.heading}
      </h1>
      {setUp ? (
        <SetUpAlready onSignIn={() => props.onSignIn(closedFor ?? "")} />
      ) : (
        <ClaimStep
          {...props}
          onClaim={(input) => claimHolding(props.onClaim, setClaiming, input)}
          onClosed={setClosedFor}
        />
      )}
      {props.footnote}
    </>
  );
}

/**
 * Offers the setup screen on sign-in while the install has no administrator.
 * @param props.status - `setupCode.status`; undefined while unknown.
 * @param props.onSetUp - Opens the setup screen.
 * @returns The offer while setup is open, the deployer's text while it is
 *   waiting, and nothing once the install is set up or while unknown.
 */
export function NoAdministratorNotice(props: {
  status: SetupStatus | undefined;
  onSetUp(): void;
}) {
  if (props.status === "open")
    return (
      <div className="setup-box">
        <p>{SETUP_SCREEN_TEXT.noAdministrator}</p>
        <button className="button primary" onClick={props.onSetUp}>
          {SETUP_SCREEN_TEXT.setUp}
        </button>
      </div>
    );
  if (props.status === "waiting")
    return (
      <div className="setup-box">
        <p>{SETUP_SCREEN_TEXT.noAdministrator}</p>
        <p>{SETUP_SCREEN_TEXT.waiting}</p>
      </div>
    );
  return null;
}

// Focus moves to Sign in as the view replaces the form, so a screen reader
// reads it; a status region that mounts with its text is often not read.
function SetUpAlready({ onSignIn }: { onSignIn(): void }) {
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => button.current?.focus(), []);
  return (
    <>
      <p role="status">{SETUP_SCREEN_TEXT.closed}</p>
      <button ref={button} className="button primary" onClick={onSignIn}>
        Sign in
      </button>
    </>
  );
}

function ClaimStep(props: {
  status: SetupStatus | undefined;
  online: boolean;
  onClaim(input: ClaimInput): Promise<ClaimOutcome>;
  onClosed(email: string): void;
}) {
  if (props.status === "waiting")
    return <p role="status">{SETUP_SCREEN_TEXT.waiting}</p>;
  return (
    <>
      <p>{SETUP_SCREEN_TEXT.intro}</p>
      <AsyncForm
        submitLabel={SETUP_SCREEN_TEXT.submit}
        disabled={!props.online}
        onSubmit={(data) => submitClaim(data, props.onClaim, props.onClosed)}
      >
        <ClaimFields />
      </AsyncForm>
      {!props.online && <p className="callout">{SETUP_SCREEN_TEXT.offline}</p>}
    </>
  );
}

function ClaimFields() {
  const password = {
    type: "password",
    minLength: PASSWORD_MIN_LENGTH,
    maxLength: PASSWORD_MAX_LENGTH,
    autoComplete: "new-password",
    required: true,
  };
  return (
    <>
      <Field label="Setup code" hint="Five groups of five letters and digits.">
        <input
          name="code"
          autoComplete="one-time-code"
          autoCapitalize="characters"
          spellCheck={false}
          maxLength={SETUP_CODE_INPUT_MAX}
          required
        />
      </Field>
      <Field label="Your name">
        <input name="name" maxLength={ACCOUNT_NAME_MAX_LENGTH} required />
      </Field>
      <Field label="Email">
        <input
          name="email"
          type="email"
          autoComplete="username"
          maxLength={EMAIL_MAX_LENGTH}
          required
        />
      </Field>
      <Field
        label="Password"
        hint={`At least ${PASSWORD_MIN_LENGTH} characters. A short phrase is easier to remember than a jumble; common passwords are refused.`}
      >
        <input name="password" {...password} />
      </Field>
      <Field label="Confirm password">
        <input name="confirm" {...password} />
      </Field>
    </>
  );
}

// A claim that worked stays held: the caller signs in and leaves this screen.
async function claimHolding(
  onClaim: (input: ClaimInput) => Promise<ClaimOutcome>,
  setClaiming: (claiming: boolean) => void,
  input: ClaimInput,
): Promise<ClaimOutcome> {
  setClaiming(true);
  try {
    const result = await onClaim(input);
    if (!result.ok) setClaiming(false);
    return result;
  } catch (error) {
    setClaiming(false);
    throw error;
  }
}

// A closed answer is not an error to show in the form: the install is set up,
// perhaps by this very claim when its first answer was lost, so the screen
// turns to sign-in with the email typed.
async function submitClaim(
  data: FormData,
  onClaim: (input: ClaimInput) => Promise<ClaimOutcome>,
  onClosed: (email: string) => void,
): Promise<void> {
  const input = readClaimInput(data);
  const result = await onClaim(input);
  if (result.ok) return;
  if (result.reason === "closed") return onClosed(input.email);
  throw new Error(SETUP_SCREEN_TEXT[result.reason]);
}

// The password is sent as typed: spaces may be part of a passphrase.
function readClaimInput(data: FormData): ClaimInput {
  const password = String(data.get("password") ?? "");
  if (password !== String(data.get("confirm") ?? ""))
    throw new Error(SETUP_SCREEN_TEXT.passwordsDiffer);
  return {
    code: String(data.get("code") ?? ""),
    name: value(data, "name"),
    email: value(data, "email"),
    password,
  };
}
