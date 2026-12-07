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

/** The change history of one record, as `useAuditHistory` returns it. */
export type RecordHistory = ReturnType<typeof useAuditHistory>;

/**
 * The change history of the record `uuid`, folded closed. It reads the
 * newest page when it mounts, so the summary can say whether the record has
 * changes without being opened; the entries appear only once opened. The fold
 * opens by keyboard and says whether it is open, as a details element does.
 *
 * @param props.uuid - The record whose change log is shown.
 * @returns The fold, with the entries inside once it has been opened.
 */
export function History({ uuid }: { uuid: string }) {
  const history = useAuditHistory({ entityUuid: uuid });
  const [open, setOpen] = useState(false);
  const state = historyState(history);
  return (
    <section className="record-history">
      <details onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary>
          <h3>Record history</h3>
          {state && <span className="record-history-state">{state}</span>}
          <CaretDown size={CARET_SIZE} aria-hidden="true" />
        </summary>
        {open && <HistoryEntries history={history} />}
      </details>
    </section>
  );
}

/**
 * What a folded Record history says about the record's changes, from what
 * has loaded so far. Never says there are none unless the whole history was
 * read and was empty: a record changed in a way not yet loaded, a failed read
 * (a failed re-read keeps the old entries and their done flag) and an offline
 * device that holds only recent entries all stay unclaimed.
 *
 * @returns "No recorded changes", "1 change", "3 changes", a lower bound such
 *   as "50+ changes" while older pages remain, offline, a read is under way
 *   or a read failed after entries loaded, "Could not load changes" when the
 *   first read failed, or "" while nothing can be said yet.
 */
export function historyState(
  history: Pick<
    RecordHistory,
    "entries" | "isDone" | "loading" | "error" | "offline"
  >,
): string {
  const { entries, isDone, loading, error, offline } = history;
  const complete = isDone && !loading && !offline && !error;
  if (entries.length > 0) return countChanges(entries.length, complete);
  if (error) return "Could not load changes";
  return complete ? "No recorded changes" : "";
}

// An unfinished count is a lower bound, so it reads "50+".
function countChanges(count: number, complete: boolean): string {
  if (!complete) return `${count}+ changes`;
  return count === 1 ? "1 change" : `${count} changes`;
}

/**
 * The entries of a record's change history: each entry's action label, time,
 * reason and values before and after, as the Change history screen shows
 * them, in the order the audit history pages them, with Load older until the
 * last page.
 *
 * @param props.history - The record's history, read by {@link History}.
 */
export function HistoryEntries({ history }: { history: RecordHistory }) {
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
