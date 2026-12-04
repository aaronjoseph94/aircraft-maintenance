/**
 * Responsibility: Keeps an administrator's unpublished legal text on the
 *   device, one per user and text.
 * Layer: Data. localStorage keys and values only; no React.
 * Dependencies: zod, src/domain/legalTexts.ts (LegalKind).
 *
 * Keyed by user, so on a shared device one administrator never opens another's
 * wording and publishes it as their own. The store also clears these drafts at
 * sign-out and when a session ends.
 */
import { z } from "zod";
import type { LegalKind } from "../domain/legalTexts";

const legalDraftSchema = z.object({
  version: z.number().int().nonnegative(),
  text: z.string(),
  reason: z.string(),
});

/** An unpublished edit and the version it started from. */
export type LegalDraft = z.infer<typeof legalDraftSchema>;

/**
 * The key one administrator's draft of one text is kept under.
 *
 * @param namespace - The workspace namespace ("demo", or "live:" and a URL).
 * @param userId - The administrator.
 * @param kind - Which text.
 * @returns `mr-legal:<namespace>:<userId>:<kind>`.
 */
export function legalDraftKey(
  namespace: string,
  userId: string,
  kind: LegalKind,
): string {
  return `mr-legal:${namespace}:${userId}:${kind}`;
}

/**
 * The draft kept under a key.
 *
 * @param key - From {@link legalDraftKey}.
 * @returns The draft; undefined when none is kept, the entry is damaged or
 *   storage is blocked.
 */
export function readLegalDraft(key: string): LegalDraft | undefined {
  try {
    const stored = localStorage.getItem(key);
    const read = stored ? legalDraftSchema.safeParse(JSON.parse(stored)) : null;
    return read?.success ? read.data : undefined;
  } catch {
    // Blocked storage or a damaged entry: start from the current version.
    return undefined;
  }
}

/**
 * Keeps a draft on the device; full or blocked storage keeps nothing, so the
 * draft then lasts only while the editor is open.
 *
 * @param key - From {@link legalDraftKey}.
 * @param draft - The draft to keep.
 * @returns The same draft.
 */
export function keepLegalDraft(key: string, draft: LegalDraft): LegalDraft {
  try {
    localStorage.setItem(key, JSON.stringify(draft));
  } catch {
    // Full or blocked storage: the draft lasts while the editor is open.
  }
  return draft;
}

/**
 * Removes the draft kept under a key, after a publish or a fresh start.
 *
 * @param key - From {@link legalDraftKey}.
 */
export function forgetLegalDraft(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    // Blocked storage kept nothing to forget.
  }
}
