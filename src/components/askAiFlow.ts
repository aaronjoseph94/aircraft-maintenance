/**
 * Responsibility: Sends one Ask AI question at a time and turns its outcome
 *   into what the sidebar shows; splits an answer into plain paragraphs.
 * Layer: UI. Plain functions; no React, no storage.
 * Dependencies: src/data/errors.ts (errorText), src/domain/assistantSettings.ts.
 *
 * A question and its answer pass only through the `show` callback, which the
 * sidebar keeps in component state: nothing here writes them to the workspace
 * store, the outbox, browser storage or the address.
 */
import { errorText } from "../data/errors";
import {
  assistantQuestionSchema,
  type AssistantAnswer,
} from "../domain/assistantSettings";

/** What the answer area shows. */
export type Reply =
  | { state: "idle" }
  | { state: "asking" }
  | { state: "answered"; answer: AssistantAnswer }
  | { state: "failed"; message: string };

/** One sidebar's way of asking. */
export interface Asker {
  /**
   * Sends the question unless one is already on its way or the sidebar has
   * closed. The reply, or the server's refusal as written, goes to `show`.
   */
  ask(question: string): Promise<void>;
  /** Drops any reply still to arrive, as the sidebar closes. */
  dispose(): void;
}

/**
 * Builds the asker for one open sidebar.
 *
 * @param send - Sends a trimmed question to the server.
 * @param show - Receives each state of the reply, in order.
 * @returns An asker that is single-flight: a second click before the first
 *   answer sends nothing, even before the button has drawn as disabled. A
 *   question over the 2,000-character limit is refused with the domain's
 *   message and never sent.
 */
export function createAsker(
  send: (question: string) => Promise<AssistantAnswer>,
  show: (reply: Reply) => void,
): Asker {
  let inFlight = false;
  let disposed = false;
  const report = (reply: Reply) => {
    if (!disposed) show(reply);
  };
  return {
    async ask(question) {
      if (inFlight || disposed) return;
      const parsed = assistantQuestionSchema.safeParse(question);
      if (!parsed.success)
        return report({ state: "failed", message: errorText(parsed.error) });
      inFlight = true;
      report({ state: "asking" });
      try {
        report({ state: "answered", answer: await send(parsed.data) });
      } catch (error) {
        report({ state: "failed", message: errorText(error) });
      } finally {
        inFlight = false;
      }
    },
    dispose() {
      disposed = true;
    },
  };
}

/**
 * An answer as paragraphs of plain text, so the sidebar can show each in its
 * own element without reading the text as markup.
 *
 * @param text - The answer as the server sent it.
 * @returns The non-empty blocks between blank lines, each trimmed; lines
 *   inside a block are kept.
 */
export function answerParagraphs(text: string): string[] {
  return text
    .split(/\n\s*\n/)
    .map((block) => block.trim())
    .filter(Boolean);
}
