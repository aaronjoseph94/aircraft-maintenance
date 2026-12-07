/**
 * Responsibility: The Password block of Settings → My account, where the
 *   signed-in user changes their own password.
 * Layer: UI. React components; the server checks the current password, the
 *   password rules and the failed-sign-in limit.
 * Dependencies: react, @phosphor-icons/react, src/data/store,
 *   src/domain/accountRules, ./SettingsBlock, ./ui.
 *
 * A password lives only in the form's own fields while the dialog is open:
 * closing the dialog, or a change that succeeds, unmounts it, and nothing is
 * kept in component state, the workspace store or browser storage.
 */
import { useState } from "react";
import { Key, WifiSlash } from "@phosphor-icons/react";
import { useWorkspace } from "../data/store";
import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
} from "../domain/accountRules";
import { Block } from "./SettingsBlock";
import { AsyncForm, Field, Modal } from "./ui";

/** The refusal when the confirmation differs from the new password. */
export const PASSWORDS_DIFFER = "The new passwords do not match.";

/**
 * The Password block: what a change does, and a Change password button that
 * opens the form in a dialog. Online only; on success the block says
 * "Password changed.", and that alerts are off on every device.
 *
 * @param props.onChanged - Called once the server has changed the password,
 *   which also made it forget this device's alerts.
 */
export function PasswordBlock({ onChanged }: { onChanged: () => void }) {
  const { online, connected } = useWorkspace();
  const live = online && connected;
  const [open, setOpen] = useState(false);
  const [changed, setChanged] = useState(false);
  return (
    <Block
      title="Password"
      description="You stay signed in on this device; other devices sign out, and alerts turn off on every device. A forgotten password is reset by a system administrator."
      side={
        <button
          type="button"
          className="button small"
          disabled={!live}
          onClick={() => {
            setChanged(false);
            setOpen(true);
          }}
        >
          <Key size={15} aria-hidden="true" />
          Change password
        </button>
      }
    >
      <PasswordNotes live={live} changed={changed} />
      {open && (
        <ChangePasswordDialog
          live={live}
          onClose={() => setOpen(false)}
          onChanged={() => {
            setOpen(false);
            setChanged(true);
            onChanged();
          }}
        />
      )}
    </Block>
  );
}

function PasswordNotes({ live, changed }: { live: boolean; changed: boolean }) {
  return (
    <>
      {!live && (
        <p className="set-hint set-offline">
          <WifiSlash size={16} aria-hidden="true" /> Reconnect to change your
          password.
        </p>
      )}
      {changed && (
        <p role="status" className="set-hint">
          Password changed. Alerts are off on every device, this one included;
          turn them on again under Alerts on this device.
        </p>
      )}
    </>
  );
}

function ChangePasswordDialog({
  live,
  onClose,
  onChanged,
}: {
  live: boolean;
  onClose: () => void;
  onChanged: () => void;
}) {
  const { backend } = useWorkspace();
  return (
    <Modal title="Change password" onClose={onClose}>
      <AsyncForm
        disabled={!live}
        submitLabel="Change password"
        onSubmit={async (data) => {
          const next = String(data.get("newPassword") ?? "");
          // Checked here so a typo never reaches the server, where a wrong
          // current password would also spend a failed-sign-in attempt.
          if (next !== String(data.get("confirmPassword") ?? ""))
            throw new Error(PASSWORDS_DIFFER);
          await backend!.changeMyPassword(
            String(data.get("currentPassword") ?? ""),
            next,
          );
          onChanged();
        }}
      >
        <PasswordFields />
      </AsyncForm>
    </Modal>
  );
}

function PasswordFields() {
  const newPassword = {
    type: "password",
    minLength: PASSWORD_MIN_LENGTH,
    maxLength: PASSWORD_MAX_LENGTH,
    required: true,
    autoComplete: "new-password",
  };
  return (
    <>
      <Field label="Current password">
        <input
          type="password"
          name="currentPassword"
          required
          autoComplete="current-password"
        />
      </Field>
      <Field
        label="New password"
        hint={`At least ${PASSWORD_MIN_LENGTH} characters; common passwords are refused.`}
      >
        <input name="newPassword" {...newPassword} />
      </Field>
      <Field label="Confirm new password">
        <input name="confirmPassword" {...newPassword} />
      </Field>
    </>
  );
}
