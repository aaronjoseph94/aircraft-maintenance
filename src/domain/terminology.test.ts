/**
 * Responsibility: Pins the term dictionary: each term's forms, phrases and
 *   their renders, the rename rules, relabelled messages and fixed wording.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/domain/terminology.ts.
 */
import { describe, expect, it } from "vitest";
import {
  STANDARD_TERMS,
  STANDARD_WORDS,
  T,
  TERM_KEYS,
  TERM_ROWS,
  fixed,
  phrase,
  relabel,
  termOverridesSchema,
  wordsFor,
} from "./terminology";

const JOB = { one: "job", many: "jobs", article: "a" } as const;
const JOB_WORDS = wordsFor({ workOrder: JOB });
const BASE = { one: "base", many: "bases" };
const FORM_RULE =
  "Write each word in 1–40 characters of letters, digits, single spaces and ' & - . /, with at least one letter.";

describe("the words", () => {
  it("calls each term by its standard forms until an install renames it", () => {
    const term = (one: string, many: string, article = "a") => ({
      one,
      many,
      article,
    });
    expect(STANDARD_TERMS).toEqual({
      flightProgram: term("Flight Program", "Flight Programs"),
      workOrder: term("work order", "work orders"),
      jobCard: term("job card", "job cards"),
      discrepancy: term("discrepancy", "discrepancies"),
      problemReport: term("problem report", "problem reports"),
      partsRequest: term("parts request", "parts requests"),
      purchaseOrder: term("purchase order", "purchase orders"),
      permissionGroup: term("permission group", "permission groups"),
      ownerPortal: term("owner portal", "owner portals", "an"),
      boardView: term("board view", "board views"),
    });
  });

  it("keeps the standard terms and every set of words unchangeable", () => {
    expect(() => {
      STANDARD_TERMS.jobCard.one = "x";
    }).toThrow(TypeError);
    expect(() => {
      STANDARD_WORDS.one.workOrder = "x";
    }).toThrow(TypeError);
    expect(() => {
      JOB_WORDS.noun = () => "x";
    }).toThrow(TypeError);
    expect(() => {
      T.one.workOrder = T.one.jobCard;
    }).toThrow(TypeError);
    expect(() => {
      T.count = () => T.one.jobCard;
    }).toThrow(TypeError);
    expect(Object.isFrozen(STANDARD_TERMS)).toBe(true);
  });

  it("writes each term's forms, articles and capitals", () => {
    const w = STANDARD_WORDS;
    expect([
      w.one.workOrder,
      w.many.workOrder,
      w.One.workOrder,
      w.A.workOrder,
      w.a.discrepancy,
      w.One.flightProgram,
    ]).toEqual([
      "work order",
      "work orders",
      "Work order",
      "A work order",
      "a discrepancy",
      "Flight Program",
    ]);
    expect([
      w.count(1, "workOrder"),
      w.count(1204, "workOrder"),
      w.noun(2, "jobCard"),
    ]).toEqual(["1 work order", "1,204 work orders", "job cards"]);
    expect([w.a.ownerPortal, w.Many.boardView, w.noun(0, "jobCard")]).toEqual([
      "an owner portal",
      "Board views",
      "job cards",
    ]);
  });

  it("puts a rename in every form, capitalizing only its first letter", () => {
    const w = wordsFor({
      partsRequest: { one: "order", many: "orders", article: "an" },
    });
    expect([
      w.A.partsRequest,
      w.Many.partsRequest,
      w.count(3, "partsRequest"),
    ]).toEqual(["An order", "Orders", "3 orders"]);
    expect(
      wordsFor({ jobCard: { one: "eTask", many: "eTasks", article: "an" } }).One
        .jobCard,
    ).toBe("ETask");
    expect(w.one.workOrder).toBe("work order");
  });

  it("builds one set of words per overrides object", () => {
    const overrides = { workOrder: JOB };
    expect(wordsFor(overrides)).toBe(wordsFor(overrides));
  });

  it("lists every term on one of nine rows, the problem report beside the discrepancy", () => {
    expect(TERM_ROWS).toHaveLength(9);
    expect(TERM_ROWS.flat()).toEqual(TERM_KEYS);
    expect(TERM_ROWS).toContainEqual(["discrepancy", "problemReport"]);
  });
});

describe("phrases", () => {
  it("renders a phrase in the standard words as its text, and in a rename", () => {
    const p = phrase`This ${T.one.workOrder} is closed.`;
    expect(p.text).toBe("This work order is closed.");
    expect(
      p.render(
        wordsFor({ workOrder: { one: "job", many: "jobs", article: "a" } }),
      ),
    ).toBe("This job is closed.");
  });

  it("renders counts, capitals, strings and numbers in place", () => {
    const p = phrase`${T.A.workOrder} for ${"N123AB"} has ${T.count(2, "workOrder")} and ${3} notes.`;
    expect(p.text).toBe(
      "A work order for N123AB has 2 work orders and 3 notes.",
    );
    expect(p.render(JOB_WORDS)).toBe(
      "A job for N123AB has 2 jobs and 3 notes.",
    );
    expect(phrase`${{ key: "workOrder", form: "count" }}`.text).toBe(
      "0 work orders",
    );
  });
});

describe("renames", () => {
  it("refuses a rename that collides, is reserved or breaks the character rule", () => {
    const clash = termOverridesSchema.safeParse({
      flightProgram: BASE,
      workOrder: BASE,
    });
    expect(
      clash.error?.issues.map((issue) => [issue.path, issue.message]),
    ).toEqual([
      [["flightProgram"], taken("base")],
      [["workOrder"], taken("base")],
    ]);
    expect(
      issues({
        flightProgram: BASE,
        workOrder: { one: "Bases", many: "depots" },
      }),
    ).toHaveLength(2);
    expect(
      issues({ flightProgram: { one: "work order", many: "orders" } }),
    ).toHaveLength(1);
    const squawk = { one: "squawk", many: "squawks" };
    expect(issues({ discrepancy: squawk, problemReport: squawk })).toEqual([]);
    expect(
      issues({ workOrder: { one: "logbook entry", many: "entries" } }),
    ).toEqual([regulatory("logbook entry")]);
    expect(
      issues({ jobCard: { one: "check", many: "Inspections" } }),
    ).toHaveLength(1);
    expect(issues({ jobCard: { one: "j".repeat(41), many: "jobs" } })).toEqual([
      FORM_RULE,
    ]);
    expect(issues({ jobCard: { one: "job!!", many: "jobs" } })).toEqual([
      FORM_RULE,
    ]);
    expect(issues({ jobCard: { one: "job  card", many: "jobs" } })).toEqual([
      FORM_RULE,
    ]);
    expect(
      issues({ jobCard: { one: "j".repeat(40), many: "A&P's job-log v2./x" } }),
    ).toEqual([]);
  });

  it("refuses an empty, letterless or oddly spaced word, with one issue each", () => {
    const refused = ["", "   ", "job\tcard", "job\u00a0card", "job\u202e"];
    for (const one of [...refused, "&", "-", ".", "337", "x!".repeat(21)])
      expect(issues({ jobCard: { one, many: "jobs" } }), one).toEqual([
        FORM_RULE,
      ]);
  });

  it("reads a typographic apostrophe as ', and keeps letters' combining marks", () => {
    const desk = { one: "owner’s desk", many: "owners‘ desks" };
    expect(termOverridesSchema.parse({ ownerPortal: desk })).toMatchObject({
      ownerPortal: { one: "owner's desk", many: "owners' desks" },
    });
    expect(issues({ jobCard: { one: "कार्य", many: "कार्य" } })).toEqual([]);
    expect(issues({ jobCard: { one: "\u0301job", many: "jobs" } })).toEqual([
      FORM_RULE,
    ]);
  });

  it("refuses every regulatory word, in either number", () => {
    const words = [
      ["Logbook entry", "Logbook entries"],
      ["Inspection", "Inspections"],
      ["Maintenance record", "Maintenance records"],
      ["Return to service", "Returns to service"],
      ["Airworthiness directive", "Airworthiness directives"],
      ["Form 337", "Form 337s"],
      ["Major repair", "Major repairs"],
      ["Major alteration", "Major alterations"],
    ];
    for (const word of [...words.flat(), "Forms 337"])
      expect(issues({ jobCard: { one: word, many: "zz" } })).toEqual([
        regulatory(word),
      ]);
  });

  it("refuses another row's standard word, even once that row is renamed", () => {
    const swapped = {
      workOrder: { one: "job card", many: "job cards" },
      jobCard: { one: "work order", many: "work orders" },
    };
    expect(issues(swapped)).toEqual([taken("job card"), taken("work order")]);
    const moved = { one: "work order", many: "work orders" };
    expect(issues({ workOrder: JOB, flightProgram: moved })).toEqual([
      taken("work order"),
    ]);
    const merged = { one: "problem report", many: "problem reports" };
    expect(issues({ discrepancy: merged })).toEqual([]);
  });

  it("compares words on one key: compatibility forms, case, hyphens and spaces", () => {
    const wide = "ｌｏｇｂｏｏｋ ｅｎｔｒｙ";
    expect(issues({ workOrder: { one: wide, many: "entries" } })).toEqual([
      regulatory(wide),
    ]);
    expect(
      issues({ workOrder: { one: "return-to-service", many: "returns" } }),
    ).toEqual([regulatory("return-to-service")]);
    expect(
      issues({ flightProgram: { one: "work-order", many: "bases" } }),
    ).toEqual([taken("work-order")]);
    const wideBase = { one: "ｂａｓｅ", many: "ｂａｓｅｓ" };
    expect(issues({ flightProgram: wideBase, workOrder: BASE })).toHaveLength(
      2,
    );
    const decomposed = { one: "E\u0301quipe", many: "E\u0301quipes" };
    expect(termOverridesSchema.parse({ jobCard: decomposed })).toMatchObject({
      jobCard: { one: "\u00c9quipe", many: "\u00c9quipes" },
    });
  });

  it("keeps an article given, and guesses one when none is", () => {
    const parsed = termOverridesSchema.parse({
      workOrder: { one: "order", many: "orders" },
      jobCard: { one: " task ", many: "tasks" },
      partsRequest: { one: "hour", many: "hours", article: "an" },
    });
    expect(parsed).toEqual({
      workOrder: { one: "order", many: "orders", article: "an" },
      jobCard: { one: "task", many: "tasks", article: "a" },
      partsRequest: { one: "hour", many: "hours", article: "an" },
    });
  });

  it("guesses the article from the sound of the first letter, digit or initial", () => {
    const guesses: Record<string, string> = {
      Order: "an",
      base: "a",
      "E\u0301quipe": "an",
      "MX order": "an",
      "FBO desk": "an",
      "UPS desk": "a",
      "8D report": "an",
      "11-day check": "an",
      "18 list": "an",
      "110 list": "a",
      // Characterizes current behaviour: the spelling hides the sound, so
      // these need the article given.
      hour: "a",
      unit: "an",
    };
    for (const [one, article] of Object.entries(guesses))
      expect(articleOf(one), one).toBe(article);
  });

  it("strips keys an older release does not know", () => {
    const stored = {
      workOrder: { ...JOB, possessive: "job's" },
      crewRoster: BASE,
    };
    expect(termOverridesSchema.parse(stored)).toEqual({ workOrder: JOB });
  });

  it("refuses, without throwing, stored renames of the wrong shape", () => {
    for (const stored of [
      null,
      [],
      { workOrder: "job" },
      { jobCard: { one: 5, many: "x" } },
    ])
      expect(termOverridesSchema.safeParse(stored).success).toBe(false);
  });
});

describe("relabel and fixed", () => {
  it("relabels a message, or each joined issue, equal to a static phrase's text", () => {
    const closed = phrase`This ${T.one.workOrder} is closed.`;
    expect(relabel(closed.text, JOB_WORDS)).toBe("This job is closed.");
    expect(relabel(`${closed.text}; Other.`, JOB_WORDS)).toBe(
      "This job is closed.; Other.",
    );
    expect(relabel("Other.\nThis work order is closed.", JOB_WORDS)).toBe(
      "Other.\nThis job is closed.",
    );
    expect(relabel("This work order is closed", JOB_WORDS)).toBe(
      "This work order is closed",
    );
    const twoClauses = phrase`Close the ${T.one.workOrder}; then sign.`;
    expect(relabel(twoClauses.text, JOB_WORDS)).toBe(
      "Close the job; then sign.",
    );
  });

  it("leaves a phrase with a string, number or count in it to the edges", () => {
    const withId = phrase`Close ${T.one.workOrder} ${"WO-7"}.`;
    const withNumber = phrase`${T.Many.workOrder}: ${4}.`;
    const withCount = phrase`${T.count(7, "workOrder")} are open.`;
    expect(relabel(withId.text, JOB_WORDS)).toBe("Close work order WO-7.");
    expect(relabel(withNumber.text, JOB_WORDS)).toBe("Work orders: 4.");
    expect(relabel(withCount.text, JOB_WORDS)).toBe("7 work orders are open.");
  });

  it("keeps a phrase with no terms from hiding a static phrase's text", () => {
    const signing = phrase`Sign the ${T.one.jobCard}.`;
    const plain = phrase`Sign the job card.`;
    expect(plain.text).toBe(signing.text);
    const task = { one: "task", many: "tasks", article: "a" } as const;
    expect(relabel(plain.text, wordsFor({ jobCard: task }))).toBe(
      "Sign the task.",
    );
  });

  it("leaves fixed wording as written", () => {
    expect(fixed`Compliance from completed work order ${"WO-1"}.`).toBe(
      "Compliance from completed work order WO-1.",
    );
    expect(fixed`Line one\nline ${2}`).toBe("Line one\nline 2");
  });
});

function taken(word: string): string {
  return `“${word}” is another row's word, or its standard word. Choose a different word.`;
}

function regulatory(word: string): string {
  return `“${word}” is a regulatory word that FAA records use. Choose a different word.`;
}

function articleOf(one: string): string | undefined {
  return termOverridesSchema.parse({ jobCard: { one, many: "x" } }).jobCard
    ?.article;
}

function issues(overrides: unknown): string[] {
  const result = termOverridesSchema.safeParse(overrides);
  return result.success
    ? []
    : result.error.issues.map((issue) => issue.message);
}
