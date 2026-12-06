/**
 * Responsibility: Settings → System → Flight tracking: on or off, the
 *   provider, its API key and the monthly budget in US dollars, with this
 *   month's spend.
 * Layer: UI. React components; system administrators only. They see the
 *   status the snapshot carries, never a stored key.
 * Dependencies: react, src/data/store.ts, src/data/backend.ts (type),
 *   src/domain (monthlyCap, readings, rejection, tracking,
 *   trackingProviders, trackingTypes), ./design, ./SettingsBlock, ./ui,
 *   src/styles/tracking.css.
 *
 * One dollar figure sets both limits the server keeps: the cap, and the
 * budget in the provider's own unit (budgetForCap). Prices keep their saved
 * values; the form no longer edits them. Keys belong to the customer: typed
 * here, sealed on the server, never sent back.
 */
import { useId, useState, type FormEvent } from "react";
import type { Backend } from "../data/backend";
import { useWorkspace } from "../data/store";
import { MAX_MONTHLY_CAP_USD, isWholeCents } from "../domain/monthlyCap";
import { numberEntryProblem } from "../domain/readings";
import { STALE_RECORD_MESSAGE } from "../domain/rejection";
import {
  TRACKING_PROVIDERS,
  budgetForCap,
  fromMillionths,
  toMillionths,
} from "../domain/tracking";
import { TRACKING_ADAPTERS } from "../domain/trackingProviders";
import type {
  TrackingProvider,
  TrackingSettings as Settings,
  TrackingStatus,
} from "../domain/trackingTypes";
import { Switch } from "./design";
import { IntegrationRow, type IntegrationStatus } from "./SettingsBlock";
import { Field, errorText } from "./ui";
import "../styles/tracking.css";

const BUDGET_PROBLEM = `Enter a monthly budget over $0 and up to $${MAX_MONTHLY_CAP_USD}.`;
const CENTS_PROBLEM = "Enter the monthly budget in whole cents, as in 12.34.";
const SAVE_FAILED =
  "Unable to save tracking settings. Check the key, connection and access.";
// After the key went through, "check the key" would send the person the
// wrong way, so a failed save says the key is safe, then why the rest is not.
const KEY_SAVED = "The key was saved, but the settings were not.";
const KEY_KEPT_ADVICE = "Check the connection and access, then save again.";
const KEY_SAVED_PLACEHOLDER = "Saved. Leave blank to keep it.";
const SAVED_NOTICE = "Flight tracking settings saved.";
// Plain digits with an optional decimal point; "1e1" and "0x10" are not
// amounts of dollars.
const DOLLARS = /^(\d+(\.\d*)?|\.\d+)$/;

/** What the person typed and chose in the form. */
export interface TrackingForm {
  enabled: boolean;
  provider: TrackingProvider;
  /** A new key for `provider`; blank keeps the saved one. */
  key: string;
  /** The monthly budget in US dollars, as typed. */
  budget: string;
}

/** How far a save got, so a retry carries on from there. */
export interface SaveOutcome {
  /** The settings version the next save carries. */
  version: number;
  /** The provider whose key this attempt saved, when it did. */
  keyProvider?: TrackingProvider;
  /** The refusal to show; "" when everything was saved. */
  error: string;
  /** The settings changed under the form: reload it instead of retrying. */
  stale?: boolean;
}

/**
 * The Flight tracking panel of Settings → System: an On, Off or Needs a key
 * pill, this month's dollar spend against the monthly budget, and one form
 * for on/off, provider, API key and monthly budget. Saving needs a
 * connection; a typed key is saved first, then the settings.
 *
 * @returns Nothing for anyone but a system administrator, or before the
 *   snapshot carries the tracking status.
 */
export function TrackingSettings() {
  const s = useWorkspace((x) => x.snapshot);
  const demo = useWorkspace((x) => x.demo);
  const [notice, setNotice] = useState("");
  // A new generation reloads the form from the snapshot after a stale save.
  const [generation, setGeneration] = useState(0);
  const status = s?.tracking?.status;
  if (!s?.user.isAdmin || !status) return null;
  return (
    <IntegrationRow
      name="Flight tracking"
      status={trackingPill(status)}
      summary={monthLine(status)}
    >
      {status.nearCap && (
        <p role="alert">80% of this month's tracking budget is used.</p>
      )}
      <p className="set-hint">On request only; stops at the monthly budget.</p>
      <SettingsForm
        key={generation}
        status={status}
        onStart={() => setNotice("")}
        onSaved={() => setNotice(SAVED_NOTICE)}
        onStale={(message) => {
          setNotice(message);
          setGeneration(generation + 1);
        }}
      />
      {notice && <p role="status">{notice}</p>}
      {demo && (
        <p className="set-hint">
          The demo checks a key and then drops it; its lookups use sample data.
        </p>
      )}
    </IntegrationRow>
  );
}

function SettingsForm({
  status,
  onStart,
  onSaved,
  onStale,
}: {
  status: TrackingStatus;
  onStart: () => void;
  onSaved: () => void;
  onStale: (message: string) => void;
}) {
  const { online, connected } = useWorkspace();
  const edit = useFormEntries(status);
  const { busy, error, save } = useSaveSettings(status, edit, onSaved, onStale);
  return (
    <form
      aria-label="Flight tracking settings"
      className="tracking-settings"
      onSubmit={submitHandler(edit, save, onStart)}
    >
      <SettingsFields status={status} edit={edit} busy={busy} />
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <button
        className="button primary"
        disabled={busy || !online || !connected}
      >
        {busy ? "Saving…" : "Save tracking settings"}
      </button>
    </form>
  );
}

// "Saved" is about the last save: it goes as soon as another is tried, even
// one the budget field refuses. The budget is checked here, on submit, so its
// refusal is read out once; a refusal per keystroke would be read out on
// every character.
function submitHandler(
  edit: FormEntries,
  save: () => Promise<void>,
  onStart: () => void,
) {
  return (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    onStart();
    const problem = budgetProblem(edit.budget);
    edit.refuseBudget(problem);
    if (!problem) void save();
  };
}

function SettingsFields({
  status,
  edit,
  busy,
}: {
  status: TrackingStatus;
  edit: FormEntries;
  busy: boolean;
}) {
  return (
    <fieldset disabled={busy}>
      <Switch
        name="enabled"
        label="Tracking on"
        checked={edit.enabled}
        onChange={edit.setEnabled}
      />
      <ProviderField provider={edit.provider} onChange={edit.setProvider} />
      <KeyField
        value={edit.key}
        saved={keyIsSaved(status, edit)}
        onChange={edit.setKey}
      />
      <BudgetField
        value={edit.budget}
        error={edit.budgetError}
        onChange={edit.setBudget}
      />
    </fieldset>
  );
}

// Only the saved provider's key is reported (TrackingStatus.configured); a
// key this form saved counts for the provider it was saved for.
function keyIsSaved(status: TrackingStatus, edit: FormEntries): boolean {
  const savedProvider = status.configured && edit.provider === status.provider;
  return savedProvider || edit.provider === edit.keyProvider;
}

function KeyField({
  value,
  saved,
  onChange,
}: {
  value: string;
  saved: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <Field label="API key">
      <input
        name="key"
        type="password"
        autoComplete="off"
        spellCheck={false}
        placeholder={saved ? KEY_SAVED_PLACEHOLDER : undefined}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </Field>
  );
}

// The refusal sits directly under the field and is named by its
// aria-describedby after the hint, so a screen reader reads both with it.
function BudgetField({
  value,
  error,
  onChange,
}: {
  value: string;
  error: string;
  onChange: (value: string) => void;
}) {
  const errorId = useId() + "-error";
  return (
    <div className="tracking-budget">
      <Field
        label="Monthly budget (US dollars)"
        hint="Plan fees aren't counted; pick a plan that fits the budget."
      >
        <BudgetInput
          value={value}
          errorId={error ? errorId : undefined}
          onChange={onChange}
        />
      </Field>
      {error && (
        <p id={errorId} role="alert" className="error">
          {error}
        </p>
      )}
    </div>
  );
}

// Field hands `id` and `aria-describedby` (the hint) to its child; the error,
// when there is one, joins the description.
function BudgetInput({
  id,
  "aria-describedby": hintId,
  errorId,
  value,
  onChange,
}: {
  id?: string;
  "aria-describedby"?: string;
  errorId?: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const describedBy = [hintId, errorId].filter(Boolean).join(" ");
  return (
    <input
      id={id}
      name="monthlyBudgetUsd"
      inputMode="decimal"
      aria-required="true"
      aria-invalid={errorId ? true : undefined}
      aria-describedby={describedBy || undefined}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

function ProviderField({
  provider,
  onChange,
}: {
  provider: TrackingProvider;
  onChange: (provider: TrackingProvider) => void;
}) {
  return (
    <Field label="Provider">
      <select
        name="provider"
        value={provider}
        onChange={(e) => onChange(e.target.value as TrackingProvider)}
      >
        {TRACKING_PROVIDERS.map((p) => (
          <option key={p} value={p}>
            {TRACKING_ADAPTERS[p].name}
          </option>
        ))}
      </select>
    </Field>
  );
}

// The entries start from the saved settings and are kept across a failed
// save, with the version the next save carries and the key already saved.
function useFormEntries(status: TrackingStatus) {
  const [enabled, setEnabled] = useState(status.enabled);
  const [provider, setProvider] = useState(status.provider);
  const [key, setKey] = useState("");
  const [budget, setBudget] = useState(() => plainDecimal(limitUsd(status)));
  const [budgetError, setBudgetError] = useState("");
  const [version, setVersion] = useState(status.version);
  const [keyProvider, setKeyProvider] = useState<TrackingProvider>();
  return {
    ...{ enabled, provider, key, budget, budgetError, version, keyProvider },
    ...{ setEnabled, setProvider, setKey, refuseBudget: setBudgetError },
    // Typing again withdraws the refusal; the next submit judges the new text.
    setBudget: (value: string) => {
      setBudget(value);
      setBudgetError("");
    },
    // A saved key is not sent again, so its field empties.
    applyOutcome: (outcome: SaveOutcome) => {
      setVersion(outcome.version);
      if (!outcome.keyProvider) return;
      setKeyProvider(outcome.keyProvider);
      setKey("");
    },
  };
}

type FormEntries = ReturnType<typeof useFormEntries>;

function useSaveSettings(
  status: TrackingStatus,
  edit: FormEntries,
  onSaved: () => void,
  onStale: (message: string) => void,
) {
  const backend = useWorkspace((x) => x.backend);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function save() {
    setBusy(true);
    setError("");
    try {
      const outcome = await saveTrackingForm(
        backend!,
        status,
        edit,
        edit.version,
      );
      edit.applyOutcome(outcome);
      if (!outcome.error) onSaved();
      else if (outcome.stale) onStale(outcome.error);
      else setError(outcome.error);
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, save };
}

/**
 * Saves what the form holds: a typed key first, then the settings at the
 * next version (a key save bumps it by one, convex/trackingSettings). One
 * dollar figure sets the cap and the budget in the provider's unit, and the
 * saved prices go back unchanged. Nothing is saved when the budget cannot be
 * worked out, so a key never goes through ahead of settings that were never
 * going to save.
 *
 * @param backend - Where the key and the settings go.
 * @param status - The saved settings, for the prices.
 * @param form - What the person typed and chose; the key is trimmed.
 * @param version - The settings version the form was loaded with, plus one
 *   for each key this form has since saved.
 * @returns How far it got, never a throw: the version to carry on with, the
 *   provider whose key was saved, and the refusal ("" when all went
 *   through): {@link budgetProblem}'s before anything is sent, else the
 *   server's words, or advice when it gave none, after "The key was saved,
 *   but the settings were not." when the key had gone through. `stale` is
 *   set when the settings changed under the form.
 */
export async function saveTrackingForm(
  backend: Pick<Backend, "updateTrackingKey" | "saveTrackingSettings">,
  status: TrackingStatus,
  form: TrackingForm,
  version: number,
): Promise<SaveOutcome> {
  const outcome: SaveOutcome = { version, error: budgetProblem(form.budget) };
  if (outcome.error) return outcome;
  const key = form.key.trim();
  try {
    const settings = settingsFor(status, form);
    if (key) {
      const { provider } = form;
      await backend.updateTrackingKey({ provider, key, version });
      outcome.version += 1;
      outcome.keyProvider = provider;
    }
    await backend.saveTrackingSettings({
      ...settings,
      version: outcome.version,
    });
    outcome.version += 1;
  } catch (failure) {
    const words = errorText(failure, "");
    outcome.stale = words === STALE_RECORD_MESSAGE;
    outcome.error = failureMessage(words, outcome.keyProvider !== undefined);
  }
  return outcome;
}

// The server's words when it gave some. Once the key went through they follow
// the sentence that says so; without words the advice does.
function failureMessage(words: string, keySaved: boolean): string {
  if (!keySaved) return words || SAVE_FAILED;
  return `${KEY_SAVED} ${words || KEY_KEPT_ADVICE}`;
}

/**
 * What is wrong with the monthly budget as typed, in the words the person
 * sees; the server holds the same range.
 *
 * @param entered - The budget in US dollars, as typed.
 * @returns "" for a plain number of whole cents over 0 and at most the
 *   largest cap; the number-entry message for a comma or an exponent; "Enter
 *   the monthly budget in whole cents, as in 12.34." for fractions of a
 *   cent; otherwise "Enter a monthly budget over $0 and up to $200."
 */
export function budgetProblem(entered: string): string {
  const text = entered.trim();
  const refusal = numberEntryProblem(text);
  if (refusal) return refusal;
  const usd = DOLLARS.test(text) ? Number(text) : Number.NaN;
  if (!(usd > 0 && usd <= MAX_MONTHLY_CAP_USD)) return BUDGET_PROBLEM;
  return isWholeCents(usd) ? "" : CENTS_PROBLEM;
}

function settingsFor(status: TrackingStatus, form: TrackingForm): Settings {
  const settings: Settings = {
    enabled: form.enabled,
    provider: form.provider,
    monthlyCapUsd: Number(form.budget.trim()),
    monthlyBudget: 0,
    prices: status.prices,
    version: status.version,
  };
  return { ...settings, monthlyBudget: budgetForCap(settings) };
}

// The dollars the saved budget lets tracking spend. That is the cap, unless
// the budget was saved lower (before the cap was settable): then the form
// shows the lower figure, so saving it unchanged does not raise the limit.
function limitUsd(status: TrackingStatus): number {
  const { monthlyCapUsd, monthlyBudget, prices, provider } = status;
  const { unit, usdPerCredit = 0 } = prices[provider];
  if (unit === "credits" && !usdPerCredit) return monthlyCapUsd;
  if (budgetForCap(status) === monthlyBudget) return monthlyCapUsd;
  const worth = unit === "usd" ? monthlyBudget : monthlyBudget * usdPerCredit;
  return fromMillionths(toMillionths(worth));
}

function trackingPill(status: TrackingStatus): IntegrationStatus {
  if (!status.enabled) return { tone: "neutral", label: "Off" };
  return status.configured
    ? { tone: "good", label: "On" }
    : { tone: "warn", label: "Needs a key" };
}

// The month's dollar spend across every provider, against the budget.
function monthLine(status: TrackingStatus): string {
  return `This month: ${dollars(status.spentUsd)} of ${dollars(limitUsd(status))}`;
}

function dollars(amount: number) {
  return amount.toLocaleString("en-US", { style: "currency", currency: "USD" });
}

// The budget field takes digits: String() writes a tiny amount as "1e-7",
// which the field itself refuses. Six places are the millionths the budget
// counts in.
function plainDecimal(amount: number): string {
  return amount.toLocaleString("en-US", {
    useGrouping: false,
    maximumFractionDigits: 6,
  });
}
