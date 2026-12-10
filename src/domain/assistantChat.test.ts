/**
 * Responsibility: Pins an Ask AI chat's contract: which earlier turns a
 *   question carries, how long ones are cut, the schema's limits and its one
 *   refusal text, and which tool counts as which source.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: vitest, src/domain/assistantChat.ts, assistantTools.ts,
 *   validationText.ts.
 *
 * Limits and the refusal text are written out, not imported, so changing one
 * in the module fails a test.
 */
import { describe, expect, it } from "vitest";
import {
  ASSISTANT_SOURCES,
  assistantHistorySchema,
  recentHistory,
  toolSource,
} from "./assistantChat";
import { assistantToolSpecs } from "./assistantTools";
import { validationText } from "./validationText";

const REFUSAL = "Ask AI takes up to 3 earlier questions and answers.";
const MAX_QUESTION = 2000;
const MAX_ANSWER = 4000;
const ELLIPSIS = "…";
const EMOJI = "\u{1F600}";
// A high surrogate with no low one after it, or a low one with no high one
// before it: what a cut through an emoji leaves behind.
const LONE_SURROGATE =
  /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

const turn = (n: number, answer = `Answer ${n}`) => ({
  question: `Question ${n}`,
  answer,
});

describe("recentHistory", () => {
  it("keeps the newest three turns, oldest first", () => {
    const kept = recentHistory([1, 2, 3, 4, 5].map((n) => turn(n)));
    expect(kept.map((t) => t.question)).toEqual([
      "Question 3",
      "Question 4",
      "Question 5",
    ]);
  });

  it("returns every turn when there are fewer than three", () => {
    expect(recentHistory([])).toEqual([]);
    expect(recentHistory([turn(1), turn(2)])).toEqual([turn(1), turn(2)]);
  });

  it("drops a blank answer in the middle, then keeps the newest three that remain", () => {
    const kept = recentHistory([
      turn(1),
      turn(2),
      turn(3, " \n "),
      turn(4),
      turn(5),
    ]);
    expect(kept.map((t) => t.question)).toEqual([
      "Question 2",
      "Question 4",
      "Question 5",
    ]);
  });

  it.each([
    ["an empty question", { question: "", answer: "A." }],
    ["a blank question", { question: "  \t", answer: "A." }],
    ["an empty answer", { question: "Q?", answer: "" }],
    ["a blank answer", { question: "Q?", answer: "\n " }],
  ])("drops a turn with %s", (_what, blank) => {
    expect(recentHistory([blank, turn(2)])).toEqual([turn(2)]);
  });

  it("trims what it keeps, as the schema does", () => {
    expect(recentHistory([{ question: "  Q?\n", answer: "\tA. " }])).toEqual([
      { question: "Q?", answer: "A." },
    ]);
  });

  it("cuts an answer over the limit to the limit, ending it with an ellipsis", () => {
    const [kept] = recentHistory([turn(1, "a".repeat(MAX_ANSWER + 10))]);
    expect(kept.answer).toBe("a".repeat(MAX_ANSWER - 1) + ELLIPSIS);
  });

  it("leaves an answer of exactly the limit whole", () => {
    const exact = "a".repeat(MAX_ANSWER);
    expect(recentHistory([turn(1, exact)])[0].answer).toBe(exact);
  });

  it("cuts a question over the limit to the limit, with no ellipsis", () => {
    const [kept] = recentHistory([
      { question: "q".repeat(MAX_QUESTION + 1), answer: "A." },
    ]);
    expect(kept.question).toBe("q".repeat(MAX_QUESTION));
  });

  it("never cuts an emoji in two at the end of an answer", () => {
    // Characters 3,998 and 3,999 (counting from 0) are the emoji's two
    // halves; the cut after 3,999 characters would keep only the first.
    const answer = "a".repeat(MAX_ANSWER - 2) + EMOJI + "tail";
    const [kept] = recentHistory([turn(1, answer)]);
    expect(kept.answer).toBe("a".repeat(MAX_ANSWER - 2) + ELLIPSIS);
    expect(kept.answer).not.toMatch(LONE_SURROGATE);
  });

  it("never cuts an emoji in two at the end of a question", () => {
    const question = "q".repeat(MAX_QUESTION - 1) + EMOJI;
    const [kept] = recentHistory([{ question, answer: "A." }]);
    expect(kept.question).toBe("q".repeat(MAX_QUESTION - 1));
    expect(kept.question).not.toMatch(LONE_SURROGATE);
  });

  it("keeps an emoji that fits whole", () => {
    const answer = "a".repeat(MAX_ANSWER - 3) + EMOJI;
    expect(recentHistory([turn(1, answer)])[0].answer).toBe(answer);
  });

  it("sends only the question and the answer, never other fields", () => {
    // A chat's own turn can hold more than the server takes.
    const stored = { ...turn(1), id: 7, sources: ["records"] };
    const [kept] = recentHistory([stored]);
    expect(Object.keys(kept)).toEqual(["question", "answer"]);
  });

  // Property-style: whatever a chat holds, what it sends is what the server
  // takes. A fixed seed keeps a failure reproducible; some texts end in
  // emoji placed at the cut points, where a careless cut would split one.
  it("always returns turns the schema takes, whatever the chat holds", () => {
    const pieces = ["a", " ", "\n", EMOJI, "é", "word ", "x".repeat(997)];
    const fills = [1998, 1999, 2000, 3997, 3998, 3999, 4000];
    let seed = 20_261_210;
    const next = (below: number) => {
      seed = (seed * 48_271) % 2_147_483_647;
      return seed % below;
    };
    const mixed = () =>
      Array.from({ length: next(14) }, () => pieces[next(pieces.length)]).join(
        "",
      );
    const atACutPoint = () =>
      "a".repeat(fills[next(fills.length)]) + EMOJI.repeat(1 + next(3));
    const text = () => (next(2) === 0 ? mixed() : atACutPoint());
    for (let run = 0; run < 300; run++) {
      const chat = Array.from({ length: next(7) }, () => ({
        question: text(),
        answer: text(),
      }));
      const kept = recentHistory(chat);
      expect(assistantHistorySchema.safeParse(kept).success).toBe(true);
      for (const { question, answer } of kept) {
        expect(question).not.toMatch(LONE_SURROGATE);
        expect(answer).not.toMatch(LONE_SURROGATE);
      }
    }
  });
});

describe("assistantHistorySchema", () => {
  const message = (value: unknown) =>
    assistantHistorySchema.safeParse(value).error?.issues[0].message;

  it("takes none, and up to three turns at the limits", () => {
    const longest = {
      question: "q".repeat(MAX_QUESTION),
      answer: "a".repeat(MAX_ANSWER),
    };
    expect(message([])).toBeUndefined();
    expect(message([turn(1), turn(2), turn(3)])).toBeUndefined();
    expect(message([longest, longest, longest])).toBeUndefined();
  });

  it.each([
    ["a fourth turn", [1, 2, 3, 4].map((n) => turn(n))],
    [
      "a question of 2,001 characters",
      [{ question: "q".repeat(MAX_QUESTION + 1), answer: "A." }],
    ],
    [
      "an answer of 4,001 characters",
      [{ question: "Q?", answer: "a".repeat(MAX_ANSWER + 1) }],
    ],
    ["an empty question", [{ question: "", answer: "A." }]],
    ["a whitespace question", [{ question: " \n\t", answer: "A." }]],
    ["an empty answer", [{ question: "Q?", answer: "" }]],
    ["a whitespace answer", [{ question: "Q?", answer: "  " }]],
  ])("refuses %s with the one message", (_what, history) => {
    expect(message(history)).toBe(REFUSAL);
  });

  // zod's own .max() counts an emoji once; the request counts it twice.
  it.each([
    ["an answer", "answer", MAX_ANSWER],
    ["a question", "question", MAX_QUESTION],
  ] as const)(
    "counts %s in UTF-16 characters: exactly the limit is taken, one more is refused",
    (_what, field, max) => {
      const turnWith = (text: string) => [{ ...turn(1), [field]: text }];
      expect(message(turnWith("a".repeat(max - 2) + EMOJI))).toBeUndefined();
      expect(message(turnWith(EMOJI.repeat(max / 2)))).toBeUndefined();
      expect(message(turnWith("a".repeat(max - 1) + EMOJI))).toBe(REFUSAL);
      expect(message(turnWith(EMOJI.repeat(max / 2 + 1)))).toBe(REFUSAL);
      expect(message(turnWith(EMOJI.repeat(max)))).toBe(REFUSAL);
    },
  );

  it("counts the length after trimming, as it does for the question", () => {
    const padded = { question: ` ${"q".repeat(MAX_QUESTION)} `, answer: "A." };
    expect(assistantHistorySchema.parse([padded])[0].question).toBe(
      "q".repeat(MAX_QUESTION),
    );
  });

  it("shows one text for every fault at once", () => {
    const faults = [1, 2, 3, 4].map(() => ({ question: "", answer: " " }));
    const refusal = assistantHistorySchema.safeParse(faults).error;
    expect(refusal && validationText(refusal)).toBe(REFUSAL);
  });
});

describe("ASSISTANT_SOURCES", () => {
  it("lists records before the guide", () => {
    expect(ASSISTANT_SOURCES).toEqual(["records", "guide"]);
  });
});

describe("toolSource", () => {
  it("counts search_help as the guide and every other tool as records", () => {
    const names = assistantToolSpecs().map((spec) => spec.name);
    expect(names.filter((name) => toolSource(name) === "guide")).toEqual([
      "search_help",
    ]);
    expect(names.filter((name) => toolSource(name) === "records")).toHaveLength(
      names.length - 1,
    );
  });
});
