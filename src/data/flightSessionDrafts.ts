/**
 * Responsibility: Names the localStorage keys of open Start-flight sessions
 *   and counts the sessions each namespace holds.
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
  for (let index = 0; index < storage.length; index++) {
    const key = storage.key(index);
    if (!key?.startsWith(PREFIX)) continue;
    // The user and program ids hold no ":"; the namespace may ("live:https:").
    const namespace = key.slice(PREFIX.length).split(":").slice(0, -2);
    const owner = namespace.join(":");
    const open = sessionsIn(storage.getItem(key));
    counts.set(owner, (counts.get(owner) ?? 0) + open);
  }
  return counts;
}

function sessionsIn(text: string | null): number {
  try {
    const sessions: unknown = JSON.parse(text ?? "[]");
    return Array.isArray(sessions) ? sessions.length : 1;
  } catch {
    // An unreadable list is kept by Start flight for recovery.
    return 1;
  }
}
