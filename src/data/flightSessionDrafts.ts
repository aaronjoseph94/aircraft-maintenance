/**
 * Responsibility: Names the localStorage keys of open Start-flight sessions,
 *   counts the sessions each namespace holds, and reads a namespace's lists.
 * Layer: Data. localStorage keys and values only; no React.
 * Dependencies: none.
 *
 * A session is a preflight saved on the device until End flight queues the
 * flight, so a backend change must not leave one behind unseen.
 */

const PREFIX = "mr-flight-sessions:";

/**
 * The key one pilot's open sessions in one Flight Program are kept under.
 * Devices already hold sessions under it, so its form never changes.
 *
 * @param namespace - The workspace namespace ("demo", or "live:" and a URL).
 * @param userId - The pilot.
 * @param programId - The active Flight Program, if any.
 * @returns `mr-flight-sessions:<namespace>:<userId>:<programId>`.
 */
export function flightSessionsKey(
  namespace: string,
  userId: string,
  programId: string | undefined,
): string {
  return `${PREFIX}${namespace}:${userId}:${programId}`;
}

/**
 * Counts the open Start-flight sessions on this device per namespace, every
 * pilot and program included.
 *
 * @param storage - The device's localStorage.
 * @returns Each namespace with a session list, mapped to its sessions. A
 *   list that cannot be read counts as one: Start flight keeps it for
 *   recovery, so it may hold a preflight.
 * @throws The storage's error when its keys cannot be read.
 */
export function countOpenFlightSessions(
  storage: Pick<Storage, "length" | "key" | "getItem">,
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const { namespace, text } of sessionLists(storage)) {
    counts.set(namespace, (counts.get(namespace) ?? 0) + sessionsIn(text));
  }
  return counts;
}

/** One pilot's stored session list in one namespace and Flight Program. */
export interface StoredFlightSessions {
  namespace: string;
  userId: string;
  /** The program id as the key holds it: "undefined" for none. */
  programId: string;
  /** The list exactly as stored, so an unreadable one is kept whole. */
  text: string;
}

/**
 * Reads the session lists in the given namespaces that hold an open session,
 * such as those an earlier backend left on the device.
 *
 * @param storage - The device's localStorage.
 * @param namespaces - The namespaces to read.
 * @returns Each list with a session (an unreadable one counts as one), in
 *   storage key order.
 * @throws The storage's error when its keys cannot be read.
 */
export function listFlightSessions(
  storage: Pick<Storage, "length" | "key" | "getItem">,
  namespaces: readonly string[],
): StoredFlightSessions[] {
  const wanted = new Set(namespaces);
  return sessionLists(storage).filter(
    (list) => wanted.has(list.namespace) && sessionsIn(list.text) > 0,
  );
}

function sessionLists(
  storage: Pick<Storage, "length" | "key" | "getItem">,
): StoredFlightSessions[] {
  const lists: StoredFlightSessions[] = [];
  for (let index = 0; index < storage.length; index++) {
    const key = storage.key(index);
    if (!key?.startsWith(PREFIX)) continue;
    // The user and program ids hold no ":"; the namespace may ("live:https:").
    const parts = key.slice(PREFIX.length).split(":");
    const [userId, programId] = parts.slice(-2);
    const namespace = parts.slice(0, -2).join(":");
    const text = storage.getItem(key) ?? "[]";
    lists.push({ namespace, userId, programId, text });
  }
  return lists;
}

function sessionsIn(text: string): number {
  try {
    const sessions: unknown = JSON.parse(text);
    return Array.isArray(sessions) ? sessions.length : 1;
  } catch {
    // An unreadable list is kept by Start flight for recovery.
    return 1;
  }
}
