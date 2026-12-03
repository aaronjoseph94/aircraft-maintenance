/**
 * Responsibility: Settings → System → Email sending: where alert email comes
 *   from, its sender and last test, and the controls that test, replace or
 *   remove the install's own Resend key.
 * Layer: UI. React hook and components; system administrators only (the
 *   server refuses everyone else).
 * Dependencies: react, @phosphor-icons/react, src/data (errors, store),
 *   src/domain/emailSettings.ts, ./demoNotice, ./design, ./SettingsBlock,
 *   ./SettingsSystem, ./ui.
 *
 * The key is typed into an uncontrolled password field and read from the
 * submitted form once: it never enters React state, is never filled in or
 * shown, and goes when the dialog closes.
 */
import { useEffect, useState } from "react";
import { WifiSlash } from "@phosphor-icons/react";
import { errorText, isStaleSave } from "../data/errors";
import { useWorkspace } from "../data/store";
import {
  EMAIL_KEY_UNREADABLE,
  emailKeyUnreadable,
  type EmailSettingsStatus,
  type EmailTest,
} from "../domain/emailSettings";
import { DEMO_KEYS_UNAVAILABLE } from "./demoNotice";
import { StatusPill } from "./design";
import { Block, settingsDateTime } from "./SettingsBlock";
import { alertEmailStatus } from "./SettingsSystem";
import { AsyncForm, Field, Modal, value } from "./ui";

const HELP =
  "Alert emails go out through your own Resend account. In Resend, add your sending domain, add the DNS records it shows, and wait until it is verified; then create an API key with sending access. “Accepted” means Resend took the email; if it does not arrive, check spam and Resend's logs.";
const TURN_OFF_QUESTION =
  "Turn off alert email? Nobody gets alert email, and the deployment's email settings are no longer used, until a key is entered again.";
const STALE =
  "Another administrator changed the email settings. Check them below and enter the key again.";
const LOAD_ERROR = "Unable to load the email settings. Reconnect and reload.";
const RECONNECT = "Reconnect to change.";

/** The loaded email settings and a way to read them again. */
export type EmailSettingsHandle = ReturnType<typeof useEmailSettings>;

/**
 * Loads the email settings for a system administrator, again on each
 * reconnect and on `reload`. A reply after the page closes is dropped.
 *
 * @returns `status`, undefined until loaded (and for anyone but a system
 *   administrator); `error`, the load failure's words or ""; and `reload`.
 */
export function useEmailSettings(): {
  status: EmailSettingsStatus | undefined;
  error: string;
  reload(): void;
} {
  const { backend, online, connected } = useWorkspace();
  const admin = useWorkspace((s) => !!s.snapshot?.user.isAdmin);
  const [status, setStatus] = useState<EmailSettingsStatus>();
  const [error, setError] = useState("");
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (!backend || !admin || !online || !connected) return;
    let active = true;
    backend.emailSettings().then(
      (next) => {
        if (!active) return;
        setStatus(next);
        setError("");
      },
      (e: unknown) => {
        if (active) setError(errorText(e, LOAD_ERROR));
      },
    );
    return () => {
      active = false;
    };
  }, [backend, admin, online, connected, round]);
  return { status, error, reload: () => setRound((r) => r + 1) };
}

/**
 * The Email sending block. Saves, tests and removal are online only and
 * unavailable in the demo; a save or removal refused as stale reloads the
 * settings and says so, without keeping the key that was typed.
 *
 * @param props.email - From {@link useEmailSettings}, shared with
 *   Deployment status.
 * @returns The block at the `email-sending` anchor.
 */
export function EmailSendingSettings({
  email,
}: {
  email: EmailSettingsHandle;
}) {
  const { online, connected, demo } = useWorkspace();
  const live = online && connected && !demo;
  const [updating, setUpdating] = useState(false);
  const actions = useEmailActions(email);
  const { status } = email;
  return (
    <Block
      id="email-sending"
      title="Email sending"
      description={HELP}
      side={<EmailPill status={status} />}
    >
      <EmailSummary email={email} online={online && connected} />
      <div className="set-actions">
        <EmailButtons
          status={status}
          disabled={!live || actions.busy}
          onTest={actions.sendTest}
          onUpdate={() => setUpdating(true)}
          onTurnOff={actions.turnOff}
        />
      </div>
      <EmailMessages demo={demo} live={live} actions={actions} />
      {updating && status && (
        <UpdateDialog
          status={status}
          onClose={() => setUpdating(false)}
          onDone={(message) => {
            setUpdating(false);
            actions.report(message);
          }}
        />
      )}
    </Block>
  );
}

function EmailPill({ status }: { status: EmailSettingsStatus | undefined }) {
  const unreadable = !!status && emailKeyUnreadable(status);
  const pill = alertEmailStatus(status?.source, unreadable);
  return <StatusPill tone={pill.tone}>{pill.text}</StatusPill>;
}

// What the settings say, or why they are not shown yet.
function EmailSummary({
  email,
  online,
}: {
  email: EmailSettingsHandle;
  online: boolean;
}) {
  const { status, error } = email;
  if (!status) return <p className="set-hint">{waitText(error, online)}</p>;
  return (
    <>
      <p role={emailKeyUnreadable(status) ? "alert" : undefined}>
        {summaryText(status)}
      </p>
      {status.sender && <p>Sending as {status.sender}</p>}
      {status.lastTest && (
        <p className="set-hint">{lastTestText(status.lastTest)}</p>
      )}
    </>
  );
}

// A test needs a readable saved key, and turning off needs email on.
function EmailButtons({
  status,
  disabled,
  onTest,
  onUpdate,
  onTurnOff,
}: {
  status: EmailSettingsStatus | undefined;
  disabled: boolean;
  onTest: () => void;
  onUpdate: () => void;
  onTurnOff: () => void;
}) {
  const canTest = status?.source === "app" && !emailKeyUnreadable(status);
  const button = (label: string, onClick: () => void) => (
    <button
      type="button"
      className="button small"
      disabled={disabled}
      onClick={onClick}
    >
      {label}
    </button>
  );
  return (
    <>
      {canTest && button("Send test email", onTest)}
      <button
        type="button"
        className="button small"
        aria-label="Update email sending"
        disabled={disabled || !status}
        onClick={onUpdate}
      >
        Update…
      </button>
      {status &&
        status.source !== "none" &&
        button("Turn off email", onTurnOff)}
    </>
  );
}

// The demo or offline line, the live region that announces each result,
// and a failure's alert.
function EmailMessages({
  demo,
  live,
  actions,
}: {
  demo: boolean;
  live: boolean;
  actions: ReturnType<typeof useEmailActions>;
}) {
  return (
    <>
      {demo && <p className="set-hint">{DEMO_KEYS_UNAVAILABLE}</p>}
      {!demo && !live && (
        <p className="set-hint set-offline">
          <WifiSlash size={16} aria-hidden="true" /> {RECONNECT}
        </p>
      )}
      <p role="status" className="set-hint set-live">
        {actions.notice}
      </p>
      {actions.problem && (
        <p role="alert" className="error">
          {actions.problem}
        </p>
      )}
    </>
  );
}

// Mounted only while open, so each opening starts with an empty key field.
function UpdateDialog({
  status,
  onClose,
  onDone,
}: {
  status: EmailSettingsStatus;
  onClose: () => void;
  onDone: (outcome: { notice?: string; problem?: string }) => void;
}) {
  const backend = useWorkspace((s) => s.backend);
  async function submit(data: FormData) {
    try {
      await backend!.saveEmailSettings({
        apiKey: value(data, "apiKey"),
        fromAddress: value(data, "fromAddress"),
        version: status.version,
      });
    } catch (e) {
      if (!isStaleSave(e)) throw e;
      return onDone({ problem: STALE });
    }
    onDone({ notice: "Test email accepted by Resend. The key is saved." });
  }
  return (
    <Modal title="Update email sending" onClose={onClose}>
      <AsyncForm submitLabel="Save and send a test to me" onSubmit={submit}>
        <UpdateFields fromAddress={status.fromAddress} />
      </AsyncForm>
    </Modal>
  );
}

function UpdateFields({ fromAddress }: { fromAddress: string | null }) {
  return (
    <>
      <p>
        The key is saved only after Resend accepts a test email sent with it to
        your own account's address. A saved key is never shown again.
      </p>
      <Field label="Resend API key" hint="Starts with re_.">
        <input
          name="apiKey"
          type="password"
          required
          autoComplete="off"
          spellCheck={false}
        />
      </Field>
      <Field
        label="Sender address"
        hint="An address at your own domain, verified in Resend."
      >
        <input
          name="fromAddress"
          type="email"
          required
          autoComplete="off"
          defaultValue={fromAddress ?? ""}
        />
      </Field>
    </>
  );
}

// Each action reloads the settings afterwards, refused or not, so the
// block shows what the server now holds.
function useEmailActions(email: EmailSettingsHandle) {
  const backend = useWorkspace((s) => s.backend);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<{ notice?: string; problem?: string }>(
    {},
  );
  async function run(
    act: () => Promise<{ notice?: string; problem?: string }>,
  ) {
    setBusy(true);
    setOutcome({});
    try {
      setOutcome(await act());
    } catch (e) {
      setOutcome({ problem: errorText(e, "Unable to reach the server.") });
    } finally {
      setBusy(false);
      email.reload();
    }
  }
  const sendTest = () =>
    void run(async () => testOutcome(await backend!.sendTestEmail()));
  const turnOff = () => {
    const version = email.status?.version ?? 0;
    if (window.confirm(TURN_OFF_QUESTION))
      void run(() =>
        removeOutcome(() => backend!.removeEmailSettings(version)),
      );
  };
  const report = (next: { notice?: string; problem?: string }) => {
    setOutcome(next);
    email.reload();
  };
  return { busy, ...outcome, sendTest, turnOff, report };
}

async function removeOutcome(remove: () => Promise<unknown>) {
  try {
    await remove();
    return { notice: "Alert email is off." };
  } catch (e) {
    if (!isStaleSave(e)) throw e;
    return { problem: STALE };
  }
}

function testOutcome(test: EmailTest) {
  if (test.accepted)
    return {
      notice:
        "Test email accepted by Resend. If it does not arrive, check spam and Resend's logs.",
    };
  return { problem: test.problem ?? "Resend refused the test email." };
}

function summaryText(status: EmailSettingsStatus) {
  if (emailKeyUnreadable(status)) return EMAIL_KEY_UNREADABLE;
  if (status.source === "environment")
    return "Email is using the deployment's settings, which stop working after the next release. Enter the key here to keep email working.";
  if (status.source === "none")
    return "Alert email is off. Nobody gets alert email until a key is entered here.";
  return "Alert email goes out with the key saved here.";
}

function waitText(error: string, online: boolean) {
  if (error) return error;
  return online
    ? "Checking email sending…"
    : "Reconnect to see the email settings.";
}

function lastTestText(test: EmailTest) {
  const at = settingsDateTime(test.at);
  if (test.accepted) return `Last test: accepted, ${at}`;
  return `Last test: refused, ${at}. ${test.problem ?? ""}`.trim();
}
