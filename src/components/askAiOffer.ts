/**
 * Responsibility: Decides whether the Ask AI sidebar offers to send a
 *   question out, and what it tells the person next to the button.
 * Layer: UI. Pure functions over what the device already knows; no React,
 *   no I/O.
 * Dependencies: src/domain/assistantProviders.ts (labels),
 *   src/domain/assistantSettings.ts (messages, availability type).
 *
 * Search never depends on this: it runs on the device whatever the answer.
 * The sidebar offers asking only once the server has said Ask AI is on, and
 * names the provider from its id. Until that answer arrives (or when it
 * never does), neither the button nor the disclosure is shown, so no one is
 * offered a question the server would refuse.
 */
import {
  ASSISTANT_PROVIDERS,
  type AssistantProvider,
} from "../domain/assistantProviders";
import {
  ASSISTANT_OFF_MESSAGE,
  ASSISTANT_UNAVAILABLE_MESSAGE,
  type AssistantAvailability,
} from "../domain/assistantSettings";

/** Why an owner or board view, or a member without read, may not ask. */
export const ASK_AI_NOT_FOR_VIEW_MESSAGE =
  "Ask AI is not available with your access. Search still works.";

/** Names an "Other" provider, whose address the device is never told. */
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
  /** The server's answer on whether Ask AI is on; none until it arrives. */
  availability?: AssistantAvailability;
}

/**
 * The Ask AI button with its disclosure, the reason for none, or nothing
 * while the server has not yet said whether Ask AI is on.
 */
export type AskOffer =
  | { kind: "ask"; provider: string }
  | { kind: "message"; text: string }
  | { kind: "none" };

/**
 * Whether the device should ask the server if Ask AI is on: only where a
 * question could be asked at all, so an offline device, the demo, an owner or
 * board view and a member without read permission ask nothing.
 *
 * @param context - What the device knows now; its answer is not needed.
 */
export function needsAvailability(
  context: Pick<AskContext, "live" | "reducedView" | "mayRead">,
): boolean {
  return context.live && context.mayRead && !context.reducedView;
}

/**
 * What the sidebar offers for sending a question.
 *
 * @param context - What the device knows now.
 * @returns A message, in the order: offline or demo, owner or board view or
 *   no read permission, and Ask AI off or without a key (the server's
 *   answer). Nothing while that answer is not in. Otherwise the button, with
 *   the provider's label, or {@link UNKNOWN_PROVIDER_PHRASE} for "Other".
 */
export function askOffer(context: AskContext): AskOffer {
  if (!context.live)
    return { kind: "message", text: ASSISTANT_UNAVAILABLE_MESSAGE };
  if (context.reducedView || !context.mayRead)
    return { kind: "message", text: ASK_AI_NOT_FOR_VIEW_MESSAGE };
  const { availability } = context;
  if (!availability) return { kind: "none" };
  if (!availability.on) return { kind: "message", text: ASSISTANT_OFF_MESSAGE };
  return { kind: "ask", provider: providerPhrase(availability.provider) };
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

function providerPhrase(provider: AssistantProvider): string {
  return provider === "other"
    ? UNKNOWN_PROVIDER_PHRASE
    : ASSISTANT_PROVIDERS[provider].label;
}
