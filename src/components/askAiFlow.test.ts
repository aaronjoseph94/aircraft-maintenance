/**
 * Responsibility: Pins how the Ask AI sidebar sends a question: one at a
 *   time, the question bound, the server's refusals shown as written, a reply
 *   dropped once the sidebar closes, and that a question and its answer reach
 *   no storage or workspace state; and how an answer is split into text
 *   paragraphs.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/askAiFlow.ts, src/data/store.ts,
 *   src/domain/assistantSettings.ts, convex/values.
 */
import { ConvexError } from "convex/values";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useWorkspace } from "../data/store";
import type { AssistantAnswer } from "../domain/assistantSettings";
import { answerParagraphs, createAsker, type Reply } from "./askAiFlow";

const ANSWER: AssistantAnswer = {
  answer: "N206MA is due soon.",
  nearCap: false,
};
const QUESTION = "Which aircraft are due soon?";
const TOO_LONG = "Ask a question of up to 2,000 characters.";

// A send the test settles by hand, so a second click can land while the first
// is still on its way.
function pending() {
  let settle!: (answer: AssistantAnswer) => void;
  let fail!: (error: unknown) => void;
  const promise = new Promise<AssistantAnswer>((resolve, reject) => {
    settle = resolve;
    fail = reject;
  });
  return { promise, settle, fail };
}

function setup(send: (question: string) => Promise<AssistantAnswer>) {
  const shown: Reply[] = [];
  const asker = createAsker(send, (reply) => shown.push(reply));
  return { asker, shown };
}

afterEach(() => vi.unstubAllGlobals());

describe("createAsker", () => {
  it("sends the trimmed question once and shows asking, then the answer", async () => {
    const send = vi.fn().mockResolvedValue(ANSWER);
    const { asker, shown } = setup(send);
    await asker.ask(`  ${QUESTION}  `);
    expect(send).toHaveBeenCalledExactlyOnceWith(QUESTION);
    expect(shown).toEqual([
      { state: "asking" },
      { state: "answered", answer: ANSWER },
    ]);
  });

  it("sends nothing for a second click while the first is on its way", async () => {
    const first = pending();
    const send = vi.fn().mockReturnValue(first.promise);
    const { asker } = setup(send);
    const one = asker.ask(QUESTION);
    await asker.ask(QUESTION);
    await asker.ask("Another question?");
    expect(send).toHaveBeenCalledTimes(1);
    first.settle(ANSWER);
    await one;
  });

  it("asks again once the answer has come back", async () => {
    const send = vi.fn().mockResolvedValue(ANSWER);
    const { asker } = setup(send);
    await asker.ask(QUESTION);
    await asker.ask(QUESTION);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("asks again after a refusal, so a person can retry", async () => {
    const send = vi
      .fn()
      .mockRejectedValueOnce(new ConvexError("Ask AI is not set up."))
      .mockResolvedValueOnce(ANSWER);
    const { asker, shown } = setup(send);
    await asker.ask(QUESTION);
    await asker.ask(QUESTION);
    expect(send).toHaveBeenCalledTimes(2);
    expect(shown.at(-1)).toEqual({ state: "answered", answer: ANSWER });
  });

  it.each([
    "You've asked Ask AI 20 questions this hour. Try again later.",
    "You've asked Ask AI 100 questions today. Try again tomorrow.",
    "This month's Ask AI budget is used up; it resets on 1 January.",
    "The Ask AI provider refused its key. A system administrator can update it in Settings → System.",
    "The Ask AI provider is busy. Try again in a minute.",
    "Ask AI could not reach its provider. Try again later.",
  ])("shows the server's refusal as written: %s", async (text) => {
    const { asker, shown } = setup(() => Promise.reject(new ConvexError(text)));
    await asker.ask(QUESTION);
    expect(shown).toEqual([
      { state: "asking" },
      { state: "failed", message: text },
    ]);
  });

  it("hides the Convex wrapper of an unexpected failure behind the usual line", async () => {
    const wrapped = new Error(
      "[CONVEX A(assistant:ask)] [Request ID: 1a2b] Server Error",
    );
    const { asker, shown } = setup(() => Promise.reject(wrapped));
    await asker.ask(QUESTION);
    expect(shown.at(-1)).toEqual({
      state: "failed",
      message:
        "Something went wrong. Try again, and tell an administrator if it keeps happening.",
    });
  });

  it("refuses a question over 2,000 characters with the domain's message, unsent", async () => {
    const send = vi.fn().mockResolvedValue(ANSWER);
    const { asker, shown } = setup(send);
    await asker.ask("a".repeat(2001));
    expect(send).not.toHaveBeenCalled();
    expect(shown).toEqual([{ state: "failed", message: TOO_LONG }]);
  });

  it("sends a question of exactly 2,000 characters", async () => {
    const send = vi.fn().mockResolvedValue(ANSWER);
    const { asker } = setup(send);
    await asker.ask("a".repeat(2000));
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("delivers no reply once the sidebar has closed, and asks nothing more", async () => {
    const first = pending();
    const send = vi.fn().mockReturnValue(first.promise);
    const { asker, shown } = setup(send);
    const one = asker.ask(QUESTION);
    asker.dispose();
    first.settle(ANSWER);
    await one;
    await asker.ask(QUESTION);
    expect(shown).toEqual([{ state: "asking" }]);
    expect(send).toHaveBeenCalledTimes(1);
  });
});

describe("what a question and its answer touch", () => {
  it("leaves browser storage, the address and the workspace store without them", async () => {
    const writes: string[] = [];
    const storage = {
      setItem: (key: string, value: string) => writes.push(key + value),
      getItem: () => null,
      removeItem: () => undefined,
    };
    vi.stubGlobal("localStorage", storage);
    vi.stubGlobal("sessionStorage", storage);
    const secretQuestion = "Is N206MA grounded for the hidden-token-question?";
    const secretAnswer = { answer: "hidden-token-answer", nearCap: false };
    const { asker, shown } = setup(() => Promise.resolve(secretAnswer));
    await asker.ask(secretQuestion);
    asker.dispose();
    expect(shown.at(-1)).toEqual({ state: "answered", answer: secretAnswer });
    expect(writes).toEqual([]);
    const held = JSON.stringify(useWorkspace.getState());
    expect(held).not.toContain("hidden-token");
    expect(JSON.stringify(shown.slice(0, 1))).not.toContain("hidden-token");
  });
});

describe("answerParagraphs", () => {
  it("splits on blank lines and keeps the lines inside a block", () => {
    expect(
      answerParagraphs("One.\nStill one.\n\n  Two.  \n \n\nThree."),
    ).toEqual(["One.\nStill one.", "Two.", "Three."]);
  });

  it("returns nothing for blank text", () => {
    expect(answerParagraphs(" \n\n ")).toEqual([]);
  });

  it("leaves markup and links as the characters they are", () => {
    const text =
      '<img src=x onerror="alert(1)">\n\n[link](https://example.test)';
    expect(answerParagraphs(text)).toEqual([
      '<img src=x onerror="alert(1)">',
      "[link](https://example.test)",
    ]);
  });
});
