/**
 * Responsibility: Tells the user about work an earlier backend left on this
 *   device, lists it in the Sync center, and saves it to a file.
 * Layer: UI. A notice, a Sync center section and the module state a start's
 *   report feeds; reads and files come from src/data/strandedWork.ts.
 * Dependencies: react, @tanstack/react-router, @phosphor-icons/react,
 *   src/data (store, strandedWork), src/domain (flightSession, model),
 *   ./design, ./recordDates, ./ui.
 *
 * Such work can never sync from here and nothing deletes it, so every start
 * reports it again: it is never left behind silently (ADR-0016).
 */
import "../styles/installNotice.css";
import { useSyncExternalStore } from "react";
import { Link } from "@tanstack/react-router";
import {
  AirplaneTakeoff,
  Camera,
  DownloadSimple,
  Warning,
  X,
} from "@phosphor-icons/react";
import { useWorkspace } from "../data/store";
import {
  allStrandedWorkFile,
  ownStrandedWork,
  readStrandedWork,
  strandedWorkFile,
  type StrandedWork,
} from "../data/strandedWork";
import {
  flightSessionSchema,
  type FlightSession,
} from "../domain/flightSession";
import type { Snapshot } from "../domain/model";
import { ListCard, ListRow, NoticeBar, type IconType } from "./design";
import { dateTime } from "./recordDates";
import { download } from "./ui";

/**
 * What a start found left under namespaces other than the active one: its
 * `stranded` (entries and photos) and `strandedFlights` (open flights), each
 * namespace with its count (src/data/installConfig.ts).
 */
export interface StrandedReport {
  stranded: ReadonlyMap<string, number>;
  strandedFlights: ReadonlyMap<string, number>;
}

type Loaded =
  | { status: "reading" }
  | { status: "read"; work: StrandedWork }
  | { status: "failed" };
interface StrandedState {
  report: StrandedReport | null;
  loaded: Loaded;
  dismissed: boolean;
}
type Row = {
  key: string;
  icon: IconType;
  title: string;
  sub?: string;
  meta?: string;
};

let state: StrandedState = {
  report: null,
  loaded: { status: "reading" },
  dismissed: false,
};
const listeners = new Set<() => void>();

/**
 * Shows the work a start reported left under an earlier backend, and reads it
 * so the Sync center can list it and people can export it. A report with
 * nothing in it changes nothing.
 *
 * @param report - The start's `stranded` and `strandedFlights`.
 * @returns Once the work is read, or the read failed (the Sync center then
 *   says so).
 */
export async function offerStrandedEntries(
  report: StrandedReport,
): Promise<void> {
  const namespaces = [
    ...new Set([...report.stranded.keys(), ...report.strandedFlights.keys()]),
  ];
  if (namespaces.length === 0) return;
  update({ report, loaded: { status: "reading" }, dismissed: false });
  let loaded: Loaded;
  try {
    loaded = { status: "read", work: await readStrandedWork(namespaces) };
  } catch {
    // Blocked or failing storage: the counts still show, and the Sync center
    // says the work could not be listed.
    loaded = { status: "failed" };
  }
  if (state.report === report) update({ loaded });
}

/**
 * The latest start's report of work left under other namespaces.
 *
 * @returns The report, or null while no start has reported any.
 */
export function useStrandedReport(): StrandedReport | null {
  return useStrandedState().report;
}

/**
 * The workspace notice: how many entries, photos and open flights an earlier
 * server left on this device, with their export and a link to the Sync
 * center. Dismissing it hides it until the next start.
 *
 * @returns The notice, or nothing while none is reported or once dismissed.
 */
export function StrandedNotice() {
  const { report, loaded, dismissed } = useStrandedState();
  const { snapshot } = useWorkspace();
  if (report === null || dismissed) return null;
  return (
    <NoticeBar tone="warn" role="status" className="install-notice">
      {strandedLines(report).map((line) => (
        <p key={line}>{line}</p>
      ))}
      <div className="install-notice-actions">
        {loaded.status === "read" && (
          <StrandedExports work={loaded.work} user={snapshot!.user} />
        )}
        <Link to="/sync" className="button small">
          See them in the Sync center
        </Link>
        <button
          type="button"
          className="icon-button"
          aria-label="Dismiss the notice about entries from an earlier server"
          onClick={() => update({ dismissed: true })}
        >
          <X size={16} aria-hidden="true" />
        </button>
      </div>
    </NoticeBar>
  );
}

/**
 * The Sync center's list of work an earlier backend left on this device: the
 * signed-in user's share, or everyone's for a system administrator, each
 * with its aircraft, and the export.
 *
 * @returns The section, or nothing while no start has reported any.
 */
export function StrandedWorkSection() {
  const { report, loaded } = useStrandedState();
  const { snapshot } = useWorkspace();
  if (report === null) return null;
  return (
    <ListCard className="rec-list-card" title="From an earlier server">
      <p className="rec-list-note">
        These were saved on this device under an earlier server. They can&apos;t
        sync here and stay on this device. Export them to keep a copy.
      </p>
      <StrandedList loaded={loaded} s={snapshot!} />
    </ListCard>
  );
}

function StrandedList({ loaded, s }: { loaded: Loaded; s: Snapshot }) {
  if (loaded.status === "reading")
    return <p className="rec-list-note">Reading them…</p>;
  if (loaded.status === "failed")
    return (
      <p className="rec-list-note" role="alert">
        This device couldn&apos;t read them. Reload the app to try again.
      </p>
    );
  const shown = s.user.isAdmin
    ? loaded.work
    : ownStrandedWork(loaded.work, s.user.id);
  if (isEmpty(shown))
    return (
      <p className="rec-list-note">
        None of them are yours. A system administrator can export them.
      </p>
    );
  return (
    <>
      {rowsOf(s, shown).map(({ key, ...row }) => (
        <ListRow key={key} tone="warn" {...row} />
      ))}
      <div className="install-notice-actions">
        <StrandedExports work={loaded.work} user={s.user} />
      </div>
    </>
  );
}

// An entry belongs to its author (src/data/pendingEntries.ts): a person
// exports their own share, and a system administrator everyone's.
function StrandedExports(props: {
  work: StrandedWork;
  user: Snapshot["user"];
}) {
  const { work, user } = props;
  const own = !isEmpty(ownStrandedWork(work, user.id));
  return (
    <>
      {own && (
        <button
          type="button"
          className="button small"
          onClick={() => saveFile(strandedWorkFile(work, user.id))}
        >
          <DownloadSimple size={16} aria-hidden="true" /> Export my entries from
          the earlier server
        </button>
      )}
      {user.isAdmin && (
        <button
          type="button"
          className="button small"
          onClick={() => saveFile(allStrandedWorkFile(work))}
        >
          <DownloadSimple size={16} aria-hidden="true" /> Export all entries
          from the earlier server
        </button>
      )}
    </>
  );
}

function strandedLines(report: StrandedReport): string[] {
  const items = total(report.stranded);
  const flights = total(report.strandedFlights);
  const lines: string[] = [];
  if (items === 1)
    lines.push(
      "1 entry or photo from an earlier server is still on this device and can't sync here.",
    );
  if (items > 1)
    lines.push(
      `${items} entries or photos from an earlier server are still on this device and can't sync here.`,
    );
  if (flights === 1)
    lines.push("1 open flight from an earlier server is still on this device.");
  if (flights > 1)
    lines.push(
      `${flights} open flights from an earlier server are still on this device.`,
    );
  return lines;
}

function rowsOf(s: Snapshot, work: StrandedWork): Row[] {
  return [
    ...work.entries.map((entry) => entryRow(s, entry)),
    ...work.photos.map((photo) => photoRow(s, photo)),
    ...work.flightSessions.flatMap(flightRows(s)),
  ];
}

function entryRow(s: Snapshot, entry: StrandedWork["entries"][0]): Row {
  const { namespace, operation: op, queuedAt } = entry;
  if (op.kind !== "flight")
    return {
      key: `${namespace}:${op.uuid}`,
      icon: Warning,
      title: `Discrepancy · ${registration(s, op.aircraftUuid)}`,
      sub: op.description,
      meta: dateTime(queuedAt),
    };
  const { aircraftUuid, origin, destination } = op.input;
  return {
    key: `${namespace}:${op.uuid}`,
    icon: AirplaneTakeoff,
    title: `Flight · ${registration(s, aircraftUuid)}`,
    sub: `${origin || "—"} → ${destination || "—"}`,
    meta: dateTime(queuedAt),
  };
}

function photoRow(s: Snapshot, photo: StrandedWork["photos"][0]): Row {
  return {
    key: `${photo.namespace}:${photo.key}`,
    icon: Camera,
    title: `Logbook photo · ${registration(s, photo.aircraftUuid)}`,
    sub: photo.name,
    meta: dateTime(photo.queuedAt),
  };
}

const flightRows =
  (s: Snapshot) =>
  (list: StrandedWork["flightSessions"][0]): Row[] => {
    const key = `${list.namespace}:${list.userId}:${list.programId}`;
    const sessions = readSessions(list.text);
    if (sessions === undefined)
      return [
        {
          key,
          icon: AirplaneTakeoff,
          title: "Open flight · saved details can't be read",
          sub: memberName(s, list.userId),
        },
      ];
    return sessions.map(({ uuid, input }) => ({
      key: `${key}:${uuid}`,
      icon: AirplaneTakeoff,
      title: `Open flight · ${registration(s, input.aircraftUuid)}`,
      sub: `${memberName(s, input.pilotId)} · started ${dateTime(input.startTime)}`,
    }));
  };

// The same rule as Start flight's own read: a list that does not parse is
// kept for recovery, and the export saves its text.
function readSessions(text: string): FlightSession[] | undefined {
  try {
    const parsed = flightSessionSchema.array().safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : undefined;
  } catch {
    // Not JSON at all: shown as unreadable, and exported as stored.
    return undefined;
  }
}

async function saveFile(pending: Promise<{ name: string; text: string }>) {
  const file = await pending;
  download(file.name, file.text);
}

const registration = (s: Snapshot, uuid: string) =>
  s.aircraft.find((a) => a.uuid === uuid)?.registration ?? uuid;

const memberName = (s: Snapshot, id: string) =>
  s.members.find((m) => m.id === id)?.name ?? "Unknown pilot";

const isEmpty = (work: StrandedWork) =>
  work.entries.length + work.photos.length + work.flightSessions.length === 0;

const total = (counts: ReadonlyMap<string, number>) =>
  [...counts.values()].reduce((sum, count) => sum + count, 0);

function useStrandedState(): StrandedState {
  return useSyncExternalStore(subscribe, readState, readState);
}

function readState(): StrandedState {
  return state;
}

function update(patch: Partial<StrandedState>) {
  state = { ...state, ...patch };
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
