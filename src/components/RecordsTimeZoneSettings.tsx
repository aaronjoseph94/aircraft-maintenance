/**
 * Responsibility: The records time zone on screen: Settings → Organization's
 *   block where system administrators confirm or change it, and the About
 *   these records section with its changes.
 * Layer: UI. React components; the server refuses a save by anyone but a
 *   system administrator.
 * Dependencies: react, @phosphor-icons/react, src/data (backend type,
 *   errors, store), src/domain (model, recordsDay, recordsSettings,
 *   recordsTimeZone, settingVersions), ./design, ./SettingsBlock,
 *   ./StaleSave, ./ui.
 */
import { useEffect, useRef, useState, type RefObject } from "react";
import { WifiSlash } from "@phosphor-icons/react";
import type { Backend } from "../data/backend";
import { errorText } from "../data/errors";
import { useWorkspace } from "../data/store";
import type { Snapshot } from "../domain/model";
import { jobTimeText } from "../domain/recordsDay";
import {
  planTimeZoneChange,
  recordsOf,
  settingChangeWords,
  type RecordsTimeZoneView,
  type TimeZoneChangeInput,
} from "../domain/recordsSettings";
import {
  currentZoneName,
  dateShift,
  deviceOffsetNote,
  isTimeZone,
  RECOMMENDED_TIME_ZONES,
  resolvedZone,
  timeZoneChoices,
  zoneLabel,
} from "../domain/recordsTimeZone";
import {
  SETTING_REASON_MAX_LENGTH,
  settingEntity,
} from "../domain/settingVersions";
import { Dialog } from "./design";
import { Block } from "./SettingsBlock";
import {
  useStaleSave,
  type StaleSaveAttempt,
  type StaleSaveOptions,
} from "./StaleSave";
import { AsyncForm, Field, value } from "./ui";

const EFFECTS =
  'The calendar the server keeps: "overdue" and "grounded" in emails, the year in new work order and job card numbers, the quarters on the board view, the FAA key\'s renewal date, and the date exports count from. Changes apply from now on; nothing recorded is re-dated or renumbered.';
const RECONNECT = "Reconnect to change.";
const SAVED = "Records time zone saved.";
const CHANGE = "Change time zone";
const KEEP = "Keep this time zone";
const UNKNOWN = "The records time zone is not yet known on this device.";

type ZoneDraft = { timeZone: string; version: number };
type RunSave = (attempt: StaleSaveAttempt<ZoneDraft>) => Promise<void>;

const STALE_SAVE: StaleSaveOptions<ZoneDraft> = {
  label: "records time zone",
  entityUuid: () => settingEntity("recordsTimeZone"),
  specs: { timeZone: "Time zone" },
};

/**
 * The records time zone, confirmed or changed by system administrators. A
 * save is online only, never queued, and names the setting version the form
 * opened on; a change asks first, saying how today's date moves.
 *
 * @returns The block at the `records-time-zone` anchor. A save appends a
 *   version with one change-log row; one refused as stale opens the review.
 */
export function RecordsTimeZoneBlock() {
  const s = useWorkspace((x) => x.snapshot);
  const live = useWorkspace((x) => x.online && x.connected);
  const view = s ? recordsOf(s)?.timeZone : undefined;
  const stale = useStaleSave(STALE_SAVE);
  const [pending, setPending] = useState<PendingChange>();
  const saves = useSaveResult(pending);
  return (
    <Block
      id="records-time-zone"
      title="Records time zone"
      description={EFFECTS}
    >
      <ZoneState view={view} />
      {view && s && (
        <ZoneForm
          key={`${saves.count}-${stale.formKey}`}
          view={view}
          version={zoneVersion(s)}
          live={live}
          picker={saves.picker}
          send={(save) =>
            sendZone({ ...save, run: stale.run, onSaved: saves.saved })
          }
          onStart={saves.start}
          onConfirm={setPending}
        />
      )}
      <ZoneMessages live={live} status={saves.status} />
      {pending && (
        <ConfirmChange
          change={pending}
          live={live}
          onClose={() => setPending(undefined)}
        />
      )}
      {stale.dialog}
    </Block>
  );
}

// A save remounts the form, so focus would fall to the page; it goes to the
// new picker instead, once the confirm dialog has closed (a modal dialog
// leaves the rest of the page inert while it is open).
function useSaveResult(pending: PendingChange | undefined) {
  const [status, setStatus] = useState("");
  const [count, setCount] = useState(0);
  const picker = useRef<HTMLSelectElement>(null);
  const wanted = useRef(false);
  useEffect(() => {
    if (!wanted.current || pending) return;
    wanted.current = false;
    picker.current?.focus();
  }, [count, pending]);
  function saved() {
    wanted.current = true;
    setStatus(SAVED);
    setCount((n) => n + 1);
  }
  return { status, count, picker, saved, start: () => setStatus("") };
}

/**
 * The records time zone on About these records: the zone, where it comes
 * from, how this device's clock differs, and its changes, for every view.
 *
 * @returns The section; one line saying the zone is not yet known on a
 *   device without a profile.
 */
export function RecordsTimeZoneSection() {
  const s = useWorkspace((x) => x.snapshot);
  const view = s ? recordsOf(s)?.timeZone : undefined;
  const [now] = useState(Date.now);
  const deviceNote =
    view &&
    deviceOffsetNote(
      view.zone,
      now,
      Intl.DateTimeFormat().resolvedOptions().timeZone,
    );
  return (
    <section className="panel" aria-labelledby="about-records-time-zone">
      <h2 id="about-records-time-zone">Records time zone</h2>
      {view ? (
        <>
          <p>
            {zoneLabel(view.zone)}
            {view.confirmed ? "" : " (unconfirmed)"}
          </p>
          <p>{SOURCE_TEXT[view.source]}</p>
          {deviceNote && <p>{deviceNote}</p>}
          <RecordsTimeZoneChanges view={view} />
        </>
      ) : (
        <p>Records time zone: not yet known on this device</p>
      )}
    </section>
  );
}

/**
 * A records time zone's saved changes, newest first, each with when (in UTC,
 * as exports print it),
 * what moved in words ("from <zone> to <zone>"), who and why.
 *
 * @param props.view - The zone view from the install profile.
 * @returns The list, then a pointer to the change log when older changes
 *   are not listed; a line saying none was saved when the list is empty.
 */
export function RecordsTimeZoneChanges({
  view,
}: {
  view: RecordsTimeZoneView;
}) {
  if (!view.changes.length) return <p>No time zone has been saved yet.</p>;
  return (
    <>
      <ol className="about-changes">
        {view.changes.map((change) => (
          <li key={`${change.at}-${change.kind}`}>
            <time dateTime={new Date(change.at).toISOString()}>
              {utcMinute(change.at)}
            </time>{" "}
            {settingChangeWords(change)} by {change.by}
            {change.reason && `: ${change.reason}`}
          </li>
        ))}
      </ol>
      {view.moreChanges && <p>Earlier changes are in the change log.</p>}
    </>
  );
}

// "2026-12-01 14:05 UTC": the same moment on every device, as exports print it.
function utcMinute(at: number) {
  return new Date(at).toISOString().slice(0, 16).replace("T", " ") + " UTC";
}

const SOURCE_TEXT: Record<RecordsTimeZoneView["source"], string> = {
  stored: "Saved in the app's settings.",
  deployment:
    "Taken from the deployment's RECORDS_TIME_ZONE setting until one is saved in the app.",
  default: "The app's default, used until one is saved in the app.",
};

function zoneVersion(s: Snapshot) {
  return s.installProfile?.versions?.recordsTimeZone ?? 0;
}

function ZoneState({ view }: { view: RecordsTimeZoneView | undefined }) {
  if (!view) return <p className="set-hint">{UNKNOWN}</p>;
  const note = stateNote(view);
  return (
    <>
      <p>
        <strong>{currentLine(view)}</strong>
      </p>
      {note && <p className="set-hint">{note}</p>}
    </>
  );
}

function currentLine(view: RecordsTimeZoneView) {
  const newest = view.changes[0];
  if (view.source !== "stored" || !newest) return zoneLabel(view.zone);
  return `${zoneLabel(view.zone)} · set ${dayMonthYear(newest.at)} by ${newest.by}`;
}

// A deployment zone the setting cannot store (an offset, an abbreviation)
// keeps the server's dates where they are until an administrator chooses one.
function stateNote(view: RecordsTimeZoneView): string | undefined {
  if (view.damaged)
    return `The saved records time zone cannot be read; using ${zoneLabel(view.zone)}. Save a time zone to repair it.`;
  if (view.confirmed) return undefined;
  if (view.source === "stored")
    return "Unconfirmed: adopted from the deployment. Confirm or change it.";
  if (view.source === "default")
    return "Unconfirmed: the default, used until a time zone is saved. Confirm or change it.";
  if (!presetZone(view.zone))
    return `Unconfirmed: the deployment's RECORDS_TIME_ZONE setting, ${view.zone}, is not a time zone name the app can save. Choose a time zone.`;
  return "Unconfirmed: the server uses the deployment's RECORDS_TIME_ZONE setting. Confirm or change it.";
}

// The form opens on the zone in force under the name the setting stores, as
// adoption stores it ("US/Central" as America/Chicago); a zone with no such
// name (an offset, an abbreviation) leaves the picker on "Choose a time
// zone". An abbreviation is never resolved: Intl turns "EST" into some zone
// of the same offset, a place nobody chose.
function presetZone(zone: string) {
  const name = currentZoneName(zone);
  if (isTimeZone(name)) return name;
  const resolved = zone.includes("/") ? resolvedZone(zone) : undefined;
  const current = resolved && currentZoneName(resolved);
  return current && isTimeZone(current) ? current : "";
}

/** A save the form has checked, with what it needs to send it. */
interface FormSave {
  backend: Backend | null;
  input: TimeZoneChangeInput;
  loaded: ZoneDraft;
}

/** A change waiting in the confirm dialog. */
interface PendingChange {
  from: string;
  to: string;
  send: () => Promise<void>;
}

interface ZoneFormProps {
  view: RecordsTimeZoneView;
  version: number;
  live: boolean;
  picker: RefObject<HTMLSelectElement | null>;
  send: (save: FormSave) => Promise<void>;
  onStart: () => void;
  onConfirm: (change: PendingChange) => void;
}

// Keeping the zone in force saves at once; any other zone is confirmed in a
// dialog first. The form keeps the version it opened on, for the stale check.
function ZoneForm(props: ZoneFormProps) {
  const { view, live, onStart } = props;
  const { backend } = useWorkspace();
  const [loaded] = useState({ timeZone: view.zone, version: props.version });
  const [choices] = useState(zoneChoices);
  const preset = listedPreset(view.zone, choices);
  const [chosen, setChosen] = useState(preset);
  const keeping = !view.confirmed && chosen !== "" && chosen === preset;
  async function submit(data: FormData) {
    onStart();
    const input = inputFrom(data, loaded.version);
    // The same refusals the server gives, before the dialog asks.
    planTimeZoneChange(view, input);
    const send = () => props.send({ backend, input, loaded });
    if (input.timeZone === preset) return send();
    props.onConfirm({ from: view.zone, to: input.timeZone, send });
  }
  return (
    <AsyncForm
      submitLabel={keeping ? KEEP : CHANGE}
      disabled={!live}
      onChange={(data) => setChosen(value(data, "timeZone"))}
      onSubmit={submit}
    >
      <ZoneFields preset={preset} choices={choices} picker={props.picker} />
    </AsyncForm>
  );
}

// A preset the browser does not list would leave the picker on its first
// option while the button offers to keep another zone.
function listedPreset(zone: string, choices: ZoneChoices) {
  const preset = presetZone(zone);
  const listed =
    choices.recommended.includes(preset) || choices.others.includes(preset);
  return listed ? preset : "";
}

function inputFrom(data: FormData, version: number): TimeZoneChangeInput {
  const timeZone = value(data, "timeZone");
  return { timeZone, reason: value(data, "reason"), version };
}

// Each option's value is the name the setting stores; the recommended zones
// show their names for people, the rest their IANA names only.
function ZoneFields({
  preset,
  choices,
  picker,
}: {
  preset: string;
  choices: ZoneChoices;
  picker: RefObject<HTMLSelectElement | null>;
}) {
  return (
    <>
      <Field label="Time zone">
        <select ref={picker} name="timeZone" defaultValue={preset} required>
          {!preset && (
            <option value="" disabled>
              Choose a time zone
            </option>
          )}
          <optgroup label="Recommended">
            {choices.recommended.map((zone) => (
              <option key={zone} value={zone}>
                {zoneLabel(zone)}
              </option>
            ))}
          </optgroup>
          <optgroup label="All time zones">
            {choices.others.map((zone) => (
              <option key={zone} value={zone}>
                {zone}
              </option>
            ))}
          </optgroup>
        </select>
      </Field>
      <Field
        label="Reason for the change"
        hint="Shown to everyone and on exports."
      >
        <input
          name="reason"
          maxLength={SETTING_REASON_MAX_LENGTH}
          autoComplete="off"
        />
      </Field>
    </>
  );
}

// ICU lists a few zones under older ids (Asia/Calcutta) and UTC under
// aliases; the picker offers each under the name the setting stores, once,
// and drops any name this browser lists that the setting would refuse.
interface ZoneChoices {
  recommended: string[];
  others: string[];
}

function zoneChoices(): ZoneChoices {
  const names = new Set(timeZoneChoices().map(currentZoneName));
  const recommended = RECOMMENDED_TIME_ZONES.filter((zone) =>
    names.delete(zone),
  );
  const others = [...names].filter(isTimeZone).sort();
  return { recommended, others };
}

interface SendZone extends FormSave {
  run: RunSave;
  onSaved: () => void;
}

// A save refused as stale opens the review; Keep mine sends the chosen zone
// against the newest version, with the same reason.
function sendZone({ backend, input, loaded, run, onSaved }: SendZone) {
  if (!backend) throw new Error(RECONNECT);
  const draft = { timeZone: input.timeZone, version: loaded.version };
  return run({
    draft,
    loaded,
    find: currentDraft,
    save: async (version, merged) => {
      const timeZone = (merged ?? draft).timeZone;
      await backend.setRecordsTimeZone({ ...input, timeZone, version });
      onSaved();
    },
    // The review's Use theirs remounts the form on the zone in force.
    useTheirs: () => undefined,
  });
}

function currentDraft(s: Snapshot): ZoneDraft | undefined {
  const view = recordsOf(s)?.timeZone;
  return view && { timeZone: view.zone, version: zoneVersion(s) };
}

interface ConfirmChangeProps {
  change: PendingChange;
  live: boolean;
  onClose: () => void;
}

// Asks before a change: what moves, the digest's new hour, and whether
// today's date and the year of new numbers move with it. Offline it cannot
// be confirmed.
function ConfirmChange({ change, live, onClose }: ConfirmChangeProps) {
  const [now] = useState(Date.now);
  const confirm = useConfirm(change.send, onClose);
  return (
    <Dialog
      title="Change the records time zone?"
      size="narrow"
      dismissOnScrim={false}
      onClose={onClose}
      footer={
        <ConfirmActions
          disabled={confirm.busy || !live}
          onConfirm={() => void confirm.run()}
          onCancel={onClose}
        />
      }
    >
      <p>
        From {zoneLabel(change.from)} to {zoneLabel(change.to)}.
      </p>
      <p>
        The daily alert digest then comes at {jobTimeText("digest", change.to)}.
      </p>
      {shiftLines(change.from, change.to, now).map((line) => (
        <p key={line}>
          <strong>{line}</strong>
        </p>
      ))}
      <p className="muted">{EFFECTS}</p>
      {!live && <p className="set-hint">{RECONNECT}</p>}
      {confirm.error && (
        <p role="alert" className="error">
          {confirm.error}
        </p>
      )}
    </Dialog>
  );
}

// The dialog stays open on a failure, with the reason in its alert; a save
// refused as stale resolves here, and its review opens instead.
function useConfirm(send: () => Promise<void>, onClose: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function run() {
    setBusy(true);
    setError("");
    try {
      await send();
      onClose();
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  }
  return { busy, error, run };
}

function ConfirmActions(props: {
  disabled: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="form-footer">
      <button
        type="button"
        className="button primary"
        disabled={props.disabled}
        onClick={props.onConfirm}
      >
        {CHANGE}
      </button>
      <button type="button" className="button" onClick={props.onCancel}>
        Cancel
      </button>
    </div>
  );
}

// A change near midnight moves "today", and near New Year the year that
// new work order and job card numbers carry.
function shiftLines(from: string, to: string, now: number): string[] {
  const shift = dateShift(from, to, now);
  if (!shift) return [];
  const lines = [
    `Today's date changes from ${weekdayDate(shift.from)} to ${weekdayDate(shift.to)}.`,
  ];
  const year = shift.to.slice(0, 4);
  if (shift.from.slice(0, 4) !== year)
    lines.push(`New work order and job card numbers will start using ${year}.`);
  return lines;
}

// "Thu 31 Dec 2026" for a YYYY-MM-DD date.
function weekdayDate(date: string) {
  const at = Date.parse(date + "T00:00:00Z");
  return `${datePart(at, "weekday", "UTC")} ${dayMonthYear(at, "UTC")}`;
}

// "1 Dec 2026", on this device's calendar unless a zone is given.
function dayMonthYear(at: number, timeZone?: string) {
  return (["day", "month", "year"] as const)
    .map((type) => datePart(at, type, timeZone))
    .join(" ");
}

function datePart(
  at: number,
  type: "weekday" | "day" | "month" | "year",
  timeZone?: string,
) {
  const style = type === "weekday" || type === "month" ? "short" : "numeric";
  return (
    new Intl.DateTimeFormat("en-US", { timeZone, [type]: style })
      .formatToParts(new Date(at))
      .find((part) => part.type === type)?.value ?? ""
  );
}

function ZoneMessages({ live, status }: { live: boolean; status: string }) {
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
    </>
  );
}
