/**
 * Responsibility: Form fields, form readers and change-history views shared
 *   by the management screens.
 * Layer: UI. Shared components and form helpers.
 * Dependencies: react, @phosphor-icons/react, src/data/store.ts,
 *   src/data/auditHistory.ts, src/domain/model.ts, src/domain/auditHistory.ts,
 *   src/domain/management.ts (types), ./ui.tsx, ./HistoryPager.tsx,
 *   ./AuditValues.tsx.
 */
import { useState } from "react";
import { CaretDown } from "@phosphor-icons/react";
import { useWorkspace } from "../data/store";
import { useAuditHistory } from "../data/auditHistory";
import { localDate, parseHours } from "../domain/model";
import { auditActionLabel } from "../domain/auditHistory";
import type { ManagementCommand } from "../domain/management";
import { Field, value } from "./ui";
import { AuditValues } from "./AuditValues";
import {
  CHANGE_HISTORY_SUMMARY,
  changeHistoryPages,
  HistoryPager,
} from "./HistoryPager";

// Management commands refuse a longer reason (src/domain/management.ts).
const REASON_MAX_LENGTH = 2000;
const CARET_SIZE = 18;

/** Today's date on this device, as YYYY-MM-DD. */
export const today = () => localDate();

/**
 * A labelled number input of zero or more, blank unless `initial` is given.
 *
 * @param props.decimal - Steps by tenths instead of whole numbers.
 */
export function NumberField({
  name,
  label,
  initial,
  required = false,
  decimal = false,
}: {
  name: string;
  label: string;
  initial?: number;
  required?: boolean;
  decimal?: boolean;
}) {
  return (
    <Field label={label}>
      <input
        name={name}
        type="number"
        min="0"
        step={decimal ? "0.1" : "1"}
        defaultValue={initial}
        required={required}
      />
    </Field>
  );
}

/**
 * Reads an optional number field: undefined when blank or missing, otherwise
 * the trimmed text as a Number (NaN for text that is not a number).
 */
export const num = (d: FormData, k: string) =>
  value(d, k) === "" ? undefined : Number(value(d, k));

/**
 * Reads an hours field as seconds.
 *
 * @returns The seconds, or undefined when the field is blank.
 * @throws Error "Use hours of 0 or more, with at most one decimal place." or
 *   "Meter reading is too large." from parseHours.
 */
export const secs = (d: FormData, k: string) => parseHours(value(d, k));

/**
 * The change history of the record `uuid`, folded closed. It asks for the
 * history only once opened, so a dialog opens without that read; the fold
 * opens by keyboard and says whether it is open, as a details element does.
 *
 * @param props.uuid - The record whose change log is shown.
 * @returns The fold, with the entries inside once it has been opened.
 */
export function History({ uuid }: { uuid: string }) {
  const [open, setOpen] = useState(false);
  return (
    <section className="record-history">
      <details onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary>
          <h3>Record history</h3>
          <CaretDown size={CARET_SIZE} aria-hidden="true" />
        </summary>
        {open && <HistoryEntries uuid={uuid} />}
      </details>
    </section>
  );
}

/**
 * The change history of the record `uuid`: each entry's action label, time,
 * reason and values before and after, as the Change history screen shows
 * them, in the order the audit history pages them, with Load older until the
 * last page. Reads the history as soon as it mounts.
 *
 * @param props.uuid - The record whose change log is shown.
 */
export function HistoryEntries({ uuid }: { uuid: string }) {
  const history = useAuditHistory({ entityUuid: uuid });
  const entries = history.entries;
  return (
    <>
      {entries.length === 0 && history.isDone ? (
        <p className="muted">No recorded changes.</p>
      ) : (
        entries.map((a) => (
          <div className="management-event" key={a.uuid}>
            <strong>{auditActionLabel(a.action)}</strong>
            <small>{new Date(a.at).toLocaleString()}</small>
            <p>{a.reason}</p>
            <AuditValues entry={a} />
          </div>
        ))
      )}
      <HistoryPager
        pages={changeHistoryPages(history)}
        summary={CHANGE_HISTORY_SUMMARY}
      />
    </>
  );
}

/**
 * The management screens' snapshot, whether they may write, and the command
 * runner they write through.
 *
 * @returns `s`, the snapshot, assumed loaded;
 *   `writable`, online and connected; and `execute`, which sends a command
 *   and shows the "Change saved." notice.
 * @throws Error "Reconnect to make this change." from `execute` when offline
 *   or without a backend.
 */
export function useManagement() {
  const { snapshot, backend, online, connected } = useWorkspace();
  return {
    s: snapshot!,
    writable: online && connected,
    execute: async (c: ManagementCommand) => {
      if (!online || !connected || !backend)
        throw new Error("Reconnect to make this change.");
      await backend.manage(c);
      useWorkspace.setState({ notice: "Change saved." });
    },
  };
}

/** The required "Work performed / reason" box a management command carries. */
export function Reason() {
  return (
    <Field label="Work performed / reason">
      <textarea name="reason" required maxLength={REASON_MAX_LENGTH} />
    </Field>
  );
}
