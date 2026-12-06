/**
 * Responsibility: The price table of Settings → System → Flight tracking:
 *   each provider's price per call and, for a credit plan, the dollars one
 *   credit costs, as the form edits them.
 * Layer: UI. A collapsed form section and its text-to-number conversion;
 *   the settings form saves it.
 * Dependencies: src/domain (tracking, trackingProviders, trackingTypes),
 *   ./ui (Field).
 *
 * The budget counts each call at these prices, so a table that undercuts the
 * provider's bill undercounts the spend (docs/flight-tracking.md).
 */
import { TRACKING_PROVIDERS } from "../domain/tracking";
import { providerServes } from "../domain/trackingProviders";
import type { TrackingPrices, TrackingProvider } from "../domain/trackingTypes";
import { Field } from "./ui";

type PriceTable = Record<TrackingProvider, TrackingPrices>;
type PriceKey = "position" | "flights" | "track" | "usdPerCredit";

/** The price table as the form holds it: each field as typed. */
export type PriceDraft = Record<TrackingProvider, Record<PriceKey, string>>;

const CALLS = [
  ["position", "Position"],
  ["flights", "Flights"],
  ["track", "Track"],
] as const;
const PRICE_NUMBER =
  "Enter each price and a credit's cost as a number above 0.";

/**
 * One value per provider, in the order the settings list them.
 *
 * @param make - The value for one provider.
 * @returns Every provider of `TRACKING_PROVIDERS`, each once.
 */
export function byProvider<T>(
  make: (provider: TrackingProvider) => T,
): Record<TrackingProvider, T> {
  return Object.fromEntries(
    TRACKING_PROVIDERS.map((provider) => [provider, make(provider)]),
  ) as Record<TrackingProvider, T>;
}

/**
 * A price table as the form first shows it.
 *
 * @param prices - The saved table.
 * @returns Every price as text; a missing credit cost as "".
 */
export function priceDraftOf(prices: PriceTable): PriceDraft {
  return byProvider((provider) => textOf(prices[provider]));
}

/**
 * The price table a draft describes, to save or to check.
 *
 * @param draft - As edited.
 * @param saved - The saved table, which fixes each provider's unit.
 * @returns Numbers as typed (NaN for text that is not one); a credit cost
 *   only for a credit plan, and none when left blank.
 */
export function pricesOf(draft: PriceDraft, saved: PriceTable): PriceTable {
  return byProvider((provider) =>
    numbersOf(draft[provider], saved[provider].unit),
  );
}

/**
 * What to fix before a price table can be saved, short of the domain's own
 * checks (trackingSettingsSchema), which word the rest.
 *
 * @returns "" when every price and every credit cost given is a number
 *   above 0; else one message for all of them.
 */
export function priceProblem(prices: PriceTable): string {
  const valid = TRACKING_PROVIDERS.map((p) => prices[p]).every(
    (p) =>
      [p.position, p.flights, p.track].every((n) => n > 0) &&
      (p.usdPerCredit === undefined || p.usdPerCredit > 0),
  );
  return valid ? "" : PRICE_NUMBER;
}

/**
 * The "Advanced: prices" section, collapsed until opened: per provider, the
 * price of each call it serves in its unit, and the dollars a credit costs
 * for a credit plan.
 *
 * @param props.names - Each provider's name, for its group's legend.
 * @param props.units - Each provider's unit, from the saved table.
 * @param props.onChange - Receives the whole draft after each edit.
 */
export function TrackingPriceFields({
  draft,
  names,
  units,
  onChange,
}: {
  draft: PriceDraft;
  names: Record<TrackingProvider, string>;
  units: Record<TrackingProvider, TrackingPrices["unit"]>;
  onChange: (draft: PriceDraft) => void;
}) {
  const edit = (provider: TrackingProvider, key: PriceKey, value: string) =>
    onChange({ ...draft, [provider]: { ...draft[provider], [key]: value } });
  return (
    <details className="tracking-prices">
      <summary>Advanced: prices</summary>
      <p className="set-hint">
        The budget uses these prices; check them against your plan first.
      </p>
      {TRACKING_PROVIDERS.map((provider) => (
        <ProviderPrices
          key={provider}
          provider={provider}
          name={names[provider]}
          unit={units[provider]}
          prices={draft[provider]}
          onChange={(key, value) => edit(provider, key, value)}
        />
      ))}
    </details>
  );
}

function ProviderPrices({
  provider,
  name,
  unit,
  prices,
  onChange,
}: {
  provider: TrackingProvider;
  name: string;
  unit: TrackingPrices["unit"];
  prices: Record<PriceKey, string>;
  onChange: (key: PriceKey, value: string) => void;
}) {
  const per = unit === "usd" ? "$ a call" : "credits a call";
  return (
    <fieldset>
      <legend>{name}</legend>
      {CALLS.filter(([key]) => providerServes(provider, key)).map(
        ([key, label]) => (
          <PriceInput
            key={key}
            name={`${provider}.${key}`}
            label={`${label} (${per})`}
            value={prices[key]}
            onChange={(value) => onChange(key, value)}
          />
        ),
      )}
      {unit === "credits" && (
        <PriceInput
          name={`${provider}.usdPerCredit`}
          label="Dollars a credit"
          value={prices.usdPerCredit}
          onChange={(value) => onChange("usdPerCredit", value)}
        />
      )}
    </fieldset>
  );
}

function PriceInput({
  name,
  label,
  value,
  onChange,
}: {
  name: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <Field label={label}>
      <input
        name={name}
        inputMode="decimal"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </Field>
  );
}

function textOf(p: TrackingPrices): Record<PriceKey, string> {
  return {
    position: String(p.position),
    flights: String(p.flights),
    track: String(p.track),
    usdPerCredit: p.usdPerCredit === undefined ? "" : String(p.usdPerCredit),
  };
}

function numbersOf(
  text: Record<PriceKey, string>,
  unit: TrackingPrices["unit"],
): TrackingPrices {
  const rate = text.usdPerCredit.trim();
  return {
    unit,
    position: Number(text.position),
    flights: Number(text.flights),
    track: Number(text.track),
    ...(unit === "credits" && rate !== "" && { usdPerCredit: Number(rate) }),
  };
}
