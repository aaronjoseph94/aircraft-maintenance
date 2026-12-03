/**
 * Responsibility: Settings → Organization's Details block: the organization's
 *   name, short name, address with contact, website and certificate number.
 * Layer: UI. React component; system administrators only (the server refuses
 *   everyone else).
 * Dependencies: react, @phosphor-icons/react, src/data (backend type,
 *   errors, store), src/domain (addresses, installConfig, organization,
 *   settingVersions), ./AddressFields, ./SettingsBlock, ./StaleSave, ./ui.
 *
 * The form loads from the administrators' full read, never the profile: a
 * save replaces the whole value, and the profile has no contact person, so
 * a form filled from it would erase the contact on its first save.
 */
import { useEffect, useRef, useState } from "react";
import { WifiSlash } from "@phosphor-icons/react";
import type { Backend } from "../data/backend";
import { errorText, isStaleSave } from "../data/errors";
import { useWorkspace } from "../data/store";
import {
  addressFromForm,
  blankAddress,
  type Address,
} from "../domain/addresses";
import { APP_NAME_MAX } from "../domain/installConfig";
import {
  CERTIFICATE_NUMBER_MAX,
  SHORT_NAME_MAX,
  organizationOf,
  organizationInputSchema,
  type Organization,
  type OrganizationIdentity,
  type OrganizationRecord,
} from "../domain/organization";
import { settingEntity } from "../domain/settingVersions";
import { AddressFields } from "./AddressFields";
import { Block } from "./SettingsBlock";
import { useStaleSave, type StaleSaveOptions } from "./StaleSave";
import { AsyncForm, Field, value } from "./ui";

const LOAD_ERROR = "Unable to load the organization's details.";
const SAVED = "Organization details saved.";
const NO_CHANGES = "No changes to save.";
const RECONNECT = "Reconnect to change.";

type OrganizationDraft = Organization & { version: number };
type Loaded = ReturnType<typeof useOrganizationRecord>;

const STALE_SAVE: StaleSaveOptions<OrganizationDraft> = {
  label: "organization",
  entityUuid: () => settingEntity("organization"),
  specs: {
    name: "Name",
    shortName: "Short name",
    address: "Address",
    website: "Website",
    certificateNumber: "Certificate number",
  },
};

/**
 * The organization's details, edited by system administrators. Saves are
 * online only and never queued: offline, and until the full record has
 * loaded, the fields are read-only.
 *
 * @returns The Details block at the `organization-details` anchor. A save
 *   appends a version with one change-log row, or tells the administrator
 *   "No changes to save."; a save refused as stale opens the review with
 *   the newest full value.
 */
export function OrganizationDetails() {
  const { backend, online, connected } = useWorkspace();
  const s = useWorkspace((x) => x.snapshot);
  const live = online && connected;
  const loaded = useOrganizationRecord(backend, live);
  const save = useDetailsSave(backend, loaded);
  const record = loaded.record;
  return (
    <Block
      id="organization-details"
      title="Details"
      description="Who this install serves. Every view, owners and board members included, sees the name, certificate number and postal address on About these records."
    >
      <RecordNote record={record} />
      <AsyncForm
        key={`${record?.version ?? "none"}-${save.formKey}`}
        submitLabel="Save details"
        disabled={!live || !record}
        onSubmit={save.submit}
      >
        <DetailsFields
          initial={record ? record.organization : s && organizationOf(s)}
        />
      </AsyncForm>
      <DetailsMessages live={live} status={save.status} error={loaded.error} />
      {save.dialog}
    </Block>
  );
}

// Each field's hint is its purpose line; the address fieldset takes no hint,
// so its purpose line is text above it.
function DetailsFields({
  initial,
}: {
  initial: Organization | OrganizationIdentity | null | undefined;
}) {
  return (
    <>
      <Field
        label="Name"
        hint="The organization's full name, shown on About these records and records packages."
      >
        <input
          name="name"
          required
          maxLength={APP_NAME_MAX}
          defaultValue={initial?.name}
          autoComplete="organization"
        />
      </Field>
      <Field
        label="Short name"
        hint={`Optional. Up to ${SHORT_NAME_MAX} characters, for places with little room.`}
      >
        <input
          name="shortName"
          maxLength={SHORT_NAME_MAX}
          defaultValue={initial?.shortName}
        />
      </Field>
      <p className="set-hint">
        The postal address is shown on About these records. The contact name,
        email and phone are seen only by system administrators.
      </p>
      <AddressFields
        label="Address"
        name="address"
        value={initial?.address && { ...blankAddress(), ...initial.address }}
      />
      <OptionalFields initial={initial} />
    </>
  );
}

function OptionalFields({
  initial,
}: {
  initial: Organization | OrganizationIdentity | null | undefined;
}) {
  return (
    <>
      <Field label="Website" hint="Optional. https:// is added when left out.">
        <input
          name="website"
          inputMode="url"
          autoComplete="url"
          defaultValue={initial?.website}
        />
      </Field>
      <Field
        label="Certificate number"
        hint="Optional. The operator certificate number, if the organization holds one; shown after the name on About these records and records packages."
      >
        <input
          name="certificateNumber"
          maxLength={CERTIFICATE_NUMBER_MAX}
          defaultValue={initial?.certificateNumber}
        />
      </Field>
    </>
  );
}

// Who saved last and when, or that the stored value cannot be read.
function RecordNote({ record }: { record: OrganizationRecord | undefined }) {
  if (record?.damaged)
    return (
      <p className="set-hint">
        The saved details cannot be read. Enter them again and save to replace
        them.
      </p>
    );
  if (record?.savedAt === undefined) return null;
  const by = record.savedBy ? ` by ${record.savedBy}` : "";
  const on = new Date(record.savedAt).toLocaleString();
  return (
    <p className="set-hint">
      Last saved{by} on {on}.
    </p>
  );
}

// The offline line, the live region that announces each result, and a
// failed load's alert; a refused save shows inside the form.
function DetailsMessages({
  live,
  status,
  error,
}: {
  live: boolean;
  status: string;
  error: string;
}) {
  return (
    <>
      {!live && (
        <p className="set-hint set-offline">
          <WifiSlash size={16} aria-hidden="true" /> {RECONNECT}
        </p>
      )}
      <p role="status" className="set-hint set-live">
        {status}
      </p>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </>
  );
}

// Loads again on each reconnect, so a form opened offline fills in with the
// full record once the device is back.
function useOrganizationRecord(backend: Backend | null, live: boolean) {
  const [record, setRecord] = useState<OrganizationRecord>();
  const [error, setError] = useState("");
  useEffect(() => {
    if (!live || !backend) return;
    let cancelled = false;
    async function load(source: Backend) {
      try {
        const next = await source.organizationRecord();
        if (cancelled) return;
        setError("");
        setRecord(next);
      } catch (e) {
        // The block says it could not load and stays read-only.
        if (!cancelled) setError(errorText(e, LOAD_ERROR));
      }
    }
    void load(backend);
    return () => {
      cancelled = true;
    };
  }, [backend, live]);
  return { record, setRecord, error };
}

// The stale review compares against the newest full record, read again when
// the save is refused: the snapshot's profile has no contact to compare.
function useDetailsSave(backend: Backend | null, loaded: Loaded) {
  const stale = useStaleSave(STALE_SAVE);
  const [status, setStatus] = useState("");
  const newest = useRef<OrganizationRecord>(undefined);
  async function persist(
    source: Backend,
    organization: Organization,
    version: number,
  ) {
    let saved: { version: number };
    try {
      saved = await source.saveOrganization({ organization, version });
    } catch (e) {
      if (isStaleSave(e)) newest.current = await source.organizationRecord();
      throw e;
    }
    if (saved.version === version) return setStatus(NO_CHANGES);
    setStatus(SAVED);
    loaded.setRecord({ organization, version: saved.version, damaged: false });
    await refreshRecord(source, loaded.setRecord);
  }
  async function submit(data: FormData) {
    setStatus("");
    const base = loaded.record;
    if (!backend || !base) throw new Error(RECONNECT);
    const draft = { ...organizationFromForm(data), version: base.version };
    await stale.run({
      draft,
      loaded: draftOf(base),
      find: () => draftOf(newest.current),
      save: (version, merged) =>
        persist(backend, withoutVersion(merged ?? draft), version),
      useTheirs: () => newest.current && loaded.setRecord(newest.current),
    });
  }
  return { submit, status, dialog: stale.dialog, formKey: stale.formKey };
}

// Reads back who saved and when. The save already stands with its new
// version, so a failed read leaves that in place and only the "Last saved"
// line waits for the next load.
async function refreshRecord(
  source: Backend,
  setRecord: (record: OrganizationRecord) => void,
) {
  try {
    setRecord(await source.organizationRecord());
  } catch {
    // Expected only offline or on a dropped connection; nothing to undo.
  }
}

function organizationFromForm(data: FormData): Organization {
  const address = addressFromForm(data, "address");
  return organizationInputSchema.parse({
    name: value(data, "name"),
    shortName: value(data, "shortName"),
    website: value(data, "website"),
    certificateNumber: value(data, "certificateNumber"),
    address: address && !isBlankAddress(address) ? address : undefined,
  });
}

// An address with no text in any field is no address at all.
function isBlankAddress(address: Address) {
  return Object.values(address).every(
    (field) => typeof field !== "string" || !field.trim(),
  );
}

function draftOf(
  record: OrganizationRecord | undefined,
): OrganizationDraft | undefined {
  return record?.organization
    ? { ...record.organization, version: record.version }
    : undefined;
}

function withoutVersion(draft: OrganizationDraft): Organization {
  const { version: _version, ...organization } = draft;
  return organization;
}
