/**
 * Responsibility: The demo adapter's file links: the copy the demo keeps of
 *   each file the demo user's own view lists, mirroring convex/fileLinks.ts.
 * Layer: Data. Demo adapter helper; the fictional files stay in this browser.
 * Dependencies: src/domain (model, fileLinks).
 */
import type { Snapshot } from "../domain/model";
import {
  FILE_LINK_TTL_MS,
  type FileLink,
  type FileRef,
} from "../domain/fileLinks";

/**
 * Links to the demo's stored copies (data URLs) of the files the demo user's
 * scoped view lists, so screens open demo files the way they open live ones.
 *
 * @param s - The scoped snapshot the demo user sees.
 * @param refs - The files asked for.
 * @param now - The clock, in epoch ms.
 * @returns One entry per reference, in order: the copy with a five-minute
 *   expiry, or null for a file the view does not list.
 */
export function demoFileLinks(
  s: Snapshot,
  refs: FileRef[],
  now: number,
): (FileLink | null)[] {
  return refs.map((ref) => {
    const url = storedCopy(s, ref);
    return url ? { url, expiresAt: now + FILE_LINK_TTL_MS } : null;
  });
}

// Manuals are not here: the demo keeps them in the browser's database and
// opens them through openManual.
function storedCopy(s: Snapshot, { kind, id }: FileRef): string | undefined {
  const inList = (files?: { uuid: string; url?: string }[]) =>
    files?.find((f) => f.uuid === id)?.url;
  const lists: Partial<Record<FileRef["kind"], () => string | undefined>> = {
    aircraftPhoto: () => s.aircraft.find((a) => a.uuid === id)?.photoUrl,
    aircraftFile: () => inList(s.aircraftFiles),
    workOrderFile: () => inList(s.workOrderAttachments),
    taskEvidence: () => inList(s.taskEvidence),
    inventoryFile: () => inList(s.inventoryAttachments),
    poFile: () => inList(s.purchaseOrderFiles),
    certificationFile: () =>
      s.certificationFiles?.find((f) => f.id === id)?.url,
  };
  return lists[kind]?.();
}
