/**
 * Responsibility: Settings → AI → Ask AI: on or off, the provider, model,
 *   API address, monthly cap and prices, this month's spend, and the
 *   provider's key.
 * Layer: UI. React components; system administrators only. They see whether
 *   a key is saved, never the key.
 * Dependencies: react, src/data (errors, store), src/domain
 *   (assistantProviders, assistantSettings), ./assistantSettingsForm, ./design,
 *   ./demoNotice, ./SettingsBlock, ./ui.
 *
 * The block renders nothing for anyone else, whatever section holds it; the
 * server refuses them too. A key is typed in a dialog mounted only while it
 * is open, and is cleared when it saves or closes, so no field of this page
 * holds one after that.
 */
import { useEffect, useState } from "react";
import type { Backend } from "../data/backend";
import { errorText, isStaleSave } from "../data/errors";
import { useWorkspace } from "../data/store";
import {
  ASSISTANT_PROVIDERS,
  ASSISTANT_PROVIDER_ORDER,
  type AssistantProvider,
  type AssistantProviderInfo,
} from "../domain/assistantProviders";
import type {
  AssistantSettings as Settings,
  AssistantStatus,
} from "../domain/assistantSettings";
import {
  KEY_CHANGE_NOTICE,
  NEAR_CAP_NOTICE,
  OTHER_ADDRESS_NOTICE,
  SAVE_FIRST_NOTICE,
  SETTINGS_FAILED,
  assistantPill,
  checkSettings,
  chooseModel,
  chooseProvider,
  isDirty,
  leavesKeyUnusable,
  monthLine,
  numbersOf,
  showsPrices,
  submitKey,
  type Entries,
  type NumberDraft,
  type NumberField,
} from "./assistantSettingsForm";
import { DEMO_KEYS_UNAVAILABLE } from "./demoNotice";
import { NoticeBar, StatusPill, Switch } from "./design";
import { IntegrationRow, UpdateButton } from "./SettingsBlock";
import { Field, Modal } from "./ui";

const NAME = "Ask AI";
const LOAD_FAILED = "Could not load Ask AI settings. Reconnect and reload.";
const NO_CONNECTION = "Connect to the live app to set up Ask AI.";
const SETTINGS_SAVED = "Ask AI settings saved.";
const KEY_SAVED = "Ask AI key saved.";

/**
 * The Ask AI panel of Settings → AI: a status pill, "This month: $X of
 * $cap" with a warning near the cap, the settings form (refused with the
 * domain's messages, such as the $200 ceiling), and the key's Update…
 * button. Saving needs a connection; the demo has no form and says so.
 *
 * @returns Nothing for anyone but a system administrator.
 */
export function AssistantSettings() {
  const isAdmin = useWorkspace((x) => !!x.snapshot?.user.isAdmin);
  const demo = useWorkspace((x) => x.demo);
  const load = useStatus(isAdmin && !demo);
  if (!isAdmin) return null;
  if (demo) return <DemoRow />;
  if (!load.status) return <PendingRow error={load.error} />;
  return (
    <AssistantRow
      status={load.status}
      notice={load.notice}
      onChanged={load.changed}
    />
  );
}

function useStatus(wanted: boolean) {
  const backend = useWorkspace((x) => x.backend);
  const connected = useWorkspace((x) => x.connected);
  const [status, setStatus] = useState<AssistantStatus>();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loads, setLoads] = useState(0);
  useEffect(() => {
    if (!wanted || !backend) return;
    let active = true;
    backend.assistantStatus().then(
      (value) => active && setStatus(value),
      // Without a status there is no form to show; the message names the
      // fix whatever the cause.
      () => active && setError(LOAD_FAILED),
    );
    return () => {
      active = false;
    };
  }, [backend, connected, wanted, loads]);
  function changed(message: string) {
    setNotice(message);
    setLoads((count) => count + 1);
  }
  return { status, error, notice, changed };
}

function DemoRow() {
  return (
    <IntegrationRow
      name={NAME}
      status={{ tone: "neutral", label: "Off" }}
      summary="Not set up in the demo."
    >
      <p className="set-hint">{DEMO_KEYS_UNAVAILABLE}</p>
    </IntegrationRow>
  );
}

function PendingRow({ error }: { error: string }) {
  return (
    <IntegrationRow
      name={NAME}
      status={{ tone: "neutral", label: error ? "Unavailable" : "Loading" }}
      summary={
        error ? <span role="alert">{error}</span> : "Loading Ask AI settings…"
      }
    />
  );
}

function AssistantRow(props: {
  status: AssistantStatus;
  notice: string;
  onChanged: (message: string) => void;
}) {
  const { status, notice, onChanged } = props;
  return (
    <IntegrationRow
      name={NAME}
      status={assistantPill(status)}
      summary={monthLine(status)}
    >
      {status.nearCap && <NoticeBar tone="warn">{NEAR_CAP_NOTICE}</NoticeBar>}
      <SettingsAndKey
        key={status.settings.version}
        status={status}
        onChanged={onChanged}
      />
      {notice && <p role="status">{notice}</p>}
    </IntegrationRow>
  );
}

// The form's entries live here so the key row can tell whether the form holds
// an unsaved change. Keyed by version, a save or a reload starts both afresh.
function SettingsAndKey(props: {
  status: AssistantStatus;
  onChanged: (message: string) => void;
}) {
  const { status, onChanged } = props;
  const edit = useEntries(status.settings);
  return (
    <>
      <SettingsForm
        edit={edit}
        saved={status.settings}
        onSaved={() => onChanged(SETTINGS_SAVED)}
        onStale={onChanged}
      />
      <KeyRow
        status={status}
        unsaved={isDirty(status.settings, edit.entries)}
        onSaved={() => onChanged(KEY_SAVED)}
      />
    </>
  );
}

function SettingsForm(props: {
  edit: SettingsEdit;
  saved: Settings;
  onSaved: () => void;
  onStale: (message: string) => void;
}) {
  const { edit, saved, onSaved, onStale } = props;
  const offline = useWorkspace((x) => !x.online || !x.connected);
  const { busy, error, submit } = useSettingsSave(edit, onSaved, onStale);
  return (
    <form
      aria-label="Ask AI settings"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <SettingsFields edit={edit} saved={saved} busy={busy} />
      {(edit.problem || error) && (
        <p role="alert" className="error set-problem">
          {edit.problem || error}
        </p>
      )}
      <button className="button primary" disabled={busy || offline}>
        {busy ? "Saving…" : "Save Ask AI settings"}
      </button>
    </form>
  );
}

// Checks the entries first, so a refusal needs no connection and the server
// is asked only with settings it will accept.
function useSettingsSave(
  edit: SettingsEdit,
  onSaved: () => void,
  onStale: (message: string) => void,
) {
  const backend = useWorkspace((x) => x.backend);
  const { busy, error, run } = useRun(SETTINGS_FAILED, onStale);
  function submit() {
    if (busy) return;
    const check = checkSettings(edit.entries.fields, edit.entries.numbers);
    edit.refuse(check.ok ? "" : check.message);
    if (check.ok) void run(() => saveVia(backend, check.settings), onSaved);
  }
  return { busy, error, submit };
}

function saveVia(backend: Backend | null, settings: Settings) {
  return backend
    ? backend.saveAssistantSettings(settings)
    : Promise.reject(new Error(NO_CONNECTION));
}

function SettingsFields(props: {
  edit: SettingsEdit;
  saved: Settings;
  busy: boolean;
}) {
  const { edit, saved, busy } = props;
  const { fields, numbers } = edit.entries;
  return (
    <fieldset disabled={busy}>
      <Switch
        name="enabled"
        label="Ask AI on"
        checked={fields.enabled}
        onChange={(enabled) => edit.change({ enabled })}
      />
      <ProviderField provider={fields.provider} onChange={edit.setProvider} />
      {leavesKeyUnusable(saved, fields) && (
        <p className="set-hint" role="status">
          {KEY_CHANGE_NOTICE}
        </p>
      )}
      <ModelField
        provider={fields.provider}
        model={fields.model}
        onChange={edit.setModel}
      />
      {fields.provider === "other" && (
        <TextField
          label="API address"
          name="baseUrl"
          hint={OTHER_ADDRESS_NOTICE}
          value={fields.baseUrl}
          onChange={(baseUrl) => edit.change({ baseUrl })}
        />
      )}
      <NumberFields
        numbers={numbers}
        showPrices={edit.pricesShown}
        onChange={edit.setNumber}
      />
    </fieldset>
  );
}

function NumberFields(props: {
  numbers: NumberDraft;
  showPrices: boolean;
  onChange: (field: NumberField, value: string) => void;
}) {
  const { numbers, showPrices, onChange } = props;
  return (
    <>
      <TextField
        label="Monthly cap (US dollars)"
        name="monthlyCapUsd"
        decimal
        value={numbers.monthlyCapUsd}
        onChange={(value) => onChange("monthlyCapUsd", value)}
      />
      {showPrices && <PriceFields numbers={numbers} onChange={onChange} />}
    </>
  );
}

function PriceFields(props: {
  numbers: NumberDraft;
  onChange: (field: NumberField, value: string) => void;
}) {
  const { numbers, onChange } = props;
  return (
    <>
      <TextField
        label="Input $ per million tokens"
        name="inputUsdPerMillion"
        decimal
        value={numbers.inputUsdPerMillion}
        onChange={(value) => onChange("inputUsdPerMillion", value)}
      />
      <TextField
        label="Output $ per million tokens"
        name="outputUsdPerMillion"
        decimal
        value={numbers.outputUsdPerMillion}
        onChange={(value) => onChange("outputUsdPerMillion", value)}
      />
    </>
  );
}

function ProviderField(props: {
  provider: AssistantProvider;
  onChange: (provider: AssistantProvider) => void;
}) {
  const { provider, onChange } = props;
  return (
    <Field label="Provider">
      <select
        name="provider"
        value={provider}
        onChange={(event) =>
          onChange(
            ASSISTANT_PROVIDER_ORDER.find((p) => p === event.target.value) ??
              provider,
          )
        }
      >
        {ASSISTANT_PROVIDER_ORDER.map((p) => (
          <option key={p} value={p}>
            {ASSISTANT_PROVIDERS[p].label}
          </option>
        ))}
      </select>
    </Field>
  );
}

// Only the chosen provider's models are offered. A saved model it does not
// list stays as an option, so opening Settings never changes it; Other has
// no list, so its model is typed.
function ModelField(props: {
  provider: AssistantProvider;
  model: string;
  onChange: (model: string) => void;
}) {
  const { provider, model, onChange } = props;
  if (provider === "other")
    return (
      <TextField label="Model" name="model" value={model} onChange={onChange} />
    );
  const listed = ASSISTANT_PROVIDERS[provider].models.map((m) => m.id);
  const choices = listed.includes(model) ? listed : [...listed, model];
  return (
    <Field label="Model">
      <select
        name="model"
        value={model}
        onChange={(event) => onChange(event.target.value)}
      >
        {choices.map((id) => (
          <option key={id} value={id}>
            {id}
          </option>
        ))}
      </select>
    </Field>
  );
}

function TextField(props: {
  label: string;
  name: string;
  hint?: string;
  decimal?: boolean;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <Field label={props.label} hint={props.hint}>
      <input
        name={props.name}
        inputMode={props.decimal ? "decimal" : undefined}
        spellCheck={false}
        value={props.value}
        onChange={(event) => props.onChange(event.target.value)}
      />
    </Field>
  );
}

// The server seals a key for the provider and address it has saved, and saving
// a key reloads the form, so an unsaved change is saved before a key is typed.
// The dialog is also kept shut while one is held, whatever fires the button.
function KeyRow(props: {
  status: AssistantStatus;
  unsaved: boolean;
  onSaved: () => void;
}) {
  const { status, unsaved, onSaved } = props;
  const offline = useWorkspace((x) => !x.online || !x.connected);
  const [open, setOpen] = useState(false);
  const info = ASSISTANT_PROVIDERS[status.settings.provider];
  return (
    <div className="set-integration-row set-key-row">
      <KeyRowText info={info} configured={status.configured} />
      <UpdateButton
        label="Update Ask AI key"
        disabled={offline || unsaved}
        onClick={() => setOpen(true)}
      />
      {unsaved && <p className="set-hint">{SAVE_FIRST_NOTICE}</p>}
      {open && !unsaved && (
        <KeyDialog
          provider={info.label}
          version={status.settings.version}
          onClose={() => setOpen(false)}
          onSaved={() => {
            setOpen(false);
            onSaved();
          }}
        />
      )}
    </div>
  );
}

function KeyRowText(props: {
  info: AssistantProviderInfo;
  configured: boolean;
}) {
  const { info, configured } = props;
  return (
    <div className="set-integration-text">
      <div className="set-integration-title">
        <strong>{info.label} key</strong>
        <StatusPill tone={configured ? "good" : "warn"}>
          {configured ? "Key saved" : "No key"}
        </StatusPill>
      </div>
      {info.signUp && (
        <a
          className="set-line"
          href={info.signUp}
          target="_blank"
          rel="noreferrer"
        >
          {info.label} keys and sign-up
        </a>
      )}
    </div>
  );
}

// Mounted only while open, so each opening starts empty. The key is cleared
// when it saves and when the dialog closes, so none is left in state.
function KeyDialog(props: {
  provider: string;
  version: number;
  onClose: () => void;
  onSaved: () => void;
}) {
  const entry = useKeyEntry(props.version, props.onSaved);
  return (
    <Modal
      title="Update Ask AI key"
      onClose={() => {
        if (entry.busy) return;
        entry.clear();
        props.onClose();
      }}
    >
      <KeyForm provider={props.provider} entry={entry} />
    </Modal>
  );
}

function KeyForm(props: { provider: string; entry: KeyEntry }) {
  const { provider, entry } = props;
  return (
    <form
      aria-label="New Ask AI key"
      onSubmit={(event) => {
        event.preventDefault();
        void entry.save();
      }}
    >
      <p>
        Sealed on the server and never shown again. Used only while {provider}{" "}
        and this API address are chosen.
      </p>
      <KeyField value={entry.key} onChange={entry.setKey} />
      {entry.error && <p role="alert">{entry.error}</p>}
      <button className="button primary" disabled={entry.busy}>
        {entry.busy ? "Saving…" : "Save key"}
      </button>
    </form>
  );
}

// A password field that password managers are told to leave alone: this is a
// provider's secret, not a sign-in.
function KeyField(props: { value: string; onChange: (key: string) => void }) {
  const { value, onChange } = props;
  return (
    <Field label="New API key">
      <input
        name="key"
        type="password"
        required
        autoComplete="new-password"
        data-1p-ignore
        data-lpignore="true"
        data-bwignore
        spellCheck={false}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </Field>
  );
}

function useKeyEntry(version: number, onSaved: () => void) {
  const backend = useWorkspace((x) => x.backend);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function save() {
    // Enter in the field sends the form even as the button is disabled.
    if (busy) return;
    setBusy(true);
    setError("");
    const outcome = await submitKey(
      (input) => keyVia(backend, input),
      key,
      version,
    );
    setBusy(false);
    if (!outcome.ok) {
      setError(outcome.message);
      return;
    }
    setKey("");
    onSaved();
  }
  return { key, setKey, busy, error, save, clear: () => setKey("") };
}

function keyVia(
  backend: Backend | null,
  input: { key: string; version: number },
) {
  return backend
    ? backend.updateAssistantKey(input)
    : Promise.reject(new Error(NO_CONNECTION));
}

// Runs a save and shows the server's refusal, or `fallback` when it gave no
// words. A stale save is not an error to fix here: the form is reloaded.
function useRun(fallback: string, onStale: (message: string) => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function run(save: () => Promise<unknown>, onSaved: () => void) {
    setBusy(true);
    setError("");
    try {
      await save();
      onSaved();
    } catch (failure) {
      // A refusal is shown to the person who can act on it, not rethrown.
      const message = errorText(failure, fallback);
      if (isStaleSave(failure)) onStale(message);
      else setError(message);
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, run };
}

// The form's entries, and the refusal its last submit gave: a refusal per
// keystroke would be read out on every character. The price fields, once they
// have appeared, stay until the change is saved (the form is then keyed anew),
// so a price being typed never disappears under the person typing it.
function useEntries(saved: Settings) {
  const [entries, setEntries] = useState<Entries>(() => ({
    fields: saved,
    numbers: numbersOf(saved),
  }));
  const [problem, setProblem] = useState("");
  const [shown, setShown] = useState(false);
  const apply = (next: Entries) => {
    setEntries(next);
    if (showsPrices(saved, next)) setShown(true);
  };
  return {
    entries,
    problem,
    pricesShown: shown || showsPrices(saved, entries),
    refuse: setProblem,
    change: (part: Partial<Settings>) =>
      apply({ ...entries, fields: { ...entries.fields, ...part } }),
    setNumber: (field: NumberField, value: string) =>
      apply({
        ...entries,
        numbers: { ...entries.numbers, [field]: value },
      }),
    setProvider: (provider: AssistantProvider) =>
      apply(chooseProvider(entries, provider)),
    setModel: (model: string) => apply(chooseModel(entries, model)),
  };
}

type SettingsEdit = ReturnType<typeof useEntries>;
type KeyEntry = ReturnType<typeof useKeyEntry>;
