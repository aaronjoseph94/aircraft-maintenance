/**
 * Responsibility: Reads what an earlier backend left on this device (entries,
 *   photos, open flights), each person's share of it, and the files that
 *   save it.
 * Layer: Data. IndexedDB and localStorage reads behind injectable deps; no
 *   React.
 * Dependencies: src/data (local, flightSessionDrafts, demoAircraftFiles,
 *   logbookPhotos types), src/domain/model.ts (types).
 *
 * Work left under another namespace can never sync from here, so it stays on
 * the device and is shown and exportable until someone deals with it.
 */
import type { QueuedOperation } from "../domain/model";
import { readDataUrl } from "./demoAircraftFiles";
import {
  listFlightSessions,
  type StoredFlightSessions,
} from "./flightSessionDrafts";
import { readUnsyncedIn } from "./local";
import type { PendingLogbookPhoto } from "./logbookPhotos";

/** What an earlier backend left on the device, each item with its namespace. */
export interface StrandedWork {
  entries: (QueuedOperation & { namespace: string })[];
  photos: (PendingLogbookPhoto & { namespace: string })[];
  flightSessions: StoredFlightSessions[];
}

/** Where stranded work is read from; tests pass fakes. */
export interface StrandedWorkDeps {
  readUnsyncedIn: typeof readUnsyncedIn;
  storage(): Pick<Storage, "length" | "key" | "getItem">;
}

const defaultStrandedWorkDeps: StrandedWorkDeps = {
  readUnsyncedIn,
  storage: () => localStorage,
};

/**
 * Reads every author's entries, photos and open flights left under the given
 * namespaces.
 *
 * @param namespaces - The namespaces a start reported as stranded.
 * @param deps - The device cache and localStorage; the browser's by default.
 * @returns The work, entries and photos oldest first.
 * @throws The storage's error when IndexedDB or localStorage cannot be read.
 */
export async function readStrandedWork(
  namespaces: readonly string[],
  deps: StrandedWorkDeps = defaultStrandedWorkDeps,
): Promise<StrandedWork> {
  const { entries, photos } = await deps.readUnsyncedIn(namespaces);
  const flightSessions = listFlightSessions(deps.storage(), namespaces);
  return { entries, photos, flightSessions };
}

/**
 * The share of stranded work one person recorded: an entry belongs to its
 * author, as in the Sync center.
 *
 * @param work - The stranded work.
 * @param userId - The signed-in user.
 * @returns Their entries, photos and open flights, in the order given.
 */
export function ownStrandedWork(
  work: StrandedWork,
  userId: string,
): StrandedWork {
  return {
    entries: work.entries.filter((q) => q.operation.authorId === userId),
    photos: work.photos.filter((p) => p.authorId === userId),
    flightSessions: work.flightSessions.filter((f) => f.userId === userId),
  };
}

/**
 * The JSON file a person saves to keep a copy of their own stranded work.
 *
 * @param work - The stranded work.
 * @param userId - The signed-in user.
 * @returns `name` "earlier-server-entries.json", and `text`: their share as
 *   {@link allStrandedWorkFile} writes it.
 * @throws The browser's error when a photo's bytes cannot be read.
 */
export async function strandedWorkFile(work: StrandedWork, userId: string) {
  const { text } = await allStrandedWorkFile(ownStrandedWork(work, userId));
  return { name: "earlier-server-entries.json", text };
}

/**
 * The JSON file a system administrator saves to keep a copy of everyone's
 * stranded work.
 *
 * @param work - The stranded work.
 * @returns `name` "all-earlier-server-entries.json", and `text`: JSON
 *   indented by two spaces with `entries` as stored, `photos` with their
 *   bytes as a `dataUrl` in place of the blob, and `flightSessions` with
 *   their parsed `sessions`, or the `text` as stored when it does not parse.
 * @throws The browser's error when a photo's bytes cannot be read.
 */
export async function allStrandedWorkFile(work: StrandedWork) {
  const photos = await Promise.all(work.photos.map(withDataUrl));
  const flightSessions = work.flightSessions.map(withParsedSessions);
  const saved = { entries: work.entries, photos, flightSessions };
  return {
    name: "all-earlier-server-entries.json",
    text: JSON.stringify(saved, null, 2),
  };
}

async function withDataUrl({ blob, ...photo }: StrandedWork["photos"][0]) {
  const file = new File([blob], photo.name, { type: photo.type });
  return { ...photo, dataUrl: await readDataUrl(file) };
}

function withParsedSessions({ text, ...list }: StoredFlightSessions) {
  try {
    return { ...list, sessions: JSON.parse(text) as unknown };
  } catch {
    // Start flight keeps an unreadable list for recovery: save it as it is.
    return { ...list, text };
  }
}
