/**
 * Responsibility: The Password block of Settings → My account, where the
 *   signed-in user changes their own password.
 * Layer: UI. React components; the server checks the current password, the
 *   password rules and the failed-sign-in limit.
 * Dependencies: react, @phosphor-icons/react, src/data (backend type, store),
 *   src/domain (accountRules, passwordRules), ./SettingsBlock, ./ui.
 *
 * A password lives only in the form's own fields while the dialog is open:
 * closing the dialog, or a change that succeeds, unmounts it, and nothing is
 * kept in component state, the workspace store or browser storage. A refusal
 * that is about one field sits under that field and joins its description;
 * any other refusal stays in the form's own alert.
 */
import {
  useId,
  useState,
  type InputHTMLAttributes,
  type RefObject,
} from "react";
import { Key, WifiSlash } from "@phosphor-icons/react";
import type { Backend } from "../data/backend";
import { useWorkspace } from "../data/store";
import {
  CURRENT_PASSWORD_WRONG,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  PASSWORD_UNCHANGED,
} from "../domain/accountRules";
import {
  PASSWORD_COMMON_MESSAGE,
  PASSWORD_LENGTH_MESSAGE,
} from "../domain/passwordRules";
import { Block } from "./SettingsBlock";
import { AsyncForm, errorText, Field, Modal, useRevealError } from "./ui";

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

type FieldName = "currentPassword" | "newPassword" | "confirmPassword";

/** A refusal about one field, with the text shown under it. */
interface FieldRefusal {
  field: FieldName;
  message: string;
}

// The refusals that are about one field. Any other (the sign-in pause, a
// session that ended, a failed request) is about the form, not a field.
const FIELD_OF_REFUSAL = new Map<string, FieldName>([
  [PASSWORDS_DIFFER, "confirmPassword"],
  [CURRENT_PASSWORD_WRONG, "currentPassword"],
  [PASSWORD_UNCHANGED, "newPassword"],
  [PASSWORD_LENGTH_MESSAGE, "newPassword"],
  [PASSWORD_COMMON_MESSAGE, "newPassword"],
]);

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
  const [refusal, setRefusal] = useState<FieldRefusal | null>(null);
  const { alertRef, rememberOrigin } = useRevealError(refusal?.message ?? "");
  async function submit(data: FormData) {
    setRefusal(null);
    try {
      await changePassword(backend!, data);
    } catch (error) {
      const message = errorText(error);
      const field = FIELD_OF_REFUSAL.get(message);
      if (!field) throw error;
      setRefusal({ field, message });
      return;
    }
    onChanged();
  }
  return (
    <Modal title="Change password" onClose={onClose}>
      {/* The submit event passes here first, so a refusal can give focus back
          to the field or button the change started from. */}
      <div onSubmitCapture={rememberOrigin}>
        <AsyncForm
          disabled={!live}
          submitLabel="Change password"
          onSubmit={submit}
        >
          <PasswordFields refusal={refusal} alertRef={alertRef} />
        </AsyncForm>
      </div>
    </Modal>
  );
}

async function changePassword(backend: Backend, data: FormData) {
  const next = String(data.get("newPassword") ?? "");
  // Checked here so a typo never reaches the server, where a wrong current
  // password would also spend a failed-sign-in attempt.
  if (next !== String(data.get("confirmPassword") ?? ""))
    throw new Error(PASSWORDS_DIFFER);
  await backend.changeMyPassword(
    String(data.get("currentPassword") ?? ""),
    next,
  );
}

const CURRENT_PASSWORD_INPUT = {
  type: "password",
  required: true,
  autoComplete: "current-password",
};
const NEW_PASSWORD_INPUT = {
  type: "password",
  minLength: PASSWORD_MIN_LENGTH,
  maxLength: PASSWORD_MAX_LENGTH,
  required: true,
  autoComplete: "new-password",
};

type PasswordFieldsProps = {
  refusal: FieldRefusal | null;
  alertRef: RefObject<HTMLParagraphElement | null>;
};

function PasswordFields(props: PasswordFieldsProps) {
  return (
    <>
      <PasswordField
        label="Current password"
        name="currentPassword"
        input={CURRENT_PASSWORD_INPUT}
        {...props}
      />
      <PasswordField
        label="New password"
        name="newPassword"
        hint={`At least ${PASSWORD_MIN_LENGTH} characters; common passwords are refused.`}
        input={NEW_PASSWORD_INPUT}
        {...props}
      />
      <PasswordField
        label="Confirm new password"
        name="confirmPassword"
        input={NEW_PASSWORD_INPUT}
        {...props}
      />
    </>
  );
}

// The refusal sits directly under its field and is named by the field's
// aria-describedby after the hint, so a screen reader reads both with it.
function PasswordField({
  label,
  hint,
  name,
  input,
  refusal,
  alertRef,
}: PasswordFieldsProps & {
  label: string;
  hint?: string;
  name: FieldName;
  input: InputHTMLAttributes<HTMLInputElement>;
}) {
  const errorId = useId() + "-error";
  const message = refusal?.field === name ? refusal.message : undefined;
  return (
    <>
      <Field label={label} hint={hint}>
        <PasswordInput
          name={name}
          errorId={message ? errorId : undefined}
          {...input}
        />
      </Field>
      {message && (
        <p id={errorId} ref={alertRef} role="alert" className="error">
          {message}
        </p>
      )}
    </>
  );
}

// Field hands `id` and `aria-describedby` (the hint) to its child; the
// refusal, when there is one, joins the description after the hint.
function PasswordInput({
  id,
  "aria-describedby": hintId,
  errorId,
  ...input
}: InputHTMLAttributes<HTMLInputElement> & { errorId?: string }) {
  const describedBy = [hintId, errorId].filter(Boolean).join(" ");
  return (
    <input
      id={id}
      aria-invalid={errorId ? true : undefined}
      aria-describedby={describedBy || undefined}
      {...input}
    />
  );
}
