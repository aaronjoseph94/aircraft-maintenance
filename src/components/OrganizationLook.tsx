/**
 * Responsibility: Settings → Organization's Look block: the accent color,
 *   chosen from the presets with a preview, saved for the whole install,
 *   with the image rows, the replaced images and the repair of a damaged
 *   branding.
 * Layer: UI. React component; system administrators only (the server refuses
 *   everyone else).
 * Dependencies: react, @phosphor-icons/react, src/data/backend.ts (type),
 *   src/data/store.ts, src/domain (branding, model, settingVersions),
 *   ./OrganizationLookImages, ./OrganizationLookRemoval, ./SettingsBlock,
 *   ./StaleSave, ./ui, src/styles/screens/settings.css.
 *
 * The form reads the profile, which every view caches, so it opens offline
 * too; saves are online only and never queued.
 */
import { useEffect, useRef, useState, type RefObject } from "react";
import { WifiSlash } from "@phosphor-icons/react";
import type { Backend } from "../data/backend";
import { useWorkspace } from "../data/store";
import { ACCENT_PRESETS, brandingOf, type AccentId } from "../domain/branding";
import type { Snapshot } from "../domain/model";
import { settingEntity } from "../domain/settingVersions";
import {
  BrandingRepair,
  LookImages,
  useBrandingRecord,
} from "./OrganizationLookImages";
import { ReplacedImages } from "./OrganizationLookRemoval";
import { Block } from "./SettingsBlock";
import { useStaleSave, type StaleSaveOptions } from "./StaleSave";
import { AsyncForm, value } from "./ui";

const SAVED = "Accent color saved.";
const NO_CHANGES = "No changes to save.";
const RECONNECT = "Reconnect to change.";
const NOT_A_PRESET = "Choose one of the accent colors.";

const ACCENT_NAMES: Readonly<Record<AccentId, string>> = {
  cobalt: "Cobalt",
  navy: "Navy",
  indigo: "Indigo",
  violet: "Violet",
  plum: "Plum",
  slate: "Slate",
};

/** The accent as the form shows it, with the version a save names. */
type AccentDraft = { accent: AccentId; version: number };

const STALE_SAVE: StaleSaveOptions<AccentDraft> = {
  label: "accent color",
  entityUuid: () => settingEntity("branding"),
  specs: {
    accent: {
      label: "Accent color",
      format: (accent) => ACCENT_NAMES[accent as AccentId] ?? String(accent),
    },
  },
};

/**
 * The install's accent color, chosen by system administrators for buttons,
 * links and charts in every view and on the sign-in screen.
 *
 * @returns The Look block at the `organization-look` anchor. A save appends
 *   a branding version with one change-log row, or says "No changes to
 *   save."; a save refused as stale opens the review. Offline, and while
 *   the stored branding cannot be read, the choices are read-only.
 */
export function OrganizationLook() {
  const { backend, online, connected } = useWorkspace();
  const s = useWorkspace((x) => x.snapshot);
  const live = online && connected;
  const current = accentDraftOf(s);
  const save = useAccentSave(backend, current);
  const record = useBrandingRecord();
  // A save would fail on the unreadable row; the repair says to reset first.
  const damaged = record?.damaged === true;
  return (
    <Block
      id="organization-look"
      title="Look"
      description="The accent color marks buttons, links and charts for everyone, and the sign-in screen. Status keeps green, amber and red, and PDFs and email keep the standard look."
    >
      <BrandingRepair record={record} />
      <AsyncForm
        key={`${current.version}-${current.accent}-${save.formKey}-${save.count}`}
        submitLabel="Save accent color"
        disabled={!live || damaged}
        onSubmit={save.submit}
      >
        <AccentChoices current={current.accent} choices={save.choices} />
      </AsyncForm>
      {!live && (
        <p className="set-hint set-offline">
          <WifiSlash size={16} aria-hidden="true" /> {RECONNECT}
        </p>
      )}
      <p role="status" className="set-hint set-live">
        {save.status}
      </p>
      {save.dialog}
      <LookImages damaged={damaged} />
      <ReplacedImages />
    </Block>
  );
}

// Each swatch and the preview carry their own data-accent, so tokens.css
// paints them in that preset whatever the page's accent is.
function AccentChoices({
  current,
  choices,
}: {
  current: AccentId;
  choices: RefObject<HTMLFieldSetElement | null>;
}) {
  const [chosen, setChosen] = useState(current);
  return (
    <>
      <fieldset ref={choices} className="set-accents">
        <legend>Accent color</legend>
        {ACCENT_PRESETS.map((accent) => (
          <label key={accent} className="set-accent">
            <input
              type="radio"
              name="accent"
              value={accent}
              defaultChecked={accent === current}
              onChange={() => setChosen(accent)}
            />
            <span
              className="set-accent-swatch"
              data-accent={accent}
              aria-hidden="true"
            />
            <span>{ACCENT_NAMES[accent]}</span>
          </label>
        ))}
      </fieldset>
      <AccentPreview accent={chosen} />
    </>
  );
}

// A picture of the three places the accent shows, not controls: a screen
// reader hears its name once instead of three dead controls.
function AccentPreview({ accent }: { accent: AccentId }) {
  return (
    <div
      role="img"
      aria-label={`Preview of ${ACCENT_NAMES[accent]}: a button, a link and a tab`}
      className="set-accent-preview"
      data-accent={accent}
    >
      <span className="button primary">Button</span>
      <span className="set-accent-link">Link</span>
      <span className="set-accent-tab">Tab</span>
    </div>
  );
}

// The profile is the form's base, so the review compares with the newest
// profile once it arrives; until then Keep mine waits.
function useAccentSave(backend: Backend | null, current: AccentDraft) {
  const stale = useStaleSave(STALE_SAVE);
  const [status, setStatus] = useState("");
  const saves = useRefocusAfterSave(stale.dialog !== null);
  async function persist(source: Backend, accent: AccentId, version: number) {
    const command = { kind: "accent" as const, accent };
    const saved = await source.branding({ command, version });
    setStatus(saved.version === version ? NO_CHANGES : SAVED);
    saves.saved();
  }
  async function submit(data: FormData) {
    setStatus("");
    const draft = { accent: accentFromForm(data), version: current.version };
    if (!backend) throw new Error(RECONNECT);
    await stale.run({
      draft,
      loaded: current,
      find: accentDraftOf,
      save: (version, merged) =>
        persist(backend, (merged ?? draft).accent, version),
      // The form is keyed by the profile's version, so it reloads itself.
      useTheirs: () => undefined,
    });
  }
  return {
    submit,
    status,
    dialog: stale.dialog,
    formKey: stale.formKey,
    count: saves.count,
    choices: saves.choices,
  };
}

// A save remounts the form, so focus would fall to the page; it goes to the
// saved choice instead, once the review dialog has closed (a modal dialog
// leaves the rest of the page inert while it is open). As in the records
// time zone block.
function useRefocusAfterSave(dialogOpen: boolean) {
  const [count, setCount] = useState(0);
  const choices = useRef<HTMLFieldSetElement>(null);
  const wanted = useRef(false);
  useEffect(() => {
    if (!wanted.current || dialogOpen) return;
    wanted.current = false;
    choices.current?.querySelector<HTMLInputElement>(":checked")?.focus();
  }, [count, dialogOpen]);
  function saved() {
    wanted.current = true;
    setCount((n) => n + 1);
  }
  return { count, choices, saved };
}

// An id this release lacks reads as the default, and is replaced by the next
// save that changes the accent.
function accentDraftOf(s: Snapshot | null | undefined): AccentDraft {
  return {
    accent: brandingOf(s ?? {}).accent,
    version: s?.installProfile?.versions?.branding ?? 0,
  };
}

function accentFromForm(data: FormData): AccentId {
  const accent = ACCENT_PRESETS.find((id) => id === value(data, "accent"));
  if (!accent) throw new Error(NOT_A_PRESET);
  return accent;
}
