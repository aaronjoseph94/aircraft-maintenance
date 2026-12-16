/**
 * Responsibility: What the Ask AI settings form decides before anything is
 *   sent: the settings its entries make, the first thing to fix in them,
 *   whether it holds an unsaved change, whether it shows the price fields,
 *   whether a change leaves the saved key unusable, the status pill, and
 *   sending a typed key.
 * Layer: UI. Plain functions beside AssistantSettings.tsx; no React.
 * Dependencies: src/data/errors.ts, src/domain (assistantCap,
 *   assistantProviders, assistantSettings), ./SettingsBlock (type).
 *
 * The messages are the domain's, so the form refuses what the server would
 * refuse with the same words. A key is checked, trimmed and sent here, and
 * is never part of a message that comes back.
 */
import { errorText } from "../data/errors";
import { ASSISTANT_NEAR_CAP_FRACTION } from "../domain/assistantCap";
import {
  findAssistantModel,
  type AssistantProvider,
} from "../domain/assistantProviders";
import {
  assistantKeySchema,
  assistantSettingsSchema,
  withModel,
  withProvider,
  type AssistantSettings,
  type AssistantStatus,
} from "../domain/assistantSettings";
import type { IntegrationStatus } from "./SettingsBlock";

const PERCENT = 100;

/** Shown while a change would leave the saved key unusable. */
export const KEY_CHANGE_NOTICE =
  "Changing the provider means entering its key again.";
/** Shown beside the key button while the form holds an unsaved change. */
export const SAVE_FIRST_NOTICE =
  "Save the settings first. A key is sealed for the provider and API address as saved.";
/** Shown under the API address, where a question and record details go. */
export const OTHER_ADDRESS_NOTICE =
  "Questions and record details are sent to this address. Use only a provider your organization has an agreement with.";
/** Shown when saving the settings fails and the server gave no reason. */
export const SETTINGS_FAILED =
  "Unable to save Ask AI settings. Check connection and access.";
/** Shown when saving the key fails and the server gave no reason. */
export const KEY_FAILED =
  "Unable to save the key. Check it, the connection and access.";
/** The line for a spend that has reached the share of the cap. */
export const NEAR_CAP_NOTICE = `${Math.round(ASSISTANT_NEAR_CAP_FRACTION * PERCENT)}% of this month's Ask AI budget is used.`;

/** A number field of the form. */
export type NumberField =
  "monthlyCapUsd" | "inputUsdPerMillion" | "outputUsdPerMillion";
/** The form's numbers as typed, so a half-entered value can be edited. */
export type NumberDraft = Record<NumberField, string>;

/** What the form holds: the settings it edits and the numbers as typed. */
export interface Entries {
  fields: AssistantSettings;
  numbers: NumberDraft;
}

const EDITED_FIELDS = ["enabled", "provider", "model", "baseUrl"] as const;
const NUMBER_FIELDS: readonly NumberField[] = [
  "monthlyCapUsd",
  "inputUsdPerMillion",
  "outputUsdPerMillion",
];

/** Plain digits with an optional decimal point: "1e2" is not 100. */
const PLAIN_DECIMAL = /^(\d+(\.\d*)?|\.\d+)$/;

/** The settings the form could send, or the first thing to fix in them. */
export type SettingsCheck =
  { ok: true; settings: AssistantSettings } | { ok: false; message: string };

/** A key sent, or why it was not. The message never holds the key. */
export type KeyOutcome = { ok: true } | { ok: false; message: string };

/**
 * The numbers of saved settings as the form shows them.
 *
 * @param settings - The settings in force, or a provider's defaults.
 */
export function numbersOf(settings: AssistantSettings): NumberDraft {
  return {
    monthlyCapUsd: String(settings.monthlyCapUsd),
    inputUsdPerMillion: String(settings.inputUsdPerMillion),
    outputUsdPerMillion: String(settings.outputUsdPerMillion),
  };
}

/**
 * The entries after a provider is chosen.
 *
 * @param entries - What the form holds.
 * @param provider - The provider chosen.
 * @returns The provider's default model and list prices, no address unless
 *   it is Other (whose address is kept); the typed cap is kept.
 */
export function chooseProvider(
  { fields, numbers }: Entries,
  provider: AssistantProvider,
): Entries {
  const next = withProvider(fields, provider);
  return { fields: next, numbers: { ...numbers, ...priceEntries(next) } };
}

/**
 * The entries after a model is chosen or typed.
 *
 * @param entries - What the form holds.
 * @param model - The model's name.
 * @returns The model, with its list prices when the provider lists it; a
 *   typed or unlisted model keeps the prices as typed.
 */
export function chooseModel(
  { fields, numbers }: Entries,
  model: string,
): Entries {
  const next = withModel(fields, model);
  const listed = findAssistantModel(fields.provider, model);
  return {
    fields: next,
    numbers: listed ? { ...numbers, ...priceEntries(next) } : numbers,
  };
}

/**
 * Whether the price fields are shown. A listed model at its list price is
 * saved without showing them; they appear for a model the provider does not
 * list, or for prices that are not the list price, saved or typed. So a price
 * the administrator cannot see is never one that was typed or saved by hand.
 * This is the rule for the entries as they are now; the form keeps the fields
 * once they have appeared, until the change is saved.
 *
 * @param saved - The settings in force.
 * @param entries - What the form holds.
 */
export function showsPrices(
  saved: AssistantSettings,
  entries: Entries,
): boolean {
  const { fields, numbers } = entries;
  return (
    !atListPrices(saved.provider, saved.model, numbersOf(saved)) ||
    !atListPrices(fields.provider, fields.model, numbers)
  );
}

/**
 * Checks the form's entries against the domain's settings rules.
 *
 * @param fields - The settings with the fields the form edits as chosen.
 * @param numbers - The cap and prices as typed. An empty or non-decimal entry
 *   is not 0: it is refused with the field's own message.
 * @returns The settings to send (model and address trimmed), or the refusal
 *   text, one issue per line, such as "Enter a monthly cap from $0 to $200."
 */
export function checkSettings(
  fields: AssistantSettings,
  numbers: NumberDraft,
): SettingsCheck {
  const parsed = assistantSettingsSchema.safeParse({
    ...fields,
    monthlyCapUsd: typedNumber(numbers.monthlyCapUsd),
    inputUsdPerMillion: typedNumber(numbers.inputUsdPerMillion),
    outputUsdPerMillion: typedNumber(numbers.outputUsdPerMillion),
  });
  return parsed.success
    ? { ok: true, settings: parsed.data }
    : { ok: false, message: errorText(parsed.error) };
}

/**
 * Whether saving a change leaves the saved key unusable: the server binds a
 * key to the provider and, for "Other", the API address it was entered for.
 *
 * @param saved - The settings in force.
 * @param draft - The settings as edited.
 */
export function leavesKeyUnusable(
  saved: AssistantSettings,
  draft: AssistantSettings,
): boolean {
  if (draft.provider !== saved.provider) return true;
  return (
    draft.provider === "other" && draft.baseUrl.trim() !== saved.baseUrl.trim()
  );
}

/**
 * Whether the form holds a change that is not saved yet.
 *
 * The key button waits on this, not only on {@link leavesKeyUnusable}: saving
 * a key reloads the form and drops what was typed, and a key is sealed for
 * the provider and address as saved, so every change is saved first.
 *
 * @param saved - The settings in force.
 * @param entries - What the form holds. A number is compared as typed.
 */
export function isDirty(saved: AssistantSettings, entries: Entries): boolean {
  const typed = numbersOf(saved);
  return (
    EDITED_FIELDS.some((field) => entries.fields[field] !== saved[field]) ||
    NUMBER_FIELDS.some((field) => entries.numbers[field] !== typed[field])
  );
}

/**
 * What the status pill of the Ask AI row says.
 *
 * @param status - Ask AI's status.
 * @returns Off while it is off, On with a key saved for the chosen provider,
 *   otherwise Needs a key.
 */
export function assistantPill(status: AssistantStatus): IntegrationStatus {
  if (!status.settings.enabled) return { tone: "neutral", label: "Off" };
  return status.configured
    ? { tone: "good", label: "On" }
    : { tone: "warn", label: "Needs a key" };
}

/**
 * The "This month" line of the row.
 *
 * @param status - Ask AI's status.
 * @returns For example "This month: $1.50 of $25.00".
 */
export function monthLine(status: AssistantStatus): string {
  return `This month: ${dollars(status.spentUsd)} of ${dollars(status.settings.monthlyCapUsd)}`;
}

/**
 * Checks a typed key and sends it once.
 *
 * @param send - Saves a key for the settings version the form was loaded with.
 * @param typed - The key as pasted; surrounding spaces are dropped.
 * @param version - The settings version the form was loaded with.
 * @returns ok, or the domain's key message for a key it refuses, or the
 *   server's refusal as written. A refusal that quotes the key is replaced by
 *   {@link KEY_FAILED}.
 */
export async function submitKey(
  send: (input: { key: string; version: number }) => Promise<unknown>,
  typed: string,
  version: number,
): Promise<KeyOutcome> {
  const parsed = assistantKeySchema.safeParse(typed);
  if (!parsed.success)
    return { ok: false, message: errorText(parsed.error, KEY_FAILED) };
  const key = parsed.data;
  try {
    await send({ key, version });
    return { ok: true };
  } catch (failure) {
    const message = errorText(failure, KEY_FAILED);
    return { ok: false, message: message.includes(key) ? KEY_FAILED : message };
  }
}

function atListPrices(
  provider: AssistantProvider,
  model: string,
  numbers: NumberDraft,
): boolean {
  const listed = findAssistantModel(provider, model);
  return (
    !!listed &&
    typedNumber(numbers.inputUsdPerMillion) ===
      listed.prices.inputUsdPerMillion &&
    typedNumber(numbers.outputUsdPerMillion) ===
      listed.prices.outputUsdPerMillion
  );
}

function priceEntries(settings: AssistantSettings) {
  return {
    inputUsdPerMillion: String(settings.inputUsdPerMillion),
    outputUsdPerMillion: String(settings.outputUsdPerMillion),
  };
}

function typedNumber(text: string): number {
  const trimmed = text.trim();
  return PLAIN_DECIMAL.test(trimmed) ? Number(trimmed) : Number.NaN;
}

function dollars(amount: number): string {
  return amount.toLocaleString("en-US", { style: "currency", currency: "USD" });
}
