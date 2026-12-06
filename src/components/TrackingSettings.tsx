/**
 * Responsibility: Settings → System → Flight tracking: on or off, the
 *   provider, the monthly budget and this month's spend, and each provider's
 *   key and sign-up page.
 * Layer: UI. React components; system administrators only. They see the
 *   status the snapshot carries, never a stored key.
 * Dependencies: react, src/data/store.ts, src/domain (rejection, tracking,
 *   trackingProviders, trackingTypes), ./design, ./SettingsBlock,
 *   ./TrackingPrices, ./ui, src/styles/tracking.css.
 *
 * The budget is metered in the provider's own unit (dollars or credits);
 * the $50 ceiling applies to its dollar value. Keys belong to the customer:
 * typed here, sealed on the server, never sent back.
 */
import { useState } from "react";
import { useWorkspace } from "../data/store";
import {
  MONTHLY_BUDGET_CEILING_USD,
  TRACKING_PROVIDERS,
  assertBudgetWithinCeiling,
  defaultMonthlyBudget,
  trackingSettingsSchema,
  usdEquivalent,
} from "../domain/tracking";
import { Rejection } from "../domain/rejection";
import { TRACKING_ADAPTERS } from "../domain/trackingProviders";
import type {
  TrackingPrices,
  TrackingProvider,
  TrackingSettings as Settings,
  TrackingStatus,
} from "../domain/trackingTypes";
import { StatusPill, Switch } from "./design";
import {
  IntegrationRow,
  UpdateButton,
  type IntegrationStatus,
} from "./SettingsBlock";
import {
  TrackingPriceFields,
  byProvider,
  priceDraftOf,
  priceProblem,
  pricesOf,
  type PriceDraft,
} from "./TrackingPrices";
import { Field, Modal, errorText } from "./ui";
import "../styles/tracking.css";

interface ProviderInfo {
  name: string;
  /** Plans, prices and sign-up. */
  signUp: string;
  /** What the app cannot meter: the plan's fixed terms. */
  plan: string;
}

// Plans as the providers published them in December 2026; check them before
// choosing one. The links only open the provider's page in a new tab: the
// app itself calls providers from the server alone.
const PROVIDERS: Record<TrackingProvider, ProviderInfo> = {
  flightaware: {
    name: TRACKING_ADAPTERS.flightaware.name,
    signUp: "https://www.flightaware.com/commercial/aeroapi/",
    plan: "Billed per result set. Business use needs Standard ($100 monthly minimum).",
  },
  airnav: {
    name: TRACKING_ADAPTERS.airnav.name,
    signUp: "https://www.airnavradar.com/api",
    plan: "Monthly credit packs, no rollover; from $119.95 for 10,000 (unconfirmed).",
  },
  flightradar24: {
    name: TRACKING_ADAPTERS.flightradar24.name,
    signUp: "https://fr24api.flightradar24.com/subscriptions-and-credits",
    plan: "Positions only. Explorer: $9 a month, 30,000 credits, 8 per position. Data kept 30 days at most, credited.",
  },
};
const PROVIDER_NAMES = byProvider((provider) => PROVIDERS[provider].name);
const UNIT_NAMES = { usd: "US dollars", credits: "credits" } as const;
const BUDGET_NUMBER = "Enter the monthly budget as a number, 0 or more.";
const SAVE_FAILED =
  "Unable to save tracking settings. Check connection and access.";
const KEY_FAILED =
  "Unable to save the key. Check it, the connection and access.";

/**
 * The Flight tracking panel of Settings → System: whether tracking runs,
 * "This month: $X of $50" across providers, the active provider's budget
 * use in its unit, the form for on/off, provider, monthly budget and the
 * price table (refused with the domain's messages, such as the $50
 * ceiling), and each provider's Update… key button, plan note and sign-up
 * link. Saving needs a connection.
 *
 * @returns Nothing for anyone but a system administrator, or before the
 *   snapshot carries the tracking status.
 */
export function TrackingSettings() {
  const s = useWorkspace((x) => x.snapshot);
  const [notice, setNotice] = useState("");
  const status = s?.tracking?.status;
  if (!s?.user.isAdmin || !status) return null;
  return (
    <IntegrationRow
      name="Flight tracking"
      status={trackingPill(status)}
      summary={monthLine(status)}
    >
      <p>{budgetLine(status)}</p>
      {status.nearCap && (
        <p role="alert">80% of this month's tracking budget is used.</p>
      )}
      <p className="set-hint">On request only; stops at the monthly budget.</p>
      <SettingsForm
        key={status.version}
        status={status}
        onSaved={() => setNotice("Flight tracking settings saved.")}
      />
      {notice && <p role="status">{notice}</p>}
      <ProviderKeys status={status} onSaved={setNotice} />
    </IntegrationRow>
  );
}

function SettingsForm({
  status,
  onSaved,
}: {
  status: TrackingStatus;
  onSaved: () => void;
}) {
  const { backend, online, connected } = useWorkspace();
  const edit = useSettingsEdit(status);
  const { draft, problem } = edit;
  const { busy, error, run } = useSave(SAVE_FAILED);
  return (
    <form
      aria-label="Flight tracking settings"
      className="tracking-settings"
      onSubmit={(e) => {
        e.preventDefault();
        if (!problem)
          void run(() => backend!.saveTrackingSettings(draft), onSaved);
      }}
    >
      <SettingsFields status={status} edit={edit} busy={busy} />
      {(problem || error) && <p role="alert">{problem || error}</p>}
      <button
        className="button primary"
        disabled={busy || !online || !connected}
      >
        {busy ? "Saving…" : "Save tracking settings"}
      </button>
    </form>
  );
}

function SettingsFields({
  status,
  edit,
  busy,
}: {
  status: TrackingStatus;
  edit: SettingsEdit;
  busy: boolean;
}) {
  const { draft } = edit;
  return (
    <fieldset disabled={busy}>
      <Switch
        name="enabled"
        label="Tracking on"
        checked={draft.enabled}
        onChange={edit.setEnabled}
      />
      <ProviderField provider={draft.provider} onChange={edit.setProvider} />
      <BudgetField
        settings={draft}
        value={edit.budget}
        onChange={edit.setBudget}
      />
      {edit.budgetNote && (
        <p className="set-hint" role="status">
          {edit.budgetNote}
        </p>
      )}
      <PriceFields
        status={status}
        draft={edit.prices}
        onChange={edit.setPrices}
      />
    </fieldset>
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
            {PROVIDERS[p].name}
          </option>
        ))}
      </select>
    </Field>
  );
}

function BudgetField({
  settings,
  value,
  onChange,
}: {
  settings: Settings;
  value: string;
  onChange: (value: string) => void;
}) {
  const prices = settings.prices[settings.provider];
  const ceiling = `At most $${MONTHLY_BUDGET_CEILING_USD} a month.`;
  const rate = prices.usdPerCredit;
  const worth =
    rate !== undefined && rate > 0 && settings.monthlyBudget >= 0
      ? `Worth ${dollars(usdEquivalent(settings, settings.monthlyBudget))} at $${rate} a credit. `
      : "";
  return (
    <Field
      label={`Monthly budget (${UNIT_NAMES[prices.unit]})`}
      hint={worth + ceiling}
    >
      <input
        name="monthlyBudget"
        inputMode="decimal"
        required
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </Field>
  );
}

function PriceFields({
  status,
  draft,
  onChange,
}: {
  status: TrackingStatus;
  draft: PriceDraft;
  onChange: (draft: PriceDraft) => void;
}) {
  const units = byProvider((provider) => status.prices[provider].unit);
  return (
    <TrackingPriceFields
      draft={draft}
      names={PROVIDER_NAMES}
      units={units}
      onChange={onChange}
    />
  );
}

function ProviderKeys({
  status,
  onSaved,
}: {
  status: TrackingStatus;
  onSaved: (notice: string) => void;
}) {
  const demo = useWorkspace((x) => x.demo);
  return (
    <div className="tracking-providers">
      <h4>Providers</h4>
      <ul>
        {TRACKING_PROVIDERS.map((p) => (
          <ProviderRow key={p} provider={p} status={status} onSaved={onSaved} />
        ))}
      </ul>
      <p className="set-hint">
        Plan fees aren&apos;t counted; pick a plan that fits the budget.
      </p>
      {demo && (
        <p className="set-hint">
          The demo checks a key and then drops it; its lookups use sample data.
        </p>
      )}
    </div>
  );
}

function ProviderRow({
  provider,
  status,
  onSaved,
}: {
  provider: TrackingProvider;
  status: TrackingStatus;
  onSaved: (notice: string) => void;
}) {
  const { online, connected } = useWorkspace();
  const [open, setOpen] = useState(false);
  const name = PROVIDERS[provider].name;
  return (
    <li>
      <ProviderText provider={provider} status={status} />
      <UpdateButton
        label={`Update ${name} key`}
        disabled={!online || !connected}
        onClick={() => setOpen(true)}
      />
      {open && (
        <KeyDialog
          provider={provider}
          version={status.version}
          onClose={() => setOpen(false)}
          onSaved={() => {
            setOpen(false);
            onSaved(`${name} key saved.`);
          }}
        />
      )}
    </li>
  );
}

function ProviderText({
  provider,
  status,
}: {
  provider: TrackingProvider;
  status: TrackingStatus;
}) {
  const info = PROVIDERS[provider];
  return (
    <div className="tracking-provider-text">
      <p className="tracking-provider-name">
        <strong>{info.name}</strong>
        {provider === status.provider && <KeyPill status={status} />}
      </p>
      <p className="set-hint">{info.plan}</p>
      <a href={info.signUp} target="_blank" rel="noreferrer">
        {info.name} plans and sign-up
      </a>
    </div>
  );
}

// Only the active provider's key is reported (TrackingStatus.configured).
function KeyPill({ status }: { status: TrackingStatus }) {
  return status.configured ? (
    <StatusPill tone="good">Key saved</StatusPill>
  ) : (
    <StatusPill tone="warn">No key</StatusPill>
  );
}

// Mounted only while open, so each opening starts empty.
function KeyDialog({
  provider,
  version,
  onClose,
  onSaved,
}: {
  provider: TrackingProvider;
  version: number;
  onClose: () => void;
  onSaved: () => void;
}) {
  const backend = useWorkspace((x) => x.backend);
  const { busy, error, run } = useSave(KEY_FAILED);
  const name = PROVIDERS[provider].name;
  const save = (key: string) =>
    void run(
      () => backend!.updateTrackingKey({ provider, key, version }),
      onSaved,
    );
  return (
    <Modal
      title={`Update ${name} key`}
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <KeyForm name={name} busy={busy} error={error} onSubmit={save} />
    </Modal>
  );
}

function KeyForm({
  name,
  busy,
  error,
  onSubmit,
}: {
  name: string;
  busy: boolean;
  error: string;
  onSubmit: (key: string) => void;
}) {
  const [key, setKey] = useState("");
  return (
    <form
      aria-label={`New ${name} key`}
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit(key);
      }}
    >
      <p>
        Sealed on the server and never shown again. Used while {name} is the
        provider.
      </p>
      <KeyInput value={key} onChange={setKey} />
      {error && <p role="alert">{error}</p>}
      <button className="button primary" disabled={busy}>
        {busy ? "Saving…" : "Save key"}
      </button>
    </form>
  );
}

function KeyInput({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <Field label="New API key">
      <input
        name="key"
        type="password"
        required
        autoComplete="off"
        spellCheck={false}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </Field>
  );
}

// Runs a save, showing the server's refusal or `fallback` when it fails.
function useSave(fallback: string) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function run(save: () => Promise<unknown>, onSaved: () => void) {
    setBusy(true);
    setError("");
    try {
      await save();
      onSaved();
    } catch (failure) {
      setError(errorText(failure, fallback));
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, run };
}

// The form's entries, the settings they make, and what stops them saving.
function useSettingsEdit(status: TrackingStatus) {
  const [enabled, setEnabled] = useState(status.enabled);
  const [provider, setProvider] = useState(status.provider);
  const [budget, setBudget] = useState(String(status.monthlyBudget));
  const [budgetNote, setBudgetNote] = useState("");
  const [prices, setPrices] = useState(() => priceDraftOf(status.prices));
  const draft: Settings = {
    ...settingsOf(status),
    enabled,
    provider,
    monthlyBudget: Number(budget),
    prices: pricesOf(prices, status.prices),
  };
  // A budget means dollars or credits by provider, so none carries over.
  function chooseProvider(next: TrackingProvider) {
    const amount = defaultMonthlyBudget(draft.prices[next]);
    setProvider(next);
    setBudget(String(amount));
    setBudgetNote(budgetResetNote(next, draft.prices[next], amount));
  }
  return {
    draft,
    problem: settingsProblem(budget, draft),
    budget,
    budgetNote,
    prices,
    setEnabled,
    setProvider: chooseProvider,
    setBudget,
    setPrices,
  };
}

type SettingsEdit = ReturnType<typeof useSettingsEdit>;

function settingsOf(status: TrackingStatus): Settings {
  const { enabled, provider, monthlyBudget, monthlyCapUsd, prices, version } =
    status;
  return { enabled, provider, monthlyBudget, monthlyCapUsd, prices, version };
}

// "" when the settings can be saved; else what to fix first, in the
// domain's words where it has them (the schema, the $50 ceiling).
function settingsProblem(entered: string, settings: Settings): string {
  const amount = settings.monthlyBudget;
  if (!entered.trim() || !(amount >= 0)) return BUDGET_NUMBER;
  const prices = priceProblem(settings.prices);
  if (prices) return prices;
  const parsed = trackingSettingsSchema.safeParse(settings);
  if (!parsed.success) return errorText(parsed.error);
  try {
    assertBudgetWithinCeiling(settings);
    return "";
  } catch (refusal) {
    // The ceiling's Rejection is the answer; anything else is a defect.
    if (refusal instanceof Rejection) return refusal.message;
    throw refusal;
  }
}

// Says the budget moved and why: the unit it is now counted in.
function budgetResetNote(
  provider: TrackingProvider,
  prices: TrackingPrices,
  amount: number,
): string {
  const name = PROVIDERS[provider].name;
  const value =
    prices.unit === "usd" ? dollars(amount) : `${count(amount)} credits`;
  return `Budget reset to ${name}'s default, ${value}: it bills in ${UNIT_NAMES[prices.unit]}.`;
}

function trackingPill(status: TrackingStatus): IntegrationStatus {
  if (!status.enabled) return { tone: "neutral", label: "Off" };
  return status.configured
    ? { tone: "good", label: "On" }
    : { tone: "warn", label: "Needs a key" };
}

// The month's dollar spend across every provider, against the $50 ceiling.
function monthLine(status: TrackingStatus): string {
  return `This month: ${dollars(status.spentUsd)} of ${dollars(MONTHLY_BUDGET_CEILING_USD)}`;
}

// The active provider's budget use, in its unit (and dollars for credits).
function budgetLine(status: TrackingStatus): string {
  const { spent, monthlyBudget, provider } = status;
  const name = PROVIDERS[provider].name;
  if (status.unit === "usd")
    return `${name} budget: ${dollars(spent)} of ${dollars(monthlyBudget)}`;
  const settings = settingsOf(status);
  const worth = `${dollars(usdEquivalent(settings, spent))} of ${dollars(usdEquivalent(settings, monthlyBudget))}`;
  return `${name} budget: ${count(spent)} of ${count(monthlyBudget)} credits (${worth})`;
}

function dollars(amount: number) {
  return amount.toLocaleString("en-US", { style: "currency", currency: "USD" });
}

function count(amount: number) {
  return amount.toLocaleString("en-US");
}
