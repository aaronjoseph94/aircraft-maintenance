/**
 * Responsibility: Decides whether the Ask AI sidebar offers to send a
 *   question out, and what it tells the person next to the button.
 * Layer: UI. Pure functions over what the device already knows; no React,
 *   no I/O.
 * Dependencies: src/domain/assistantProviders.ts (labels),
 *   src/domain/assistantSettings.ts (messages, status type).
 *
 * Search never depends on this: it runs on the device whatever the answer.
 * The sidebar offers asking only where the server would not refuse for a
 * reason the device already knows. The settings status is readable only by
 * system administrators, so for everyone else the provider and whether Ask AI
 * is on are unknown here: the button stays, the disclosure names no provider,
 * and the server's own refusal is shown if Ask AI is off.
 */
import { ASSISTANT_PROVIDERS } from "../domain/assistantProviders";
import {
  ASSISTANT_OFF_MESSAGE,
  ASSISTANT_UNAVAILABLE_MESSAGE,
  type AssistantStatus,
} from "../domain/assistantSettings";

/** Why an owner or board view, or a member without read, may not ask. */
export const ASK_AI_NOT_FOR_VIEW_MESSAGE =
  "Ask AI is not available with your access. Search still works.";

/** Names the provider when the device cannot tell which one it is. */
export const UNKNOWN_PROVIDER_PHRASE =
  "the AI provider your administrator set up";

/** What the sidebar knows when it decides. */
export interface AskContext {
  /** False in the demo, offline, or while the server is not connected. */
  live: boolean;
  /** An aircraft-owner or board view: read-only, so the server refuses. */
  reducedView: boolean;
  /** Read permission in the active Flight Program, or a system administrator. */
  mayRead: boolean;
  /** Ask AI's status; only a system administrator can read it. */
  status?: AssistantStatus;
}

/** Either the Ask AI button with its disclosure, or the reason for none. */
export type AskOffer =
  { kind: "ask"; provider: string } | { kind: "message"; text: string };

/**
 * What the sidebar offers for sending a question.
 *
 * @param context - What the device knows now.
 * @returns A message, in the order: offline or demo, owner or board view or
 *   no read permission, and (when the status is known) Ask AI off or without
 *   a key for its provider and address. Otherwise the button, with the
 *   provider's label, or {@link UNKNOWN_PROVIDER_PHRASE} when unknown or
 *   "Other".
 */
export function askOffer(context: AskContext): AskOffer {
  if (!context.live)
    return { kind: "message", text: ASSISTANT_UNAVAILABLE_MESSAGE };
  if (context.reducedView || !context.mayRead)
    return { kind: "message", text: ASK_AI_NOT_FOR_VIEW_MESSAGE };
  const { status } = context;
  if (status && !(status.settings.enabled && status.configured))
    return { kind: "message", text: ASSISTANT_OFF_MESSAGE };
  return { kind: "ask", provider: providerPhrase(status) };
}

/**
 * The sentence that says where a question goes, shown beside the button
 * every time, since one field serves a search on the device and a question
 * that leaves it.
 *
 * @param provider - The label from {@link askOffer}.
 */
export function disclosureText(provider: string): string {
  return `Ask AI sends your question, and the record details needed to answer it, to ${provider}. Answers can be wrong: check the record.`;
}

function providerPhrase(status: AssistantStatus | undefined): string {
  if (!status || status.settings.provider === "other")
    return UNKNOWN_PROVIDER_PHRASE;
  return ASSISTANT_PROVIDERS[status.settings.provider].label;
}
