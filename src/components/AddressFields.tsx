/**
 * Responsibility: Structured address fields that a person checks and
 *   confirms, with a lookup that suggests matching addresses.
 * Layer: UI. Lookups go through the workspace backend; the address goes back
 *   through `onChange` or a hidden form input.
 * Dependencies: react, @phosphor-icons/react, src/data/store.ts,
 *   src/domain/addressLookup.ts, src/domain/addresses.ts, src/components/ui.tsx.
 */
import { useId, useState } from "react";
import { CheckCircle, Info } from "@phosphor-icons/react";
import { useWorkspace } from "../data/store";
import { lookupInput, type AddressSuggestion } from "../domain/addressLookup";
import {
  blankAddress,
  addressIssues,
  formatAddress,
  type Address,
} from "../domain/addresses";
import { errorText } from "./ui";

// In form order: where the address is, then who to reach there. Each field
// shows only its own name; screen readers hear the card's label before it.
const PLACE_INPUTS = [
  ["organization", "Company / organization"],
  ["street", "Street address"],
  ["street2", "Apartment / suite / building"],
  ["city", "City"],
  ["region", "State / province"],
  ["postalCode", "ZIP / postal code"],
  ["country", "Country"],
] as const;
const CONTACT_INPUTS = [
  ["contactName", "Contact name"],
  ["email", "Email"],
  ["phone", "Phone"],
] as const;
const STATUS_ICON_SIZE = 16;
const INPUT_TYPES: Partial<Record<AddressInputKey, string>> = {
  email: "email",
  phone: "tel",
};

// Geoapify result types precise enough to stand for a whole street address;
// a street-, city- or postcode-level match is not.
const USABLE_MATCH_LEVELS = ["building", "amenity"];

type AddressInputKey =
  (typeof PLACE_INPUTS)[number][0] | (typeof CONTACT_INPUTS)[number][0];
type AddressLookup = ReturnType<typeof useAddressLookup>;
type AddressFieldsProps = {
  label: string;
  value?: Address;
  legacy?: string;
  contactName?: string;
  email?: string;
  onChange?: (address: Address) => void;
  name?: string;
};

/**
 * Address fields that a person fills in, may look up, then checks and
 * confirms. Any edit or suggestion clears the confirmation.
 *
 * @param props.label - Names the fieldset and starts each field's label.
 * @param props.value - The address; when omitted, a blank one with `legacy`
 *   as its street (plus a note to split it) and the contact given.
 * @param props.onChange - Makes the fields controlled. Without it they keep
 *   their own address, starting from `value`.
 * @param props.name - Submits the address as JSON in a hidden input.
 * @returns The fieldset, disabled while a lookup runs.
 */
export function AddressFields(props: AddressFieldsProps) {
  const { label, value, legacy = "", name } = props;
  const { address, lookup, ...form } = useAddressForm(props);
  return (
    <fieldset disabled={lookup.busy} className="address-fields">
      <legend>{label}</legend>
      {!value && legacy && (
        <p className="muted">
          Old address kept below. Split city, state and postal code before
          confirming.
        </p>
      )}
      {name && (
        <input type="hidden" name={name} value={JSON.stringify(address)} />
      )}
      <AddressInputs label={label} address={address} onEdit={form.edit} />
      <AddressActions
        lookup={lookup}
        address={address}
        issues={form.issues}
        onUse={form.update}
        onConfirm={form.confirm}
      />
    </fieldset>
  );
}

function useAddressForm({
  value,
  legacy = "",
  contactName = "",
  email = "",
  onChange,
}: AddressFieldsProps) {
  const lookup = useAddressLookup();
  const [issues, setIssues] = useState<string[]>([]);
  const [local, setLocal] = useState(
    () => value ?? blankAddress(legacy, contactName, email),
  );
  const address = onChange
    ? (value ?? blankAddress(legacy, contactName, email))
    : local;
  const update = (next: Address) => {
    lookup.clear();
    setLocal(next);
    onChange?.(next);
  };
  const edit = (key: AddressInputKey, text: string) => {
    setIssues([]);
    update({ ...address, [key]: text, confirmed: false });
  };
  const confirm = () => {
    const errors = addressIssues(address);
    setIssues(errors);
    update({ ...address, confirmed: errors.length === 0 });
  };
  return { address, lookup, issues, update, edit, confirm };
}

function useAddressLookup() {
  const { backend, online, connected } = useWorkspace();
  const [busy, setBusy] = useState(false);
  const [suggestions, setSuggestions] = useState<AddressSuggestion[]>([]);
  const [notice, setNotice] = useState("");
  const clear = () => {
    setSuggestions([]);
    setNotice("");
  };
  async function run(address: Address) {
    setBusy(true);
    clear();
    try {
      const found = await backend!.lookupAddress(lookupInput(address));
      setSuggestions(found);
      setNotice(
        found.length
          ? "Partial (street or city) matches don't verify the address."
          : "No match. Check the details or confirm manually.",
      );
    } catch (error) {
      setNotice(errorText(error, "Address lookup failed."));
    } finally {
      setBusy(false);
    }
  }
  const available = online && connected;
  return { busy, suggestions, notice, available, clear, run };
}

function AddressInputs({
  label,
  address,
  onEdit,
}: {
  label: string;
  address: Address;
  onEdit: (key: AddressInputKey, text: string) => void;
}) {
  const input = ([key, title]: readonly [AddressInputKey, string]) => (
    <AddressInput
      key={key}
      name={key}
      group={label}
      title={title}
      value={address[key]}
      onEdit={onEdit}
    />
  );
  return (
    <>
      <div className="address-grid">{PLACE_INPUTS.map(input)}</div>
      <p className="address-subhead">Contact</p>
      <div className="address-grid">{CONTACT_INPUTS.map(input)}</div>
    </>
  );
}

// Keeps each field's accessible name "<card label> — <field>" while showing
// only the field's own name.
function AddressInput({
  name,
  group,
  title,
  value,
  onEdit,
}: {
  name: AddressInputKey;
  group: string;
  title: string;
  value: string;
  onEdit: (key: AddressInputKey, text: string) => void;
}) {
  const id = useId();
  return (
    <div className={`field address-${name}`}>
      <label htmlFor={id}>
        <span className="sr-only">{group} — </span>
        {title}
      </label>
      <input
        id={id}
        value={value}
        type={INPUT_TYPES[name] ?? "text"}
        onChange={(e) => onEdit(name, e.target.value)}
      />
    </div>
  );
}

function AddressActions({
  lookup,
  address,
  issues,
  onUse,
  onConfirm,
}: {
  lookup: AddressLookup;
  address: Address;
  issues: string[];
  onUse: (address: Address) => void;
  onConfirm: () => void;
}) {
  return (
    <div className="address-actions">
      <div className="address-buttons">
        <button
          type="button"
          className="button small"
          disabled={!lookup.available}
          onClick={() => lookup.run(address)}
        >
          {lookup.busy ? "Looking up address…" : "Look up address"}
        </button>
        <button type="button" className="button small" onClick={onConfirm}>
          Check & confirm address
        </button>
      </div>
      <LookupResults lookup={lookup} address={address} onUse={onUse} />
      <AddressConfirmation address={address} issues={issues} />
      <div className="address-foot">
        <details className="address-preview">
          <summary>Address preview</summary>
          <p>{formatAddress(address) || "Enter an address."}</p>
        </details>
        <LookupCredit />
      </div>
    </div>
  );
}

function LookupResults({
  lookup,
  address,
  onUse,
}: {
  lookup: AddressLookup;
  address: Address;
  onUse: (address: Address) => void;
}) {
  return (
    <>
      {lookup.notice && <p role="status">{lookup.notice}</p>}
      {lookup.suggestions.map((candidate, index) => (
        <SuggestionCard
          key={index}
          candidate={candidate}
          onUse={() => onUse(applySuggestion(address, candidate))}
        />
      ))}
    </>
  );
}

function SuggestionCard({
  candidate,
  onUse,
}: {
  candidate: AddressSuggestion;
  onUse: () => void;
}) {
  return (
    <div className="notice">
      <p>
        {candidate.formatted}
        <br />
        {candidate.matchLevel} match · Confidence{" "}
        {Math.round(candidate.confidence * 100)}%
      </p>
      <button
        type="button"
        className="button small"
        disabled={!isUsable(candidate)}
        onClick={onUse}
      >
        Use suggested address
      </button>
      <small className="block">{candidate.attribution}</small>
    </div>
  );
}

// One running sentence, the separator in the same text as its neighbours,
// so its links are inline text and keep their text size (WCAG 2.5.8).
function LookupCredit() {
  return (
    <p className="address-credit">
      <a href="https://www.geoapify.com/" target="_blank" rel="noreferrer">
        Powered by Geoapify
      </a>
      {" · "}
      <a
        href="https://www.openstreetmap.org/copyright"
        target="_blank"
        rel="noreferrer"
      >
        © OpenStreetMap contributors
      </a>
      . Only the street, city, state/province, postal code and country are sent
      for lookup. Contact details stay in this app.
    </p>
  );
}

function AddressConfirmation({
  address,
  issues,
}: {
  address: Address;
  issues: string[];
}) {
  const Icon = address.confirmed ? CheckCircle : Info;
  return (
    <>
      {issues.length > 0 && (
        <ul role="alert" className="error">
          {issues.map((issue) => (
            <li key={issue}>{issue}</li>
          ))}
        </ul>
      )}
      <p
        className="address-status"
        data-confirmed={address.confirmed}
        role="status"
      >
        <Icon size={STATUS_ICON_SIZE} aria-hidden="true" />
        {address.confirmed
          ? "Confirmed by you. Format checked; delivery not verified."
          : "Review address and contact before confirming."}
      </p>
    </>
  );
}

function applySuggestion(
  address: Address,
  candidate: AddressSuggestion,
): Address {
  return {
    ...address,
    street: candidate.street,
    city: candidate.city,
    region: candidate.region,
    postalCode: candidate.postalCode,
    country: candidate.country,
    confirmed: false,
  };
}

function isUsable(candidate: AddressSuggestion): boolean {
  return (
    !!candidate.street &&
    !!candidate.city &&
    USABLE_MATCH_LEVELS.includes(candidate.matchLevel)
  );
}
